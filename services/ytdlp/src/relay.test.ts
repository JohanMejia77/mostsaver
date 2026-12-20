import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createByteBudget } from "./mux";
import {
  FFMPEG_ARGS,
  downloadWithFallback,
  extractAudioToMp3,
  isMp3,
  mp3FileArgs,
  relayFile,
  relayVideo,
} from "./relay";
import type { Download } from "./ytdlp";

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
  test("la foto pasa tal cual, informa su tamaño, pide identity y nada se pide antes de leer", async () => {
    const seenHeaders: Headers[] = [];
    const doFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seenHeaders.push(new Headers(init?.headers));
      return file(JPEG, "image/jpeg")();
    }) as typeof fetch;
    const download = photo(doFetch);
    await Bun.sleep(5);
    expect(seenHeaders).toHaveLength(0);
    expect(await bytesOf(download.stdout)).toEqual(JPEG);
    expect(await download.size).toBe(JPEG.byteLength);
    expect(await download.exited).toBe(0);
    expect(await download.stderr).toBe("");
    expect(seenHeaders[0]?.get("accept-encoding")).toBe("identity");
  });

  test("foto o MP3 sin Content-Length en origen se guarda en tmpDir para enviar tamaño exacto", async () => {
    const tmp = mkdtempSync(join(dir, "passthrough-buf-"));
    const budget = createByteBudget(1024 * 1024);
    const chunkedPhoto = (async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(JPEG.slice(0, 4));
            controller.enqueue(JPEG.slice(4));
            controller.close();
          },
        }),
        { headers: { "content-type": "image/jpeg" } },
      )) as unknown as typeof fetch;
    const dl = relayFile(PHOTO, {
      kind: "photo",
      maxBytes: 1024,
      maxMs: 2000,
      fetch: chunkedPhoto,
      tmpDir: tmp,
      maxBufferedBytes: 1024,
      budget,
    });
    const out = await bytesOf(dl.stdout);
    expect(out).toEqual(JPEG);
    expect(await dl.size).toBe(JPEG.byteLength);
    expect(await dl.exited).toBe(0);
    expect(readdirSync(tmp)).toEqual([]);
    expect(budget.used()).toBe(0);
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
    expect(FFMPEG_ARGS).toEqual(expect.arrayContaining(["-c:a", "libmp3lame", "-q:a", "4"]));
    expect(FFMPEG_ARGS).not.toContain("192k");
  });

  test("en modo buffer temporal calcula el tamaño exacto del MP3, limpia el archivo y recurre a pipe si no cabe", async () => {
    const audioTmp = mkdtempSync(join(dir, "audio-buf-"));
    const argsFile = join(dir, "mp3-file-args.txt");
    const hybrid = script(
      "hybrid-mp3",
      `printf '%s' "$*" > "${argsFile}"\nfor last; do :; done\nif [ "$last" = "pipe:1" ]; then { printf 'PIPE:'; cat; }; else { printf 'FILE:'; cat; } > "$last"; fi`,
    );
    const { doFetch } = fakeFetch(file(M4A, "audio/x-m4a"));
    const budget = createByteBudget(1024 * 1024);
    const ok = relayFile(SOUND, {
      kind: "audio",
      maxBytes: 1 << 20,
      maxMs: 5000,
      fetch: doFetch,
      ffmpeg: hybrid,
      tmpDir: audioTmp,
      maxBufferedBytes: 1024,
      budget,
    });
    const out = await bytesOf(ok.stdout);
    expect(new TextDecoder().decode(out.slice(0, 5))).toBe("FILE:");
    expect(out.slice(5)).toEqual(M4A);
    expect(await ok.size).toBe(out.byteLength);
    expect(await ok.exited).toBe(0);
    expect(readdirSync(audioTmp)).toEqual([]);
    expect(budget.used()).toBe(0);
    const recorded = readFileSync(argsFile, "utf8");
    expect(recorded).toBe(mp3FileArgs(recorded.split(" ").at(-1)!).join(" "));

    // Over maxBufferedBytes -> falls back cleanly to live pipe (size undefined).
    const overCap = relayFile(SOUND, {
      kind: "audio",
      maxBytes: 1 << 20,
      maxMs: 5000,
      fetch: doFetch,
      ffmpeg: hybrid,
      tmpDir: audioTmp,
      maxBufferedBytes: 4,
      budget,
    });
    const piped = await bytesOf(overCap.stdout);
    expect(new TextDecoder().decode(piped.slice(0, 5))).toBe("PIPE:");
    expect(await overCap.size).toBeUndefined();
    expect(await overCap.exited).toBe(0);

    // Exhausted budget -> falls back cleanly to live pipe.
    const tight = createByteBudget(10);
    const overBudget = relayFile(SOUND, {
      kind: "audio",
      maxBytes: 1 << 20,
      maxMs: 5000,
      fetch: doFetch,
      ffmpeg: hybrid,
      tmpDir: audioTmp,
      maxBufferedBytes: 1024,
      budget: tight,
    });
    expect(new TextDecoder().decode((await bytesOf(overBudget.stdout)).slice(0, 5))).toBe("PIPE:");
    expect(await overBudget.size).toBeUndefined();
    expect(tight.used()).toBe(0);

    // Missing upstream Content-Length on M4A still buffers in tmpDir and produces exact Content-Length.
    const chunkedM4a = (async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(M4A);
            controller.close();
          },
        }),
        { headers: { "content-type": "audio/x-m4a" } },
      )) as unknown as typeof fetch;
    const unknownLen = relayFile(SOUND, {
      kind: "audio",
      maxBytes: 1 << 20,
      maxMs: 5000,
      fetch: chunkedM4a,
      ffmpeg: hybrid,
      tmpDir: audioTmp,
      maxBufferedBytes: 1024,
      budget,
    });
    const unknownOut = await bytesOf(unknownLen.stdout);
    expect(new TextDecoder().decode(unknownOut.slice(0, 5))).toBe("FILE:");
    expect(await unknownLen.size).toBe(unknownOut.byteLength);
    expect(await unknownLen.exited).toBe(0);
    expect(readdirSync(audioTmp)).toEqual([]);
    expect(budget.used()).toBe(0);

    // ByteBudget.acquire queues FIFO, unblocks smaller waiters when a head waiter aborts, and rejects > limit immediately.
    const qBudget = createByteBudget(100);
    const hold80 = await qBudget.acquire!(80, 100);
    expect(hold80).toBeTruthy();
    expect(await qBudget.acquire!(101, 500)).toBeNull();
    const ac = new AbortController();
    const wait50 = qBudget.acquire!(50, 1000, ac.signal);
    const wait20 = qBudget.acquire!(20, 1000);
    ac.abort();
    expect(await wait50).toBeNull();
    const got20 = await wait20;
    expect(got20).toBeTruthy();
    expect(qBudget.used()).toBe(100);
    got20?.();
    hold80?.();
    expect(qBudget.used()).toBe(0);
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

    // Buffered mode produces the exact Content-Length for converted MP3s and removes the temp file.
    const audioTmp = mkdtempSync(join(dir, "audio-real-"));
    const budget = createByteBudget(4 << 20);
    const buffered = relayFile(SOUND, {
      kind: "audio",
      maxBytes: 1 << 20,
      maxMs: 5000,
      fetch: doFetch,
      ffmpeg: "ffmpeg",
      tmpDir: audioTmp,
      maxBufferedBytes: 1 << 20,
      budget,
    });
    const bufferedOut = await bytesOf(buffered.stdout);
    expect(await buffered.exited).toBe(0);
    expect(await buffered.size).toBe(bufferedOut.byteLength);
    expect(isMp3(bufferedOut)).toBe(true);
    expect(readdirSync(audioTmp)).toEqual([]);
    expect(budget.used()).toBe(0);
  });

  test("relayFile y relayVideo con cdn instagram aceptan *.cdninstagram.com y reenvían cabeceras", async () => {
    const igImg = "https://scontent-iad3-1.cdninstagram.com/v/t51.2885-15/thumb.jpg";
    const igVid = "https://scontent-iad3-1.cdninstagram.com/o1/v/t2/f2/m86/reel.mp4";
    const seenHeaders: Headers[] = [];
    const doFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      seenHeaders.push(new Headers(init?.headers));
      return new Response(JPEG, { headers: { "content-type": "image/jpeg", "content-length": String(JPEG.byteLength) } });
    }) as typeof fetch;

    const thumb = relayFile(igImg, {
      kind: "photo",
      cdn: "instagram",
      headers: { Referer: "https://www.instagram.com/", Cookie: "secret=1" },
      maxBytes: 1024,
      maxMs: 2000,
      fetch: doFetch,
    });
    expect(await bytesOf(thumb.stdout)).toEqual(JPEG);
    expect(await thumb.exited).toBe(0);
    expect(seenHeaders[0]?.get("referer")).toBe("https://www.instagram.com/");
    expect(seenHeaders[0]?.get("cookie")).toBeNull();

    const vid = relayVideo({
      urls: [igVid],
      cdn: "instagram",
      headers: { Referer: "https://www.instagram.com/" },
      maxBytes: 1024,
      maxMs: 2000,
      fetch: doFetch,
    });
    expect(await bytesOf(vid.stdout)).toEqual(JPEG);
    expect(await vid.exited).toBe(0);

    const blocked = relayVideo({
      urls: ["https://v16.tiktokcdn.com/v.mp4"],
      cdn: "instagram",
      maxBytes: 1024,
      maxMs: 2000,
      fetch: doFetch,
    });
    expect((await bytesOf(blocked.stdout)).byteLength).toBe(0);
    expect(await blocked.stderr).toBe("relay: off cdn");
  });
});

describe("relayVideo: relevo directo de video y carrera entre espejos", () => {
  const V16 = "https://v16-webapp-prime.tiktok.com/video/tos/clip/?a=1988";
  const V19 = "https://v19-webapp-prime.tiktok.com/video/tos/clip/?a=1988";
  const MP4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

  test("retransmite el video directo con cabeceras y cookies sin comillas, e informa el tamaño exacto", async () => {
    const seen: { url: string; headers: Headers }[] = [];
    const doFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(input), headers: new Headers(init?.headers) });
      return new Response(MP4, {
        headers: { "content-type": "video/mp4", "content-length": String(MP4.byteLength) },
      });
    }) as typeof fetch;

    const dl = relayVideo({
      urls: [V16],
      headers: { "User-Agent": "UA", Referer: "https://www.tiktok.com/@u/video/1" },
      cookie: "ttwid=abc; tt_chain_token=xyz==",
      maxBytes: 1024,
      maxMs: 2000,
      fetch: doFetch,
    });
    await Bun.sleep(5);
    expect(seen).toHaveLength(0);
    expect(await bytesOf(dl.stdout)).toEqual(MP4);
    expect(await dl.size).toBe(MP4.byteLength);
    expect(await dl.exited).toBe(0);
    expect(seen[0].headers.get("cookie")).toBe("ttwid=abc; tt_chain_token=xyz==");
    expect(seen[0].headers.get("referer")).toBe("https://www.tiktok.com/@u/video/1");
    expect(seen[0].headers.get("accept-encoding")).toBe("identity");
  });

  test("compite espejos en paralelo: el más rápido gana y el lento se aborta al instante", async () => {
    let slowAborted = false;
    const doFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === V19) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            slowAborted = true;
            reject(new DOMException("aborted", "AbortError"));
          });
        });
      }
      await Bun.sleep(10);
      return new Response(MP4, { headers: { "content-type": "video/mp4", "content-length": String(MP4.byteLength) } });
    }) as typeof fetch;

    const dl = relayVideo({ urls: [V19, V16], maxBytes: 1024, maxMs: 2000, fetch: doFetch });
    expect(await bytesOf(dl.stdout)).toEqual(MP4);
    expect(await dl.size).toBe(MP4.byteLength);
    expect(await dl.exited).toBe(0);
    expect(slowAborted).toBe(true);
  });

  test("si un espejo responde 403, el otro espejo entrega el video", async () => {
    const doFetch = (async (input: RequestInfo | URL) => {
      if (String(input) === V19) return new Response("Forbidden", { status: 403 });
      await Bun.sleep(15);
      return new Response(MP4, { headers: { "content-type": "video/mp4", "content-length": String(MP4.byteLength) } });
    }) as typeof fetch;

    const dl = relayVideo({ urls: [V19, V16], maxBytes: 1024, maxMs: 2000, fetch: doFetch });
    expect(await bytesOf(dl.stdout)).toEqual(MP4);
    expect(await dl.exited).toBe(0);
  });

  test("no envía cookies al redirigir fuera de .tiktok.com y rechaza redirecciones fuera de TikTok", async () => {
    const sentCookies: Array<string | null> = [];
    const okRedirect = (async (input: RequestInfo | URL, init?: RequestInit) => {
      sentCookies.push(new Headers(init?.headers).get("cookie"));
      if (String(input) === V16) {
        return new Response(null, { status: 302, headers: { location: "https://v16m-default.tiktokcdn-us.com/clip.mp4" } });
      }
      return new Response(MP4, { headers: { "content-type": "video/mp4", "content-length": String(MP4.byteLength) } });
    }) as typeof fetch;
    const dl = relayVideo({ urls: [V16], cookie: "tt_chain_token=secret", maxBytes: 1024, maxMs: 2000, fetch: okRedirect });
    expect(await bytesOf(dl.stdout)).toEqual(MP4);
    expect(sentCookies).toEqual(["tt_chain_token=secret", null]);

    const badRedirect = (async () =>
      new Response(null, { status: 302, headers: { location: "https://evil.example/video.mp4" } })) as unknown as typeof fetch;
    const blocked = relayVideo({ urls: [V16], maxBytes: 1024, maxMs: 2000, fetch: badRedirect });
    expect((await bytesOf(blocked.stdout)).byteLength).toBe(0);
    expect(await blocked.exited).toBe(1);
    expect(await blocked.stderr).toBe("relay: off cdn");
  });

  test("rechaza respuestas HTML y descargas truncadas", async () => {
    const htmlFetch = (async () =>
      new Response("<html>Access Denied</html>", { headers: { "content-type": "application/octet-stream" } })) as unknown as typeof fetch;
    const html = relayVideo({ urls: [V16], maxBytes: 1024, maxMs: 2000, fetch: htmlFetch });
    expect((await bytesOf(html.stdout)).byteLength).toBe(0);
    expect(await html.stderr).toBe("relay: not video");

    const shortFetch = (async () =>
      new Response(MP4, { headers: { "content-type": "video/mp4", "content-length": String(MP4.byteLength + 50) } })) as unknown as typeof fetch;
    const truncated = relayVideo({ urls: [V16], maxBytes: 1024, maxMs: 2000, fetch: shortFetch });
    expect(await bytesOf(truncated.stdout)).toEqual(MP4);
    expect(await truncated.exited).toBe(1);
    expect(await truncated.stderr).toBe("relay: truncated");
  });
});

describe("downloadWithFallback", () => {
  const makeDl = (text: string, code = 0, stderr = "", size?: number): Download => ({
    stdout: new Response(text).body as ReadableStream<Uint8Array>,
    kill() {},
    exited: Promise.resolve(code),
    size: Promise.resolve(size),
    stderr: Promise.resolve(stderr),
  });

  test("usa el relevo directo cuando entrega bytes y nunca arranca el respaldo", async () => {
    let fallbackCalls = 0;
    const dl = downloadWithFallback(
      () => makeDl("DIRECT", 0, "", 6),
      () => {
        fallbackCalls += 1;
        return makeDl("FALLBACK", 0, "", 8);
      },
    );
    expect(await new Response(dl.stdout).text()).toBe("DIRECT");
    expect(await dl.size).toBe(6);
    expect(await dl.exited).toBe(0);
    expect(fallbackCalls).toBe(0);
  });

  test("si el relevo directo falla sin enviar bytes, pasa al respaldo sin interrumpir", async () => {
    let fallbackCalls = 0;
    const dl = downloadWithFallback(
      () => makeDl("", 1, "relay: HTTP 403"),
      () => {
        fallbackCalls += 1;
        return makeDl("FALLBACK", 0, "", 8);
      },
    );
    expect(await new Response(dl.stdout).text()).toBe("FALLBACK");
    expect(await dl.size).toBe(8);
    expect(await dl.exited).toBe(0);
    expect(fallbackCalls).toBe(1);
  });

  test("si falla a mitad de descarga tras enviar bytes, nunca salta al respaldo", async () => {
    let fallbackCalls = 0;
    const dl = downloadWithFallback(
      () => makeDl("PART", 1, "relay: truncated", 10),
      () => {
        fallbackCalls += 1;
        return makeDl("FALLBACK", 0, "", 8);
      },
    );
    expect(await new Response(dl.stdout).text()).toBe("PART");
    expect(await dl.size).toBe(10);
    expect(await dl.exited).toBe(1);
    expect(await dl.stderr).toBe("relay: truncated");
    expect(fallbackCalls).toBe(0);
  });

  test("kill mientras espera al relevo directo lo corta y nunca arranca el respaldo", async () => {
    let primaryKilled = false;
    let fallbackCalls = 0;
    const dl = downloadWithFallback(
      () => ({
        stdout: new ReadableStream<Uint8Array>({
          cancel() {
            primaryKilled = true;
          },
        }),
        kill() {
          primaryKilled = true;
        },
        exited: new Promise(() => {}),
      }),
      () => {
        fallbackCalls += 1;
        return makeDl("FALLBACK");
      },
    );
    const reader = dl.stdout.getReader();
    const pending = reader.read();
    await Bun.sleep(10);
    dl.kill();
    await pending.catch(() => {});
    expect(primaryKilled).toBe(true);
    expect(fallbackCalls).toBe(0);
  });
});

describe("extractAudioToMp3", () => {
  const makeDl = (bytes: Uint8Array, size?: number): Download => ({
    stdout: new Response(Buffer.from(bytes)).body as ReadableStream<Uint8Array>,
    kill() {},
    exited: Promise.resolve(0),
    size: Promise.resolve(size),
    stderr: Promise.resolve(""),
  });

  test("convierte a MP3 en tmpfs, anuncia el Content-Length exacto y borra el temporal", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mostsaver-extract-audio-"));
    try {
      const fakeFfmpeg = join(dir, "ffmpeg");
      writeFileSync(
        fakeFfmpeg,
        `#!/bin/sh
out=""
for arg in "$@"; do out="$arg"; done
cat > /dev/null
printf 'ID3EXTRACTEDMP3' > "$out"
`,
      );
      chmodSync(fakeFfmpeg, 0o755);

      const dl = extractAudioToMp3(() => makeDl(new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70])), {
        ffmpeg: fakeFfmpeg,
        maxMs: 5000,
        tmpDir: dir,
        maxBufferedBytes: 1 << 20,
      });
      const out = await bytesOf(dl.stdout);
      expect(new TextDecoder().decode(out)).toBe("ID3EXTRACTEDMP3");
      expect(await dl.size).toBe(15);
      expect(await dl.exited).toBe(0);
      expect(readdirSync(dir).filter((f) => f.endsWith(".mp3"))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("si la fuente ya es MP3, pasa directa sin lanzar ffmpeg", async () => {
    const mp3 = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x01, 0x02]);
    const dl = extractAudioToMp3(() => makeDl(mp3, mp3.byteLength), {
      ffmpeg: "/nonexistent/ffmpeg",
      maxMs: 5000,
    });
    expect(await bytesOf(dl.stdout)).toEqual(mp3);
    expect(await dl.size).toBe(mp3.byteLength);
    expect(await dl.exited).toBe(0);
  });

  test("varias extracciones MP3 simultáneas reservan según el tamaño real y caben en paralelo en audioBudget", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mostsaver-extract-conc-"));
    try {
      const fakeFfmpeg = join(dir, "ffmpeg");
      writeFileSync(
        fakeFfmpeg,
        `#!/bin/sh
out=""
for arg in "$@"; do out="$arg"; done
cat > /dev/null
sleep 0.06
printf 'ID3CONCURRENTMP3' > "$out"
`,
      );
      chmodSync(fakeFfmpeg, 0o755);

      // 10 MiB budget fits 5 concurrent small DASH audio extractions (2 MiB each) instead of 0 under the old 16 MiB cap.
      const budget = createByteBudget(10 << 20);
      const peakUsed: number[] = [];
      const jobs = Array.from({ length: 4 }, () => {
        const dl = extractAudioToMp3(
          () => makeDl(new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]), 500_000),
          {
            ffmpeg: fakeFfmpeg,
            maxMs: 5000,
            tmpDir: dir,
            maxBufferedBytes: 32 << 20,
            budget,
          },
        );
        return (async () => {
          const out = await bytesOf(dl.stdout);
          peakUsed.push(budget.used());
          expect(await dl.size).toBe(16);
          expect(await dl.exited).toBe(0);
          return new TextDecoder().decode(out);
        })();
      });
      const results = await Promise.all(jobs);
      expect(results).toEqual(["ID3CONCURRENTMP3", "ID3CONCURRENTMP3", "ID3CONCURRENTMP3", "ID3CONCURRENTMP3"]);
      expect(budget.used()).toBe(0);
      expect(readdirSync(dir).filter((f) => f.endsWith(".mp3"))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
