import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FFMPEG_ARGS, isMp3, relayFile } from "./relay";

const PHOTO = "https://p16-common-sign.tiktokcdn.com/tos/a~tplv-photomode-image.jpeg?x-signature=1";
const SOUND = "https://v77.tiktokcdn.com/abc/video/tos/sound/?mime_type=audio_mp4";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const ID3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 9, 9]);
const M4A = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20]);

const dir = mkdtempSync(join(tmpdir(), "relay-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const script = (name: string, body: string) => {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
};

function fakeFetch(answer: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const urls: string[] = [];
  const doFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    urls.push(String(input));
    return answer(String(input), init);
  }) as typeof fetch;
  return { doFetch, urls };
}

const file = (bytes: Uint8Array<ArrayBuffer>, type: string) => () =>
  new Response(bytes, { headers: { "content-type": type, "content-length": String(bytes.byteLength) } });

const bytesOf = async (stream: ReadableStream<Uint8Array>) => new Uint8Array(await new Response(stream).arrayBuffer());

const photo = (doFetch: typeof fetch, over: Partial<Parameters<typeof relayFile>[1]> = {}) =>
  relayFile(PHOTO, { kind: "photo", maxBytes: 1024, maxMs: 2000, fetch: doFetch, ...over });

describe("isMp3", () => {
  test("ID3 o una cabecera MPEG de capa III; AAC y MP4 no", () => {
    expect(isMp3(ID3)).toBe(true);
    expect(isMp3(new Uint8Array([0xff, 0xfb, 0x90, 0x64]))).toBe(true);
    expect(isMp3(new Uint8Array([0xff, 0xf1, 0x50, 0x80]))).toBe(false); // AAC in ADTS
    expect(isMp3(M4A)).toBe(false);
    expect(isMp3(new Uint8Array([]))).toBe(false);
  });
});

describe("relayFile: fotos", () => {
  test("la foto pasa tal cual, informa su tamaño y nada se pide antes de leer", async () => {
    const { doFetch, urls } = fakeFetch(file(JPEG, "image/jpeg"));
    const download = photo(doFetch);
    await Bun.sleep(5);
    expect(urls).toHaveLength(0);
    expect(await bytesOf(download.stdout)).toEqual(JPEG);
    expect(await download.size).toBe(JPEG.byteLength);
    expect(await download.exited).toBe(0);
    expect(await download.stderr).toBe("");
    expect(urls).toEqual([PHOTO]);
  });

  test("una foto comprimida en tránsito (Content-Encoding) no declara Content-Length", async () => {
    const { doFetch } = fakeFetch(
      () =>
        new Response(JPEG, {
          headers: { "content-type": "image/jpeg", "content-length": String(JPEG.byteLength), "content-encoding": "gzip" },
        }),
    );
    const download = photo(doFetch);
    expect(await bytesOf(download.stdout)).toEqual(JPEG);
    expect(await download.size).toBeUndefined();
    expect(await download.exited).toBe(0);
  });

  test("una foto cuyo Content-Length supera el tope se rechaza sin leerla", async () => {
    const { doFetch } = fakeFetch(
      () => new Response(JPEG, { headers: { "content-type": "image/jpeg", "content-length": "99999" } }),
    );
    const download = photo(doFetch, { maxBytes: 1024 });
    expect((await bytesOf(download.stdout)).byteLength).toBe(0);
    expect(await download.size).toBeUndefined();
    expect(await download.exited).toBe(1);
    expect(await download.stderr).toBe("relay: too large");
  });

  test("una foto que acaba antes de su Content-Length falla como truncada", async () => {
    const { doFetch } = fakeFetch(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(JPEG);
              controller.close();
            },
          }),
          { headers: { "content-type": "image/jpeg", "content-length": String(JPEG.byteLength + 10) } },
        ),
    );
    const download = photo(doFetch);
    expect(await bytesOf(download.stdout)).toEqual(JPEG);
    expect(await download.size).toBe(JPEG.byteLength + 10);
    expect(await download.exited).toBe(1);
    expect(await download.stderr).toBe("relay: truncated");
  });

  test("un error HTTP → sin bytes, exit 1 y el estado como motivo", async () => {
    const { doFetch } = fakeFetch(() => new Response("Forbidden", { status: 403 }));
    const download = photo(doFetch);
    expect((await bytesOf(download.stdout)).byteLength).toBe(0);
    expect(await download.exited).toBe(1);
    expect(await download.stderr).toBe("relay: HTTP 403");
  });

  test("algo que no es una imagen no se entrega", async () => {
    const { doFetch } = fakeFetch(file(new TextEncoder().encode("<html>no</html>"), "text/html"));
    const download = photo(doFetch);
    expect((await bytesOf(download.stdout)).byteLength).toBe(0);
    expect(await download.stderr).toBe("relay: not an image");
  });

  test("sigue una redirección dentro de los servidores de TikTok, nunca fuera", async () => {
    const inside = fakeFetch((url) =>
      url === PHOTO
        ? new Response(null, { status: 302, headers: { location: "https://p19-common-sign.tiktokcdn.com/tos/a.jpeg" } })
        : file(JPEG, "image/jpeg")(),
    );
    expect(await bytesOf(photo(inside.doFetch).stdout)).toEqual(JPEG);
    expect(inside.urls).toEqual([PHOTO, "https://p19-common-sign.tiktokcdn.com/tos/a.jpeg"]);

    const outside = fakeFetch(
      () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest" } }),
    );
    const download = photo(outside.doFetch);
    expect((await bytesOf(download.stdout)).byteLength).toBe(0);
    expect(await download.stderr).toBe("relay: off cdn");
    expect(outside.urls).toHaveLength(1);
  });

  test("una URL fuera de los servidores de TikTok ni se pide", async () => {
    const { doFetch, urls } = fakeFetch(file(JPEG, "image/jpeg"));
    const download = relayFile("https://evil.example/a.jpeg", { kind: "photo", maxBytes: 1024, maxMs: 1000, fetch: doFetch });
    expect((await bytesOf(download.stdout)).byteLength).toBe(0);
    expect(await download.stderr).toBe("relay: off cdn");
    expect(urls).toHaveLength(0);
  });

  test("un archivo que pasa del tope se corta y no termina como completo", async () => {
    const big = new Uint8Array(4096);
    big.set(JPEG);
    const { doFetch } = fakeFetch(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              for (let n = 0; n < 4; n += 1) controller.enqueue(big.slice(n * 1024, (n + 1) * 1024));
              controller.close();
            },
          }),
          { headers: { "content-type": "image/jpeg" } },
        ),
    );
    const download = photo(doFetch, { maxBytes: 2048 });
    const received = await bytesOf(download.stdout);
    expect(received.byteLength).toBeLessThanOrEqual(2048);
    expect(await download.exited).toBe(1);
    expect(await download.stderr).toBe("relay: too large");
  });

  test("kill corta la descarga y la deja como fallida", async () => {
    const { doFetch } = fakeFetch(
      (_url, init) =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(JPEG);
              init?.signal?.addEventListener("abort", () => controller.error(new Error("aborted")));
            },
          }),
          { headers: { "content-type": "image/jpeg" } },
        ),
    );
    const download = photo(doFetch);
    const reader = download.stdout.getReader();
    expect((await reader.read()).value).toEqual(JPEG);
    download.kill();
    expect(await download.exited).toBe(1);
    expect(await download.stderr).toBe("relay: stopped");
  });

  test("un servidor que se cuelga agota el tiempo", async () => {
    const { doFetch } = fakeFetch(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const download = photo(doFetch, { maxMs: 50 });
    expect((await bytesOf(download.stdout)).byteLength).toBe(0);
    expect(await download.exited).toBe(1);
    expect(await download.stderr).toBe("relay: timed out");
  });
});

describe("relayFile: sonido", () => {
  const audio = (doFetch: typeof fetch, ffmpeg?: string) =>
    relayFile(SOUND, { kind: "audio", maxBytes: 1 << 20, maxMs: 5000, fetch: doFetch, ffmpeg });

  test("un MP3 pasa tal cual, sin ffmpeg, e informa su tamaño", async () => {
    const never = script("never", `echo called > "${join(dir, "never-called")}"; exit 9`);
    const { doFetch } = fakeFetch(file(ID3, "audio/mpeg"));
    const download = audio(doFetch, never);
    expect(await bytesOf(download.stdout)).toEqual(ID3);
    expect(await download.size).toBe(ID3.byteLength);
    expect(await download.exited).toBe(0);
    expect(() => readFileSync(join(dir, "never-called"))).toThrow();
  });

  test("otro formato pasa por ffmpeg con sus argumentos, sin tamaño previo, y sale lo que ffmpeg escribe", async () => {
    const args = join(dir, "args.txt");
    const ffmpeg = script("ffmpeg", `echo "$@" > "${args}"\nprintf 'MP3:'\ncat`);
    const { doFetch } = fakeFetch(file(M4A, "audio/x-m4a"));
    const download = audio(doFetch, ffmpeg);
    const out = await bytesOf(download.stdout);
    expect(await download.size).toBeUndefined();
    expect(new TextDecoder().decode(out.slice(0, 4))).toBe("MP3:");
    expect(out.slice(4)).toEqual(M4A);
    expect(await download.exited).toBe(0);
    expect(readFileSync(args, "utf8").trim()).toBe(FFMPEG_ARGS.join(" "));
  });

  test("si ffmpeg falla, la descarga falla", async () => {
    const broken = script("broken", "cat > /dev/null\nexit 3");
    const { doFetch } = fakeFetch(file(M4A, "audio/x-m4a"));
    const download = audio(doFetch, broken);
    expect((await bytesOf(download.stdout)).byteLength).toBe(0);
    expect(await download.exited).toBe(1);
    expect(await download.stderr).toBe("relay: converter failed");
  });

  test("una página en vez de sonido no llega a ffmpeg", async () => {
    const { doFetch } = fakeFetch(file(new TextEncoder().encode("<html>"), "text/html; charset=utf-8"));
    const download = audio(doFetch, script("unused", "exit 9"));
    expect((await bytesOf(download.stdout)).byteLength).toBe(0);
    expect(await download.stderr).toBe("relay: not audio");
  });

  test("sin ffmpeg configurado, un sonido que no es MP3 falla con su motivo", async () => {
    const { doFetch } = fakeFetch(file(M4A, "audio/x-m4a"));
    const download = audio(doFetch);
    expect((await bytesOf(download.stdout)).byteLength).toBe(0);
    expect(await download.stderr).toBe("relay: no converter");
  });

  test.skipIf(!Bun.which("ffmpeg"))("con ffmpeg real, un M4A sale como MP3", async () => {
    const source = join(dir, "tone.m4a");
    const made = Bun.spawnSync([
      "ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
      "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-f", "ipod", "-y", source,
    ]);
    expect(made.exitCode).toBe(0);
    const m4a = new Uint8Array(readFileSync(source));
    const { doFetch } = fakeFetch(file(m4a, "audio/x-m4a"));
    const download = audio(doFetch, "ffmpeg");
    const out = await bytesOf(download.stdout);
    expect(await download.exited).toBe(0);
    expect(out.byteLength).toBeGreaterThan(1000);
    expect(isMp3(out)).toBe(true);
  });
});
