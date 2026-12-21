import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COBALT_TIMEOUT_MS } from "../../../src/lib/engines/cobalt";
import {
  DEFAULT_RESOLVE_TIMEOUT_MS,
  DEFAULT_SLOT_WAIT_MS,
  type IdleTimeouts,
  createApp,
} from "./app";
import type { YtdlpFormat } from "./formats";
import { MAX_TRANSCODE_SECONDS, type MuxSource, type RenderJob, type RenderOutcome, type SlideshowSource, type TranscodeSource, type createRenderer } from "./render";
import { serveApp } from "./server";
import { createSlots } from "./slots";
import { type TunnelEntry, createTunnelStore } from "./tunnels";
import type { YtdlpInfo, YtdlpResult } from "./ytdlp";

const KEY = "11111111-2222-4333-8444-555555555555";
const VIDEO = "https://www.tiktok.com/@tiktok/video/7704834703446117662";
const PHOTOS = "https://www.tiktok.com/@tiktok/photo/7704774145829063967";
const SHORT = "https://vm.tiktok.com/ZMabc123/";
const CDN = "https://p16-common-sign.tiktokcdn.com/photomode/";
const PHOTO_POST = {
  id: "7704774145829063967",
  photos: [
    { url: `${CDN}a~tplv-photomode-image.jpeg?x-signature=1`, ext: "jpg" },
    { url: `${CDN}b~tplv-photomode-image.jpeg?x-signature=2`, ext: "jpg" },
  ],
  audio: "https://v77.tiktokcdn.com/sound/?mime_type=audio_mp4",
  audioSeconds: 48,
};
/** yt-dlp's answer for that post, through this service's plugin. */
const photoInfo = (over: Partial<YtdlpInfo> = {}): YtdlpInfo => ({
  id: PHOTO_POST.id,
  formats: [{ format_id: "audio", url: PHOTO_POST.audio, ext: "m4a", vcodec: "none" }],
  photos: PHOTO_POST.photos.map((photo) => ({ urls: [photo.url], width: 1080, height: 1440 })),
  duration: PHOTO_POST.audioSeconds,
  ...over,
});

const formats: YtdlpFormat[] = [
  { format_id: "download", url: "https://cdn/wm", vcodec: "h264", format_note: "watermarked" },
  { format_id: "h264_540p", url: "https://cdn/clean.mp4", ext: "mp4", vcodec: "h264", height: 1024 },
];

type FakeDownload = {
  stdout: ReadableStream<Uint8Array>;
  kill(): void;
  exited: Promise<number>;
  size?: Promise<number | undefined>;
  stderr?: Promise<string>;
};
const bytes = (text: string, code = 0, stderr = "", size?: number): FakeDownload => ({
  stdout: new Response(text).body as ReadableStream<Uint8Array>,
  kill() {},
  exited: Promise.resolve(code),
  ...(size !== undefined ? { size: Promise.resolve(size) } : {}),
  stderr: Promise.resolve(stderr),
});
// What yt-dlp prints when TikTok refuses: the link and the video id are in it.
const REFUSED = `ERROR: [TikTok] 7704834703446117662: Unable to download webpage: HTTP Error 403: Forbidden (${VIDEO})`;

function setup(
  options: {
    resolve?: (url: string, timeoutMs: number) => Promise<YtdlpResult>;
    download?: (entry: TunnelEntry) => FakeDownload;
    downloads?: ReturnType<typeof createSlots>;
    relays?: ReturnType<typeof createSlots>;
    renders?: ReturnType<typeof createRenderer>;
    allowRenders?: boolean;
    maxMuxBytes?: number;
    renderWaitMs?: number;
    now?: () => number;
    slots?: ReturnType<typeof createSlots>;
    resolveTimeoutMs?: number;
    slotWaitMs?: number;
    firstByteMs?: number;
    sizeWaitMs?: number;
    retryPauseMs?: number;
  } = {},
) {
  const resolved: string[] = [];
  const timeouts: number[] = [];
  const fetched: TunnelEntry[] = [];
  const logs: string[] = [];
  const app = createApp({
    apiKey: KEY,
    publicUrl: "https://media.example.com/",
    resolve: async (url, timeoutMs) => {
      resolved.push(url);
      timeouts.push(timeoutMs);
      if (options.resolve) return options.resolve(url, timeoutMs);
      // Like yt-dlp with the plugin: photo links come back as a photo post.
      return url.includes("/photo/")
        ? { ok: true, info: photoInfo() }
        : { ok: true, info: { id: "7704834703446117662", formats } };
    },
    store: createTunnelStore({ ttlMs: 600_000, now: options.now }),
    slots: options.slots ?? createSlots(4),
    downloads: options.downloads ?? createSlots(8),
    relays: options.relays ?? createSlots(32),
    download: (entry) => {
      fetched.push(entry);
      return options.download ? options.download(entry) : bytes("VIDEOBYTES");
    },
    renders: options.renders,
    allowRenders: options.allowRenders,
    maxMuxBytes: options.maxMuxBytes,
    renderWaitMs: options.renderWaitMs,
    resolveTimeoutMs: options.resolveTimeoutMs,
    slotWaitMs: options.slotWaitMs,
    firstByteMs: options.firstByteMs,
    sizeWaitMs: options.sizeWaitMs,
    downloadWaitMs: 50,
    retryPauseMs: options.retryPauseMs ?? 5,
    log: (line) => logs.push(line),
  });
  return { app, resolved, fetched, timeouts, logs };
}

const post = (body: unknown, key = KEY) =>
  new Request("http://ytdlp:9100/", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Api-Key ${key}` },
    body: JSON.stringify(body),
  });

async function tunnelId(app: ReturnType<typeof setup>["app"]): Promise<string> {
  const response = await app.fetch(post({ url: VIDEO }));
  const data = (await response.json()) as { url: string };
  return new URL(data.url).searchParams.get("id") ?? "";
}

describe("POST /", () => {
  test("sin la clave correcta → 401", async () => {
    const { app, resolved } = setup();
    const response = await app.fetch(post({ url: VIDEO }, "otra"));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ status: "error", error: { code: "error.api.auth.key.invalid" } });
    expect(resolved).toHaveLength(0);
  });

  test("un enlace que no es de TikTok → unsupported sin ejecutar yt-dlp", async () => {
    const { app, resolved } = setup();
    for (const url of ["https://x.com/u/status/1", "http://www.tiktok.com/@u/video/1", "file:///etc/passwd", 42]) {
      const response = await app.fetch(post({ url }));
      expect(await response.json()).toEqual({ status: "error", error: { code: "error.api.link.unsupported" } });
    }
    expect(resolved).toHaveLength(0);
  });

  test("éxito → túnel bajo la URL pública con nombre de archivo", async () => {
    const { app, resolved } = setup();
    const response = await app.fetch(post({ url: VIDEO, alwaysProxy: true }));
    expect(response.status).toBe(200);
    const data = (await response.json()) as { status: string; url: string; filename: string };
    expect(data.status).toBe("tunnel");
    expect(data.url).toMatch(/^https:\/\/media\.example\.com\/ytdlp\/tunnel\?id=[\w-]{22,}$/);
    expect(data.filename).toBe("tiktok-7704834703446117662.mp4");
    expect(resolved).toEqual([VIDEO]);
    // yt-dlp's answer did not say whether it is a story: neither does the service.
    expect(data).not.toHaveProperty("story");
  });

  test("yt-dlp recibe el enlace normalizado que se validó, no el texto pegado", async () => {
    const { app, resolved, fetched } = setup();
    const pasted = " https://WWW.TikTok.com/@tiktok/video/7704834703446117662\\@evil.example\t";
    const normalized = "https://www.tiktok.com/@tiktok/video/7704834703446117662/@evil.example";
    const { url } = (await (await app.fetch(post({ url: pasted }))).json()) as { url: string };
    expect(resolved).toEqual([normalized]);
    await (await app.fetch(new Request(url))).text();
    expect(fetched).toMatchObject([{ kind: "video", source: normalized }]);
  });

  // A body of 1 KB chunks that counts how many the service reads.
  const counted = (chunks: number, contentLength?: number) => {
    let pulled = 0;
    const chunk = new TextEncoder().encode("x".repeat(1024));
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled += 1;
          if (pulled > chunks) controller.close();
          else controller.enqueue(chunk);
        },
      },
      { highWaterMark: 0 },
    );
    const headers: Record<string, string> = { "Content-Type": "application/json", Authorization: `Api-Key ${KEY}` };
    if (contentLength !== undefined) headers["Content-Length"] = String(contentLength);
    return { request: new Request("http://ytdlp:9100/", { method: "POST", headers, body }), pulled: () => pulled };
  };

  test("un cuerpo que declara más de 8 KB → 400 sin leerlo", async () => {
    const { app, resolved } = setup();
    const { request, pulled } = counted(20, 20 * 1024);
    expect((await app.fetch(request)).status).toBe(400);
    expect(pulled()).toBe(0);
    expect(resolved).toHaveLength(0);
  });

  test("un cuerpo por trozos que pasa de 8 KB → 400 sin leerlo entero", async () => {
    const { app, resolved } = setup();
    const { request, pulled } = counted(100);
    expect((await app.fetch(request)).status).toBe(400);
    expect(pulled()).toBeLessThanOrEqual(10);
    expect(resolved).toHaveLength(0);
  });

  test("error de yt-dlp → su código", async () => {
    const { app } = setup({ resolve: async () => ({ ok: false, stderr: "ERROR: Unsupported URL: x" }) });
    expect(await (await app.fetch(post({ url: VIDEO }))).json()).toEqual({
      status: "error",
      error: { code: "error.api.link.unsupported" },
    });
  });

  test("sin formato sin marca de agua → fetch.empty", async () => {
    const { app, logs } = setup({ resolve: async () => ({ ok: true, info: { id: "1", formats: [formats[0]] } }) });
    expect(await (await app.fetch(post({ url: VIDEO }))).json()).toEqual({
      status: "error",
      error: { code: "error.api.fetch.empty" },
    });
    expect(logs).toEqual(["ytdlp: resolve found no usable format"]);
  });

  test("un fallo al resolver queda en el registro por su clase, sin el enlace", async () => {
    const { app, logs } = setup({ resolve: async () => ({ ok: false, stderr: REFUSED }) });
    await app.fetch(post({ url: VIDEO }));
    expect(logs).toEqual([
      "ytdlp: resolve retried: error.api.fetch.fail (HTTP 403)",
      "ytdlp: resolve failed: error.api.fetch.fail (HTTP 403)",
    ]);
    expect(logs.join(" ")).not.toContain("tiktok");
    expect(logs.join(" ")).not.toContain("7704834703446117662");
  });

  test("un rechazo pasajero de TikTok se reintenta una vez, tras una pausa, y la segunda va bien", async () => {
    let calls = 0;
    const { app, resolved, timeouts, logs } = setup({
      retryPauseMs: 40,
      resolve: async () =>
        ++calls === 1
          ? { ok: false, stderr: REFUSED }
          : { ok: true, info: { id: "7704834703446117662", formats } },
    });
    const started = Date.now();
    const data = (await (await app.fetch(post({ url: VIDEO }))).json()) as { status: string };
    expect(data.status).toBe("tunnel");
    expect(resolved).toEqual([VIDEO, VIDEO]);
    expect(Date.now() - started).toBeGreaterThanOrEqual(40);
    // The second try only gets the time left.
    expect(timeouts[1]).toBeLessThan(timeouts[0]);
    expect(logs).toEqual(["ytdlp: resolve retried: error.api.fetch.fail (HTTP 403)"]);
  });

  test("un error definitivo (privado, sin extractor) no se reintenta", async () => {
    for (const stderr of ["ERROR: [TikTok] 1: This video is private", "ERROR: Unsupported URL: x"]) {
      const { app, resolved } = setup({ resolve: async () => ({ ok: false, stderr }) });
      await app.fetch(post({ url: VIDEO }));
      expect(resolved).toHaveLength(1);
    }
  });

  test("sin tiempo para un segundo intento, no hay segundo intento", async () => {
    const { app, resolved } = setup({ resolveTimeoutMs: 5_000, resolve: async () => ({ ok: false, stderr: REFUSED }) });
    await app.fetch(post({ url: VIDEO }));
    expect(resolved).toHaveLength(1);
  });

  // The fake honours its time limit the way runYtdlp does: it kills yt-dlp and reports a timeout.
  const killedAtLimit = (_url: string, timeoutMs: number) =>
    new Promise<YtdlpResult>((done) => setTimeout(() => done({ ok: false, stderr: "ERROR: yt-dlp timed out" }), timeoutMs));

  test("yt-dlp lento → fetch.fail a tiempo", async () => {
    const { app } = setup({ resolve: killedAtLimit, resolveTimeoutMs: 50 });
    const started = Date.now();
    expect(await (await app.fetch(post({ url: VIDEO }))).json()).toEqual({
      status: "error",
      error: { code: "error.api.fetch.fail" },
    });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  test("yt-dlp recibe solo el tiempo que queda tras esperar un hueco", async () => {
    const slots = createSlots(1);
    const held = await slots.acquire(10);
    setTimeout(() => held?.(), 60);
    const { app, timeouts } = setup({ slots, resolveTimeoutMs: 300, slotWaitMs: 200 });
    await app.fetch(post({ url: VIDEO }));
    expect(timeouts).toHaveLength(1);
    expect(timeouts[0]).toBeLessThanOrEqual(245);
    expect(timeouts[0]).toBeGreaterThan(0);
  });

  test("el hueco sigue ocupado mientras yt-dlp vive, aunque se agote el tiempo", async () => {
    const slots = createSlots(1);
    const { app } = setup({ slots, resolve: killedAtLimit, resolveTimeoutMs: 80, slotWaitMs: 10 });
    const first = app.fetch(post({ url: VIDEO }));
    await new Promise((done) => setTimeout(done, 20));
    const second = await app.fetch(post({ url: VIDEO }));
    expect(second.status).toBe(429);
    expect(await (await first).json()).toEqual({ status: "error", error: { code: "error.api.fetch.fail" } });
  });

  test("el servicio responde antes de que la web abandone (20 s)", () => {
    expect(DEFAULT_RESOLVE_TIMEOUT_MS).toBeLessThanOrEqual(COBALT_TIMEOUT_MS - 2000);
    expect(DEFAULT_SLOT_WAIT_MS).toBeLessThan(DEFAULT_RESOLVE_TIMEOUT_MS);
  });

  test("sin hueco libre → 429 rate_exceeded", async () => {
    const slots = createSlots(1);
    await slots.acquire(10);
    const { app, resolved } = setup({ slots, slotWaitMs: 50 });
    const response = await app.fetch(post({ url: VIDEO }));
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ status: "error", error: { code: "error.api.rate_exceeded" } });
    expect(resolved).toHaveLength(0);
  });
});

describe("GET /tunnel", () => {
  test("retransmite la descarga de yt-dlp del enlace y formato que el servicio resolvió", async () => {
    const { app, fetched, logs } = setup({ download: () => bytes("VIDEOBYTES", 0, "", 10) });
    const id = await tunnelId(app);
    const response = await app.fetch(new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${id}`));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBe("10");
    expect(await response.text()).toBe("VIDEOBYTES");
    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="tiktok-7704834703446117662.mp4"');
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(fetched).toEqual([
      { kind: "video", source: VIDEO, formatId: "h264_540p", filename: "tiktok-7704834703446117662.mp4", ext: "mp4" },
    ]);
    expect(logs).toEqual([]);
  });

  test("guarda espejos CDN, cabeceras, cookies sin comillas y devuelve túnel de portada para videos de TikTok", async () => {
    const V16 = "https://v16-webapp-prime.tiktok.com/video/tos/clip/?a=1988";
    const V19 = "https://v19-webapp-prime.tiktok.com/video/tos/clip/?a=1988";
    const COVER = `${CDN}cover.jpeg?x=1`;
    const { app, fetched } = setup({
      resolve: async () => ({
        ok: true,
        info: {
          id: "7698454171590184244",
          formats: [
            {
              format_id: "play",
              url: V19,
              ext: "mp4",
              vcodec: "h264",
              height: 3840,
              http_headers: { Referer: VIDEO, "User-Agent": "UA" },
              cookies: 'ttwid=abc; Domain=.tiktok.com; Path=/; tt_chain_token="tok=="; Domain=.tiktok.com',
            },
          ],
          playUrls: [V16, V19, "https://www.tiktok.com/aweme/v1/play/"],
          thumbnails: [
            { id: "dynamicCover", url: `${CDN}dyn.webp`, preference: -2 },
            { id: "cover", url: COVER, preference: -1 },
          ],
        },
      }),
      download: () => bytes("BYTES", 0, "", 5),
    });

    const answer = (await (await app.fetch(post({ url: VIDEO }))).json()) as {
      status: string;
      url: string;
      filename: string;
      thumb?: string;
    };
    expect(answer.status).toBe("tunnel");
    expect(answer.thumb).toMatch(/^https:\/\/media\.example\.com\/ytdlp\/tunnel\?id=[\w-]{22,}$/);

    const videoRes = await app.fetch(new Request(answer.url));
    expect(videoRes.status).toBe(200);
    expect(await videoRes.text()).toBe("BYTES");

    const thumbRes = await app.fetch(new Request(answer.thumb!));
    expect(thumbRes.status).toBe(200);
    expect(thumbRes.headers.get("content-type")).toBe("image/jpeg");
    expect(await thumbRes.text()).toBe("BYTES");

    expect(fetched).toEqual([
      {
        kind: "video",
        source: VIDEO,
        formatId: "play",
        urls: [V19, V16],
        headers: { Referer: VIDEO, "User-Agent": "UA" },
        cookie: "ttwid=abc; tt_chain_token=tok==",
        filename: "tiktok-7698454171590184244.mp4",
        ext: "mp4",
      },
      {
        kind: "photo",
        url: COVER,
        filename: "tiktok-7698454171590184244-thumb.jpg",
        ext: "jpg",
      },
    ]);
  });

  test("si la descarga no anuncia tamaño (o tarda demasiado en hacerlo), sale sin Content-Length", async () => {
    const noSize = setup({ download: () => bytes("VIDEOBYTES") });
    const id1 = await tunnelId(noSize.app);
    const res1 = await noSize.app.fetch(new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${id1}`));
    expect(res1.status).toBe(200);
    expect(res1.headers.get("content-length")).toBeNull();
    expect(await res1.text()).toBe("VIDEOBYTES");

    const slowSize = setup({
      sizeWaitMs: 20,
      download: () => ({
        stdout: new Response("VIDEOBYTES").body as ReadableStream<Uint8Array>,
        kill() {},
        exited: Promise.resolve(0),
        size: new Promise(() => {}),
      }),
    });
    const id2 = await tunnelId(slowSize.app);
    const res2 = await slowSize.app.fetch(new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${id2}`));
    expect(res2.status).toBe(200);
    expect(res2.headers.get("content-length")).toBeNull();
    expect(await res2.text()).toBe("VIDEOBYTES");
  });

  test("si la descarga acaba antes o pasa de su Content-Length, el flujo se rompe", async () => {
    const short = setup({ download: () => bytes("PART", 0, "", 10) });
    const shortId = await tunnelId(short.app);
    const shortRes = await short.app.fetch(new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${shortId}`));
    expect(shortRes.headers.get("content-length")).toBe("10");
    await expect(shortRes.text()).rejects.toThrow();
    expect(short.logs).toEqual(["ytdlp: download ended before declared length"]);

    const over = setup({
      download: () => ({
        stdout: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("1234"));
            controller.enqueue(new TextEncoder().encode("567890"));
            controller.close();
          },
        }),
        kill() {},
        exited: Promise.resolve(0),
        size: Promise.resolve(6),
      }),
    });
    const overId = await tunnelId(over.app);
    const overRes = await over.app.fetch(new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${overId}`));
    expect(overRes.headers.get("content-length")).toBe("6");
    await expect(overRes.text()).rejects.toThrow();
    expect(over.logs).toEqual(["ytdlp: download exceeded declared length"]);
  });

  test("si el visitante cancela, se mata la descarga", async () => {
    let killed = false;
    const { app } = setup({
      download: () => ({
        stdout: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("PART"));
          },
        }),
        kill() {
          killed = true;
        },
        exited: new Promise(() => {}),
      }),
    });
    const id = await tunnelId(app);
    const response = await app.fetch(new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${id}`));
    const reader = response.body?.getReader();
    await reader?.read();
    await reader?.cancel();
    expect(killed).toBe(true);
  });

  const endless = (onKill: () => void): FakeDownload => ({
    stdout: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("PART"));
      },
    }),
    kill: onKill,
    exited: new Promise(() => {}),
  });

  test("sin primer byte a tiempo → 502, se mata la descarga y se libera el hueco", async () => {
    let killed = 0;
    const downloads = createSlots(1);
    let calls = 0;
    const { app } = setup({
      downloads,
      firstByteMs: 30,
      download: () => {
        calls += 1;
        if (calls === 1) {
          return { stdout: new ReadableStream<Uint8Array>(), kill: () => (killed += 1), exited: new Promise(() => {}) };
        }
        return bytes("VIDEOBYTES");
      },
    });
    const id = await tunnelId(app);
    const stalled = await app.fetch(new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${id}`));
    expect(stalled.status).toBe(502);
    expect(killed).toBe(1);
    const next = await app.fetch(new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${id}`));
    expect(next.status).toBe(200);
  });

  test("si el visitante se desconecta, se mata la descarga", async () => {
    let killed = false;
    const { app } = setup({ download: () => endless(() => (killed = true)) });
    const id = await tunnelId(app);
    const disconnect = new AbortController();
    const response = await app.fetch(
      new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${id}`, { signal: disconnect.signal }),
    );
    await response.body?.getReader().read();
    disconnect.abort();
    await new Promise((done) => setTimeout(done, 10));
    expect(killed).toBe(true);
  });

  test("una desconexión real por el socket mata la descarga", async () => {
    let killed = false;
    const { app } = setup({ download: () => endless(() => (killed = true)) });
    const server = await serveApp({ port: 0, hostname: "127.0.0.1", fetch: app.fetch });
    try {
      const id = await tunnelId(app);
      const visitor = new AbortController();
      const response = await fetch(`http://127.0.0.1:${server.port}/ytdlp/tunnel?id=${id}`, {
        signal: visitor.signal,
      });
      expect(response.status).toBe(200);
      await response.body?.getReader().read();
      visitor.abort();
      for (let waited = 0; !killed && waited < 2000; waited += 20) {
        await new Promise((done) => setTimeout(done, 20));
      }
      expect(killed).toBe(true);
    } finally {
      server.stop(true);
    }
  });

  test("una descarga que falla queda en el registro por su salida y su clase, sin el enlace", async () => {
    const { app, logs } = setup({ download: () => bytes("PART", 1, REFUSED) });
    const id = await tunnelId(app);
    const response = await app.fetch(new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${id}`));
    await expect(response.text()).rejects.toThrow();
    expect(logs).toEqual(["ytdlp: download failed: exit 1, error.api.fetch.fail (HTTP 403)"]);
    expect(logs.join(" ")).not.toContain("tiktok");
    expect(logs.join(" ")).not.toContain(id);
  });

  test("yt-dlp sin un solo byte → 502 y una línea en el registro", async () => {
    const { app, logs } = setup({ download: () => bytes("", 1, REFUSED) });
    const id = await tunnelId(app);
    expect((await app.fetch(new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${id}`))).status).toBe(502);
    expect(logs).toEqual(["ytdlp: download failed: exit 1, error.api.fetch.fail (HTTP 403)"]);
  });

  test("un atasco antes del primer byte queda en el registro", async () => {
    const { app, logs } = setup({
      firstByteMs: 30,
      download: () => ({ stdout: new ReadableStream<Uint8Array>(), kill() {}, exited: new Promise(() => {}) }),
    });
    const id = await tunnelId(app);
    expect((await app.fetch(new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${id}`))).status).toBe(502);
    expect(logs).toEqual(["ytdlp: download stalled before its first byte"]);
  });

  test("un visitante que se va no queda registrado como fallo", async () => {
    let exit: (code: number) => void = () => {};
    const exited = new Promise<number>((done) => (exit = done));
    const { app, logs } = setup({
      download: () => ({ ...endless(() => exit(137)), exited, stderr: Promise.resolve("") }),
    });
    const id = await tunnelId(app);
    const disconnect = new AbortController();
    const response = await app.fetch(
      new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${id}`, { signal: disconnect.signal }),
    );
    const reader = response.body!.getReader();
    await reader.read();
    const waiting = reader.read().catch(() => {});
    await new Promise((done) => setTimeout(done, 10));
    disconnect.abort();
    await waiting;
    await new Promise((done) => setTimeout(done, 20));
    expect(logs).toEqual([]);
  });

  test("un visitante que se va antes del primer byte tampoco queda registrado", async () => {
    let exit: (code: number) => void = () => {};
    const exited = new Promise<number>((done) => (exit = done));
    const { app, logs } = setup({
      download: () => ({
        stdout: new ReadableStream<Uint8Array>(),
        kill: () => exit(137),
        exited,
        stderr: Promise.resolve(""),
      }),
    });
    const id = await tunnelId(app);
    const disconnect = new AbortController();
    setTimeout(() => disconnect.abort(), 10);
    const response = await app.fetch(
      new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${id}`, { signal: disconnect.signal }),
    );
    expect(response.status).toBe(499);
    expect(logs).toEqual([]);
  });

  test("una descarga que muere a medias no termina como completa", async () => {
    const { app } = setup({ download: () => bytes("PART", 1) });
    const id = await tunnelId(app);
    const response = await app.fetch(new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${id}`));
    expect(response.status).toBe(200);
    await expect(response.text()).rejects.toThrow();
  });

  test("un mismo túnel admite como mucho 2 descargas a la vez", async () => {
    const { app } = setup({ download: () => endless(() => {}) });
    const id = await tunnelId(app);
    const other = await tunnelId(app);
    const open = async (tunnel: string) => app.fetch(new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${tunnel}`));
    expect((await open(id)).status).toBe(200);
    expect((await open(id)).status).toBe(200);
    expect((await open(id)).status).toBe(429);
    expect((await open(other)).status).toBe(200);
  });

  test("sin hueco para otra descarga → 503", async () => {
    const downloads = createSlots(1);
    await downloads.acquire(10);
    const { app, fetched } = setup({ downloads });
    const id = await tunnelId(app);
    const response = await app.fetch(new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${id}`));
    expect(response.status).toBe(503);
    expect(fetched).toHaveLength(0);
  });

  test("id inventado → 404 sin descargar nada", async () => {
    const { app, fetched } = setup();
    expect((await app.fetch(new Request("http://ytdlp:9100/ytdlp/tunnel?id=inventado"))).status).toBe(404);
    expect((await app.fetch(new Request("http://ytdlp:9100/ytdlp/tunnel"))).status).toBe(404);
    expect(fetched).toHaveLength(0);
  });

  test("id caducado → 404", async () => {
    let now = 0;
    const { app, fetched } = setup({ now: () => now });
    const id = await tunnelId(app);
    now = 600_000;
    expect((await app.fetch(new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${id}`))).status).toBe(404);
    expect(fetched).toHaveLength(0);
  });

  test("yt-dlp no puede descargar → 502, nunca un archivo vacío", async () => {
    const { app } = setup({ download: () => bytes("", 1) });
    const id = await tunnelId(app);
    const response = await app.fetch(new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${id}`));
    expect(response.status).toBe(502);
    expect(response.headers.get("content-disposition")).toBeNull();
  });
});

type Picker = { status: string; picker: { type: string; url: string }[]; audio?: string; audioFilename?: string };

describe("POST / con una publicación de fotos", () => {
  test("yt-dlp (con el plugin) lee la publicación: picker con un túnel por foto y el sonido en MP3", async () => {
    const { app, resolved, timeouts } = setup();
    const response = await app.fetch(post({ url: PHOTOS }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const data = (await response.json()) as Picker;
    expect(data.status).toBe("picker");
    expect(data.picker).toHaveLength(2);
    for (const item of data.picker) {
      expect(item.type).toBe("photo");
      expect(item.url).toMatch(/^https:\/\/media\.example\.com\/ytdlp\/tunnel\?id=[\w-]{22,}$/);
    }
    expect(new Set(data.picker.map((item) => item.url)).size).toBe(2);
    expect(data.audio).toMatch(/^https:\/\/media\.example\.com\/ytdlp\/tunnel\?id=[\w-]{22,}$/);
    expect(data.audioFilename).toBe("tiktok-7704774145829063967-audio.mp3");
    // The service never fetches TikTok's page itself: yt-dlp gets the link, within the time left.
    expect(resolved).toEqual([PHOTOS]);
    expect(timeouts[0]).toBeLessThanOrEqual(DEFAULT_RESOLVE_TIMEOUT_MS);
  });

  test("sin sonido, el picker llega sin audio", async () => {
    const { app } = setup({ resolve: async () => ({ ok: true, info: photoInfo({ formats: [], duration: undefined }) }) });
    const data = (await (await app.fetch(post({ url: PHOTOS }))).json()) as Picker;
    expect(data.picker).toHaveLength(2);
    expect(data.audio).toBeUndefined();
    expect(data.audioFilename).toBeUndefined();
  });

  test("un enlace corto va a yt-dlp tal como se pegó, y si lleva a fotos, llegan las fotos", async () => {
    const { app, resolved } = setup({ resolve: async () => ({ ok: true, info: photoInfo() }) });
    const data = (await (await app.fetch(post({ url: SHORT }))).json()) as Picker;
    expect(data.status).toBe("picker");
    expect(resolved).toEqual([SHORT]);
  });

  test("un enlace corto a un video sigue siendo un video", async () => {
    const { app, resolved } = setup();
    expect(((await (await app.fetch(post({ url: SHORT }))).json()) as { status: string }).status).toBe("tunnel");
    expect(resolved).toEqual([SHORT]);
  });

  test("una foto fuera de los servidores de TikTok → fetch.empty, y el registro dice por qué sin el enlace", async () => {
    const { app, logs } = setup({
      resolve: async () => ({ ok: true, info: photoInfo({ photos: [{ urls: ["https://evil.example/a.jpeg"] }] }) }),
    });
    expect(await (await app.fetch(post({ url: PHOTOS }))).json()).toEqual({
      status: "error",
      error: { code: "error.api.fetch.empty" },
    });
    expect(logs).toEqual(["ytdlp: photos failed: photo off cdn"]);
  });

  test("un fallo de yt-dlp con una publicación de fotos → su código, como con los videos", async () => {
    const { app, logs } = setup({
      resolve: async () => ({ ok: false, stderr: "ERROR: [MostSaverTikTokPhoto] 1: This post is private. Log into an account" }),
    });
    expect(await (await app.fetch(post({ url: PHOTOS }))).json()).toEqual({
      status: "error",
      error: { code: "error.api.content.video.unavailable" },
    });
    expect(logs).toEqual(["ytdlp: resolve failed: error.api.content.video.unavailable"]);
  });
});

describe("POST / con una historia o una sola foto", () => {
  const STORY = "https://vt.tiktok.com/ZS9abcStory/";
  const ONE = [{ urls: [`${CDN}a~tplv-photomode-image.jpeg?x-signature=1`], width: 1440, height: 2560 }];
  type Answer = { status: string; url?: string; filename?: string; story?: boolean; picker?: unknown[]; audio?: string };
  const answerFor = async (info: YtdlpInfo, renders?: ReturnType<typeof createRenderer>) => {
    const { app } = setup({ renders, resolve: async () => ({ ok: true, info }) });
    return { app, data: (await (await app.fetch(post({ url: STORY }))).json()) as Answer };
  };

  test("dice si un video es una historia, como lo dice el plugin", async () => {
    const story = await answerFor({ id: "7711000000000000001", formats, story: true });
    expect(story.data).toMatchObject({ status: "tunnel", filename: "tiktok-7711000000000000001.mp4", story: true });
    expect((await answerFor({ id: "7704834703446117662", formats, story: false })).data.story).toBe(false);
  });

  test("una sola foto sin sonido (casi todas las historias de foto) es un solo archivo, que se descarga como JPEG", async () => {
    const { app, data } = await answerFor(photoInfo({ photos: ONE, formats: [], duration: undefined, story: true }), fakeRenders().renders);
    expect(data).toEqual({
      status: "tunnel",
      url: expect.stringMatching(/^https:\/\/media\.example\.com\/ytdlp\/tunnel\?id=[\w-]{22,}$/),
      filename: "tiktok-7704774145829063967.jpg",
      story: true,
    });
    const response = await app.fetch(new Request(data.url ?? ""));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="tiktok-7704774145829063967.jpg"');
  });

  test("una historia de fotos con sonido llega como cualquier publicación de fotos: fotos, sonido y video", async () => {
    const { data } = await answerFor(photoInfo({ story: true }), fakeRenders().renders);
    expect(data).toMatchObject({ status: "picker", story: true });
    expect(data.picker).toHaveLength(2);
    expect(data.audio).toBeTruthy();
    expect(data).toHaveProperty("slideshow");
    // One photo with its sound is a post to play, not a lone photo.
    const single = await answerFor(photoInfo({ photos: ONE, story: false }), fakeRenders().renders);
    expect(single.data).toMatchObject({ status: "picker", story: false });
    expect(single.data.picker).toHaveLength(1);
  });
});

describe("GET /tunnel de fotos y sonido", () => {
  async function pickerOf(app: ReturnType<typeof setup>["app"]): Promise<Picker> {
    return (await (await app.fetch(post({ url: PHOTOS }))).json()) as Picker;
  }

  test("una foto se descarga como JPEG con su número en el nombre", async () => {
    const { app, fetched } = setup({ download: () => bytes("JPEGBYTES") });
    const data = await pickerOf(app);
    const response = await app.fetch(new Request(data.picker[1].url));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("JPEGBYTES");
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="tiktok-7704774145829063967-2.jpg"');
    expect(fetched).toEqual([
      {
        kind: "photo",
        url: `${CDN}b~tplv-photomode-image.jpeg?x-signature=2`,
        filename: "tiktok-7704774145829063967-2.jpg",
        ext: "jpg",
      },
    ]);
  });

  test("el sonido se descarga como MP3", async () => {
    const { app, fetched } = setup({ download: () => bytes("MP3BYTES") });
    const data = await pickerOf(app);
    const response = await app.fetch(new Request(data.audio ?? ""));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="tiktok-7704774145829063967-audio.mp3"',
    );
    expect(fetched).toMatchObject([{ kind: "audio", url: "https://v77.tiktokcdn.com/sound/?mime_type=audio_mp4" }]);
  });

  test("las fotos tienen sus propios huecos: los procesos ocupados no las frenan", async () => {
    const downloads = createSlots(1);
    await downloads.acquire(10);
    const { app } = setup({ downloads, download: () => bytes("BYTES") });
    const data = await pickerOf(app);
    expect((await app.fetch(new Request(data.picker[0].url))).status).toBe(200);
    // the sound may need ffmpeg: it waits for a process slot like a video
    expect((await app.fetch(new Request(data.audio ?? ""))).status).toBe(503);
  });

  test("sin hueco para otra foto → 503 sin descargar nada", async () => {
    const relays = createSlots(1);
    await relays.acquire(10);
    const { app, fetched } = setup({ relays });
    const data = await pickerOf(app);
    expect((await app.fetch(new Request(data.picker[0].url))).status).toBe(503);
    expect(fetched).toHaveLength(0);
  });

  test("una foto que no llega → 502 y el motivo del relevo en el registro", async () => {
    const { app, logs } = setup({ download: () => bytes("", 1, "relay: HTTP 403") });
    const data = await pickerOf(app);
    expect((await app.fetch(new Request(data.picker[0].url))).status).toBe(502);
    expect(logs).toEqual(["ytdlp: download failed: exit 1, relay: HTTP 403"]);
  });
});

const videoDir = mkdtempSync(join(tmpdir(), "app-video-"));
afterAll(() => rmSync(videoDir, { recursive: true, force: true }));

/** A renderer stand-in: one job per key, settled when the test says so (or born settled with `outcome`). */
function fakeRenders(progress = 0.4, outcome?: RenderOutcome, opts: { idle?: boolean } = {}) {
  const started: { key: string; source: SlideshowSource }[] = [];
  const transcoded: { key: string; source: TranscodeSource }[] = [];
  const muxed: { key: string; source: MuxSource }[] = [];
  const delivered: string[] = [];
  const watched: string[] = [];
  const watchedPrewarm: boolean[] = [];
  const unwatched: string[] = [];
  let idle = opts.idle ?? true;
  const jobs = new Map<string, RenderJob & { settle: (outcome: RenderOutcome) => void }>();
  const getOrCreate = (key: string) => {
    let job = jobs.get(key);
    if (!job) {
      let settle!: (outcome: RenderOutcome) => void;
      const done = new Promise<RenderOutcome>((resolve) => (settle = resolve));
      job = { progress, done, settle };
      jobs.set(key, job);
      if (outcome) settle(outcome);
    }
    return job;
  };
  const renders = {
    start(key: string, source: SlideshowSource) {
      started.push({ key, source });
      return getOrCreate(key);
    },
    startTranscode(key: string, source: TranscodeSource) {
      transcoded.push({ key, source });
      return getOrCreate(key);
    },
    startMux(key: string, source: MuxSource) {
      muxed.push({ key, source });
      return getOrCreate(key);
    },
    watch(key: string, watchOpts?: { prewarm?: boolean }) {
      watched.push(key);
      watchedPrewarm.push(Boolean(watchOpts?.prewarm));
      let left = false;
      return () => {
        if (left) return;
        left = true;
        unwatched.push(key);
      };
    },
    has: (key: string) => jobs.has(key),
    isEncodeIdle: () => idle,
    delivered(key: string) {
      delivered.push(key);
    },
    size: () => jobs.size,
  } as unknown as ReturnType<typeof createRenderer>;
  const settleAll = (outcome: RenderOutcome) => {
    for (const job of jobs.values()) job.settle(outcome);
  };
  const setIdle = (value: boolean) => {
    idle = value;
  };
  return { renders, started, transcoded, muxed, delivered, watched, watchedPrewarm, unwatched, settleAll, setIdle };
}

function videoFile(content: string): { path: string; size: number } {
  const path = join(videoDir, `${crypto.randomUUID()}.mp4`);
  writeFileSync(path, content);
  return { path, size: Buffer.byteLength(content) };
}

/** NDJSON lines from a progress stream, until it ends. */
async function lines(response: Response): Promise<Record<string, unknown>[]> {
  return (await response.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("el video de una publicación de fotos", () => {
  test("el picker lo trae, con su nombre, cuando el servicio hace videos", async () => {
    const { renders } = fakeRenders();
    const { app } = setup({ renders });
    const data = (await (await app.fetch(post({ url: PHOTOS }))).json()) as Picker & {
      slideshow?: string;
      slideshowFilename?: string;
    };
    expect(data.slideshow).toMatch(/^https:\/\/media\.example\.com\/ytdlp\/tunnel\?id=[\w-]{22,}$/);
    expect(data.slideshowFilename).toBe("tiktok-7704774145829063967.mp4");
    expect(data.picker).toHaveLength(2);
    expect(data.audio).toBeTruthy();
  });

  test("sin videos activados, con una sola foto sin sonido, o con un sonido de más de 10 minutos, no hay video", async () => {
    const plain = setup();
    expect(((await (await plain.app.fetch(post({ url: PHOTOS }))).json()) as { slideshow?: string }).slideshow).toBeUndefined();

    const one = [{ urls: [`${CDN}a.jpeg`] }];
    const sound = [{ format_id: "audio", url: `${CDN}s`, vcodec: "none" }];
    const cases: YtdlpInfo[] = [
      // A lone silent photo is a single file, never a video.
      photoInfo({ photos: one, formats: [], duration: undefined }),
      photoInfo({ photos: one, formats: sound, duration: 601 }),
    ];
    for (const info of cases) {
      const { app } = setup({ renders: fakeRenders().renders, resolve: async () => ({ ok: true, info }) });
      expect(((await (await app.fetch(post({ url: PHOTOS }))).json()) as { slideshow?: string }).slideshow).toBeUndefined();
    }
    // One photo with its sound, or several silent photos: there is a video.
    for (const info of [
      photoInfo({ photos: one, formats: sound, duration: 600 }),
      photoInfo({ photos: [...one, { urls: [`${CDN}b.jpeg`] }], formats: [], duration: undefined }),
    ]) {
      const { app } = setup({ renders: fakeRenders().renders, resolve: async () => ({ ok: true, info }) });
      expect(((await (await app.fetch(post({ url: PHOTOS }))).json()) as { slideshow?: string }).slideshow).toBeTruthy();
    }
  });

  async function slideshowOf(app: ReturnType<typeof setup>["app"]): Promise<string> {
    const data = (await (await app.fetch(post({ url: PHOTOS }))).json()) as { slideshow: string };
    return data.slideshow.replace("https://media.example.com/", "http://ytdlp:9100/");
  }

  test("prepare: avisa del progreso cada medio segundo y termina en ready con el tamaño", async () => {
    const { renders, started, settleAll } = fakeRenders(0.4);
    const { app } = setup({ renders });
    const url = await slideshowOf(app);
    const response = await app.fetch(new Request(`${url}&prepare=1`));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/x-ndjson");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("cache-control")).toBe("no-store");
    setTimeout(() => settleAll({ ok: true, path: "/x/video.mp4", size: 1234 }), 1100);
    const received = await lines(response);
    expect(received[0]).toEqual({ progress: 0.4 });
    expect(received.length).toBeGreaterThanOrEqual(3);
    expect(received.at(-1)).toEqual({ ready: true, size: 1234 });
    expect(started[0].source).toEqual({ photos: PHOTO_POST.photos, audio: PHOTO_POST.audio });
  });

  test("prepare: un render que falla o que no encuentra turno lo dice", async () => {
    for (const [outcome, error] of [
      [{ ok: false, reason: "render: ffmpeg failed" }, "failed"],
      [{ ok: false, reason: "render: busy" }, "busy"],
    ] as const) {
      const { renders } = fakeRenders(0, outcome);
      const { app } = setup({ renders });
      const url = await slideshowOf(app);
      const response = await app.fetch(new Request(`${url}&prepare=1`));
      expect((await lines(response)).at(-1)).toEqual({ error });
    }
  });

  test("la descarga espera al render y envía el MP4; entregado entero, se borra", async () => {
    const { renders, delivered, settleAll } = fakeRenders();
    const { app } = setup({ renders });
    const url = await slideshowOf(app);
    const timeouts: number[] = [];
    const server: IdleTimeouts = { timeout: (_request, seconds) => timeouts.push(seconds) };
    const pending = app.fetch(new Request(url), server);
    const file = videoFile("MP4BYTES");
    setTimeout(() => settleAll({ ok: true, ...file }), 30);
    const response = await pending;
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(response.headers.get("content-length")).toBe(String(file.size));
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="tiktok-7704774145829063967.mp4"');
    expect(await response.text()).toBe("MP4BYTES");
    expect(delivered).toEqual([new URL(url).searchParams.get("id") ?? ""]);
    // The render may outlast Bun's idle timeout: the request asked for more.
    expect(timeouts).toHaveLength(1);
    expect(timeouts[0]).toBeGreaterThan(60);
  });

  test("una descarga cortada no cuenta como entregada", async () => {
    const { renders, delivered } = fakeRenders(1, { ok: true, ...videoFile("X".repeat(512 * 1024)) });
    const { app } = setup({ renders });
    const url = await slideshowOf(app);
    const response = await app.fetch(new Request(url));
    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    expect(delivered).toEqual([]);
  });

  test("un render que falla → 502; sin turno → 503; demasiado lento → 504 en el registro", async () => {
    const one = setup({ renders: fakeRenders(0, { ok: false, reason: "render: photo HTTP 403" }).renders });
    const url = await slideshowOf(one.app);
    expect((await one.app.fetch(new Request(url))).status).toBe(502);

    const two = setup({ renders: fakeRenders(0, { ok: false, reason: "render: busy" }).renders });
    const busyUrl = await slideshowOf(two.app);
    const refused = await two.app.fetch(new Request(busyUrl));
    expect(refused.status).toBe(503);
    expect(refused.headers.get("retry-after")).toBe("30");

    const slow = setup({ renders: fakeRenders().renders, renderWaitMs: 30 });
    const slowUrl = await slideshowOf(slow.app);
    expect((await slow.app.fetch(new Request(slowUrl))).status).toBe(504);
    expect(slow.logs).toEqual(["ytdlp: video not ready in time"]);
  });

  test("un mismo video admite como mucho 2 peticiones a la vez, contando las de progreso", async () => {
    const { renders } = fakeRenders();
    const { app } = setup({ renders });
    const url = await slideshowOf(app);
    const first = await app.fetch(new Request(`${url}&prepare=1`));
    const second = await app.fetch(new Request(`${url}&prepare=1`));
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect((await app.fetch(new Request(`${url}&prepare=1`))).status).toBe(429);
    await first.body?.cancel();
    expect((await app.fetch(new Request(`${url}&prepare=1`))).status).toBe(200);
  });

  test("si el visitante corta prepare o una descarga en espera, avisa al renderer y libera el hueco al instante", async () => {
    const { renders, watched, unwatched } = fakeRenders();
    const { app } = setup({ renders });
    const url = await slideshowOf(app);
    const id = new URL(url).searchParams.get("id") ?? "";

    const abortPrep = new AbortController();
    const prep = await app.fetch(new Request(`${url}&prepare=1`, { signal: abortPrep.signal }));
    expect(prep.status).toBe(200);
    expect(watched).toEqual([id]);
    abortPrep.abort();
    expect(unwatched).toEqual([id]);

    const abortWait = new AbortController();
    const waiting = app.fetch(new Request(url, { signal: abortWait.signal }));
    await Bun.sleep(10);
    abortWait.abort();
    const waitRes = await waiting;
    expect(waitRes.status).toBe(499);
    expect(watched).toEqual([id, id]);
    expect(unwatched).toEqual([id, id]);
  });
});

describe("POST / con videos de Facebook", () => {
  const FB_LINK = "https://www.facebook.com/share/r/1FCEBSJXpu/?mibextid=wwXIfr";
  const FB_CDN = "https://video.feyp1-1.fna.fbcdn.net/o1/v/t2/f2/";
  const FB_THUMB = "https://scontent.feyp1-1.fna.fbcdn.net/v/t15.5256-10/thumb.jpg";

  test("video DASH H.264 1080p → prepare: true con startMux y Content-Length exacto (y respaldo directo si supera maxMuxBytes)", async () => {
    const efg720 = encodeURIComponent(
      Buffer.from(JSON.stringify({ vencode_tag: "xpv_progressive.FACEBOOK..C3.720.dash_h264-basic-gen2_720p" })).toString("base64"),
    );
    const fbFormats: YtdlpFormat[] = [
      { format_id: "aud", url: `${FB_CDN}a.m4a`, ext: "m4a", vcodec: "none", acodec: "mp4a.40.5", tbr: 54 },
      { format_id: "hd", url: `${FB_CDN}hd.mp4?efg=${efg720}&bitrate=967829`, ext: "mp4" },
      { format_id: "v1080", url: `${FB_CDN}1080.mp4`, ext: "mp4", width: 1080, height: 1920, vcodec: "avc1.640028", acodec: "none", tbr: 882 },
    ];
    const { renders, muxed, delivered, settleAll } = fakeRenders(0.5);
    const { app, resolved, fetched } = setup({
      renders,
      resolve: async () => ({
        ok: true,
        info: { id: "1460786532926224", duration: 60, thumbnails: [{ id: "thumbnail", url: FB_THUMB }], formats: fbFormats },
      }),
    });
    const response = await app.fetch(post({ url: FB_LINK }));
    expect(response.status).toBe(200);
    const data = (await response.json()) as { status: string; url: string; filename: string; prepare?: boolean; thumb?: string };
    expect(data.status).toBe("tunnel");
    expect(data.filename).toBe("facebook-1460786532926224.mp4");
    expect(data.prepare).toBe(true);
    expect(data.thumb).toMatch(/^https:\/\/media\.example\.com\/ytdlp\/tunnel\?id=[\w-]{22,}$/);
    expect(resolved).toEqual([FB_LINK]);

    const localUrl = data.url.replace("https://media.example.com/", "http://ytdlp:9100/");
    const file = videoFile("FBMUXEDMP4");
    const prepRes = await app.fetch(new Request(`${localUrl}&prepare=1`));
    setTimeout(() => settleAll({ ok: true, ...file }), 20);
    expect((await lines(prepRes)).at(-1)).toEqual({ ready: true, size: file.size });
    expect(muxed[0].source).toMatchObject({
      videoUrls: [`${FB_CDN}1080.mp4`],
      audioUrls: [`${FB_CDN}a.m4a`],
      cdn: "facebook",
    });
    expect(muxed[0].source.fallback).toBeDefined();
    await new Response(muxed[0].source.fallback!().stdout).text();
    await (await app.fetch(new Request(data.thumb!.replace("https://media.example.com/", "http://ytdlp:9100/")))).text();
    expect(fetched).toEqual([
      { kind: "fb_video", url: `${FB_CDN}hd.mp4?efg=${efg720}&bitrate=967829`, filename: "facebook-1460786532926224.mp4", ext: "mp4" },
      { kind: "photo", cdn: "facebook", url: FB_THUMB, filename: "facebook-1460786532926224-thumb.jpg", ext: "jpg" },
    ]);

    const dlRes = await app.fetch(new Request(localUrl));
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get("content-length")).toBe(String(file.size));
    expect(await dlRes.text()).toBe("FBMUXEDMP4");
    expect(delivered).toEqual([new URL(localUrl).searchParams.get("id") ?? ""]);

    // Oversized Facebook DASH (> maxMuxBytes) redirects straight to Meta progressive CDN (always has Content-Length).
    const huge = setup({
      renders: fakeRenders().renders,
      maxMuxBytes: 1 << 20,
      resolve: async () => ({
        ok: true,
        info: { id: "1460786532926224", duration: 120, formats: fbFormats },
      }),
    });
    const hugeData = (await (await huge.app.fetch(post({ url: FB_LINK }))).json()) as {
      status: string;
      url: string;
      prepare?: boolean;
    };
    expect(hugeData.status).toBe("redirect");
    expect(hugeData.prepare).toBeUndefined();
    expect(hugeData.url).toBe(`${FB_CDN}hd.mp4?efg=${efg720}&bitrate=967829&dl=1`);
  });

  test("enlace /share/ que resulta ser una historia → story.login_required sin registrar fallo en Sentry", async () => {
    const { app, logs } = setup({
      resolve: async () => ({ ok: false, stderr: "ERROR: [facebook] story requires login" }),
    });
    const response = await app.fetch(post({ url: "https://www.facebook.com/share/1LzVayN3Yn/?mibextid=wwXIfr" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      status: "error",
      error: { code: "error.api.content.story.login_required" },
    });
    expect(logs).toEqual([]);
  });

  test("video solo progresivo → redirect directo al CDN de Meta con dl=1; DASH silencioso → túnel fb_video", async () => {
    const { app, fetched } = setup({
      resolve: async () => ({
        ok: true,
        info: {
          id: "2316577405780062",
          formats: [{ format_id: "hd", url: `${FB_CDN}hd.mp4`, ext: "mp4" }],
        },
      }),
    });
    const data = (await (await app.fetch(post({ url: "https://www.facebook.com/100088728371740/videos/2316577405780062/" }))).json()) as {
      status: string;
      url: string;
      filename: string;
      thumb?: string;
    };
    expect(data.status).toBe("redirect");
    expect(data.url).toBe(`${FB_CDN}hd.mp4?dl=1`);
    expect(data.filename).toBe("facebook-2316577405780062.mp4");
    expect(data.thumb).toBeUndefined();
    expect(fetched).toEqual([]);

    // Silent DASH video_only stays tunneled through fb_video.
    const silent = setup({
      resolve: async () => ({
        ok: true,
        info: {
          id: "2316577405780063",
          formats: [{ format_id: "v", url: `${FB_CDN}silent.mp4`, ext: "mp4", width: 1080, height: 1920, vcodec: "avc1.640028", acodec: "none" }],
        },
      }),
    });
    const silentData = (await (await silent.app.fetch(post({ url: "https://www.facebook.com/100088728371740/videos/2316577405780063/" }))).json()) as {
      status: string;
      url: string;
    };
    expect(silentData.status).toBe("tunnel");
    await (await silent.app.fetch(new Request(silentData.url.replace("https://media.example.com/", "http://ytdlp:9100/")))).text();
    expect(silent.fetched).toEqual([
      { kind: "fb_video", url: `${FB_CDN}silent.mp4`, filename: "facebook-2316577405780063.mp4", ext: "mp4" },
    ]);
  });

  test("video DASH AV1 1080p con renderer → prepare: true, progreso NDJSON y MP4 con Content-Length", async () => {
    const efg720 = encodeURIComponent(
      Buffer.from(JSON.stringify({ vencode_tag: "xpv_progressive.FACEBOOK..C3.720.dash_h264-basic-gen2_720p" })).toString("base64"),
    );
    const { renders, transcoded, delivered, settleAll } = fakeRenders(0.5);
    const { app } = setup({
      renders,
      resolve: async () => ({
        ok: true,
        info: {
          id: "1460786532926224",
          duration: 6.6,
          thumbnails: [{ id: "thumbnail", url: FB_THUMB }],
          formats: [
            { format_id: "aud", url: `${FB_CDN}a.m4a`, ext: "m4a", vcodec: "none", acodec: "mp4a.40.5", tbr: 54 },
            { format_id: "hd", url: `${FB_CDN}hd.mp4?efg=${efg720}&bitrate=967829`, ext: "mp4" },
            { format_id: "v1080", url: `${FB_CDN}1080.mp4`, ext: "mp4", width: 1080, height: 1920, vcodec: "av01.0.08M.08", acodec: "none", tbr: 882 },
          ],
        },
      }),
    });
    const data = (await (await app.fetch(post({ url: FB_LINK }))).json()) as {
      status: string;
      url: string;
      filename: string;
      prepare?: boolean;
      thumb?: string;
    };
    expect(data.status).toBe("tunnel");
    expect(data.filename).toBe("facebook-1460786532926224.mp4");
    expect(data.prepare).toBe(true);
    expect(data.thumb).toBeTruthy();

    const localUrl = data.url.replace("https://media.example.com/", "http://ytdlp:9100/");
    const file = videoFile("H264MP4BYTES");
    const progressRes = await app.fetch(new Request(`${localUrl}&prepare=1`));
    setTimeout(() => settleAll({ ok: true, ...file }), 30);
    const received = await lines(progressRes);
    expect(received[0]).toEqual({ progress: 0.5 });
    expect(received.at(-1)).toEqual({ ready: true, size: file.size });
    expect(transcoded[0].source).toEqual({
      videoUrl: `${FB_CDN}1080.mp4`,
      audioUrl: `${FB_CDN}a.m4a`,
      vcodec: "av01.0.08M.08",
      width: 1080,
      height: 1920,
      copyAudio: true,
      evenDimensions: true,
      duration: 6.6,
    });

    const downloadRes = await app.fetch(new Request(localUrl));
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers.get("content-type")).toBe("video/mp4");
    expect(downloadRes.headers.get("content-length")).toBe(String(file.size));
    expect(await downloadRes.text()).toBe("H264MP4BYTES");
    expect(delivered).toEqual([new URL(localUrl).searchParams.get("id") ?? ""]);
  });

  test("video AV1 de más de MAX_TRANSCODE_SECONDS (o sin renderer) recurre al progresivo H.264 sin prepare", async () => {
    const efg720 = encodeURIComponent(
      Buffer.from(JSON.stringify({ vencode_tag: "xpv_progressive.FACEBOOK..C3.720.dash_h264-basic-gen2_720p" })).toString("base64"),
    );
    const formatsWithAv1: YtdlpFormat[] = [
      { format_id: "aud", url: `${FB_CDN}a.m4a`, ext: "m4a", vcodec: "none", acodec: "mp4a.40.5", tbr: 54 },
      { format_id: "hd", url: `${FB_CDN}hd.mp4?efg=${efg720}&bitrate=967829`, ext: "mp4" },
      { format_id: "v1080", url: `${FB_CDN}1080.mp4`, ext: "mp4", width: 1080, height: 1920, vcodec: "av01.0.08M.08", acodec: "none", tbr: 882 },
    ];
    const longVideo = setup({
      renders: fakeRenders().renders,
      resolve: async () => ({
        ok: true,
        info: { id: "99", duration: MAX_TRANSCODE_SECONDS + 1, formats: formatsWithAv1 },
      }),
    });
    const longData = (await (await longVideo.app.fetch(post({ url: FB_LINK }))).json()) as {
      status: string;
      url: string;
      prepare?: boolean;
    };
    expect(longData.status).toBe("redirect");
    expect(longData.prepare).toBeUndefined();
    expect(longData.url).toBe(`${FB_CDN}hd.mp4?efg=${efg720}&bitrate=967829&dl=1`);
    expect(longVideo.fetched).toEqual([]);
  });

  test("prewarm=1 en una transcodificación se aplaza si hay otra codificación activa, pero corre si está libre y en remux siempre corre", async () => {
    const busy = fakeRenders(0.5, undefined, { idle: false });
    const { app } = setup({
      renders: busy.renders,
      resolve: async () => ({
        ok: true,
        info: {
          id: "pw1",
          duration: 15,
          formats: [
            { format_id: "aud", url: `${FB_CDN}a.m4a`, ext: "m4a", vcodec: "none", acodec: "mp4a.40.5", tbr: 54 },
            { format_id: "v1080", url: `${FB_CDN}1080.mp4`, ext: "mp4", width: 1080, height: 1920, vcodec: "av01.0.08M.08", acodec: "none", tbr: 882 },
          ],
        },
      }),
    });
    const data = (await (await app.fetch(post({ url: FB_LINK }))).json()) as { url: string };
    const localUrl = data.url.replace("https://media.example.com/", "http://ytdlp:9100/");

    // Server busy -> prewarm defers without starting transcode.
    const deferredRes = await app.fetch(new Request(`${localUrl}&prepare=1&prewarm=1`));
    expect(deferredRes.status).toBe(200);
    expect(await lines(deferredRes)).toEqual([{ deferred: true }]);
    expect(busy.transcoded).toHaveLength(0);

    // Explicit prepare (without prewarm=1) ALWAYS starts immediately even when busy.
    const file = videoFile("EXPLICIT");
    const explicitRes = await app.fetch(new Request(`${localUrl}&prepare=1`));
    setTimeout(() => busy.settleAll({ ok: true, ...file }), 20);
    expect((await lines(explicitRes)).at(-1)).toEqual({ ready: true, size: file.size });
    expect(busy.transcoded).toHaveLength(1);
    expect(busy.watchedPrewarm).toEqual([false]);

    // Idle server -> prewarm starts and tags watcher as prewarm.
    busy.setIdle(true);
    const data2 = (await (await app.fetch(post({ url: FB_LINK }))).json()) as { url: string };
    const localUrl2 = data2.url.replace("https://media.example.com/", "http://ytdlp:9100/");
    const warmRes = await app.fetch(new Request(`${localUrl2}&prepare=1&prewarm=1`));
    setTimeout(() => busy.settleAll({ ok: true, ...videoFile("WARMED") }), 20);
    expect((await lines(warmRes)).at(-1)).toMatchObject({ ready: true });
    expect(busy.watchedPrewarm.at(-1)).toBe(true);

    // Light DASH mux prewarm runs even when another CPU encode is active.
    const muxBusy = fakeRenders(0.5, undefined, { idle: false });
    const muxApp = setup({
      renders: muxBusy.renders,
      resolve: async () => ({
        ok: true,
        info: {
          id: "pw2",
          duration: 15,
          formats: [
            { format_id: "aud", url: `${FB_CDN}a.m4a`, ext: "m4a", vcodec: "none", acodec: "mp4a.40.5", tbr: 54 },
            { format_id: "v1080", url: `${FB_CDN}1080.mp4`, ext: "mp4", width: 1080, height: 1920, vcodec: "avc1.640028", acodec: "none", tbr: 882 },
          ],
        },
      }),
    });
    const muxData = (await (await muxApp.app.fetch(post({ url: FB_LINK }))).json()) as { url: string };
    const muxWarm = await muxApp.app.fetch(
      new Request(`${muxData.url.replace("https://media.example.com/", "http://ytdlp:9100/")}&prepare=1&prewarm=1`),
    );
    setTimeout(() => muxBusy.settleAll({ ok: true, ...videoFile("MUXWARM") }), 20);
    expect((await lines(muxWarm)).at(-1)).toMatchObject({ ready: true });
    expect(muxBusy.muxed).toHaveLength(1);
  });

  test("video borrado o privado de Facebook (Cannot parse data) → fetch.empty sin reintentar", async () => {
    const { app, resolved } = setup({
      resolve: async () => ({ ok: false, stderr: "ERROR: [facebook] 999: Cannot parse data" }),
    });
    const data = await (await app.fetch(post({ url: "https://www.facebook.com/reel/999/" }))).json();
    expect(data).toEqual({ status: "error", error: { code: "error.api.fetch.empty" } });
    expect(resolved).toHaveLength(1);
  });
});

describe("TikTok 1080p HEVC/AV1 e Instagram Reels en POST /", () => {
  test("TikTok HEVC 1080p (hvc1) se entrega directo en 1080p original a cualquier duración sin degradar a 540p ni transcodificar", async () => {
    const { app, fetched } = setup({
      renders: fakeRenders().renders,
      resolve: async () => ({
        ok: true,
        info: {
          id: "7699103600579972373",
          duration: 115,
          formats: [
            { format_id: "h264_540p_422205-0", url: "https://v16-webapp-prime.tiktok.com/540.mp4", ext: "mp4", vcodec: "h264", acodec: "aac", width: 576, height: 1024 },
            { format_id: "bytevc1_1080p_887949-0", url: "https://v19-webapp-prime.tiktok.com/1080.mp4", ext: "mp4", vcodec: "h265", acodec: "aac", width: 1080, height: 1920, cookies: 'ttwid="abc"' },
          ],
        },
      }),
    });
    const data = (await (await app.fetch(post({ url: VIDEO }))).json()) as {
      status: string;
      url: string;
      filename: string;
      prepare?: boolean;
    };
    expect(data.status).toBe("tunnel");
    expect(data.filename).toBe("tiktok-7699103600579972373.mp4");
    expect(data.prepare).toBeUndefined();
    await (await app.fetch(new Request(data.url.replace("https://media.example.com/", "http://ytdlp:9100/")))).text();
    expect(fetched).toMatchObject([
      {
        kind: "video",
        formatId: "bytevc1_1080p_887949-0",
        urls: ["https://v19-webapp-prime.tiktok.com/1080.mp4"],
        cookie: "ttwid=abc",
      },
    ]);
  });

  test("TikTok DASH 1080p HEVC (acodec: none) + bitrateAudioInfo → prepare: true con startMux, espejos, Content-Length exacto y respaldo progresivo", async () => {
    const V16 = "https://v16-webapp-prime.tiktok.com/video/tos/alisg/1080/media-video-hvc1/";
    const V19 = "https://v19-webapp-prime.tiktok.com/video/tos/alisg/1080/media-video-hvc1/";
    const P16 = "https://v16-webapp-prime.tiktok.com/video/tos/alisg/540/";
    const P19 = "https://v19-webapp-prime.tiktok.com/video/tos/alisg/540/";
    const A16 = "https://v16-webapp-prime.tiktok.com/video/tos/alisg/a64/media-audio-und-mp4a/";
    const A19 = "https://v19-webapp-prime.tiktok.com/video/tos/alisg/a64/media-audio-und-mp4a/";
    const dashFormats: YtdlpFormat[] = [
      { format_id: "audio", url: "https://v77.tiktokcdn.com/music.mp3", ext: "mp3", vcodec: "none", acodec: "mp3" },
      { format_id: "h264_540p_492616-0", url: P16, ext: "mp4", vcodec: "h264", acodec: "aac", width: 576, height: 1024, tbr: 492 },
      { format_id: "h264_540p_492616-1", url: P19, ext: "mp4", vcodec: "h264", acodec: "aac", width: 576, height: 1024, tbr: 492 },
      {
        format_id: "bytevc1_1080p_1253035-0",
        url: V16,
        ext: "mp4",
        vcodec: "h265",
        acodec: "none",
        width: 1080,
        height: 1920,
        tbr: 1253,
        mostsaver_audio_file_id: "aud-64",
        http_headers: { Referer: VIDEO, "User-Agent": "UA" },
        cookies: 'ttwid=abc; tt_chain_token="tok=="',
      },
      {
        format_id: "bytevc1_1080p_1253035-1",
        url: V19,
        ext: "mp4",
        vcodec: "h265",
        acodec: "none",
        width: 1080,
        height: 1920,
        tbr: 1253,
        mostsaver_audio_file_id: "aud-64",
      },
    ];
    const dashAudios = [
      { urls: ["https://v16-webapp-prime.tiktok.com/a32/media-audio-und-mp4a/"], acodec: "aac", bitrate: 33091, quality: 4, fileId: "aud-32" },
      { urls: [A16, A19], acodec: "aac", bitrate: 64906, quality: 6, fileId: "aud-64" },
    ];
    const { renders, muxed, delivered, settleAll } = fakeRenders(0.5);
    const withDash = setup({
      renders,
      resolve: async () => ({
        ok: true,
        info: { id: "7691747452965211400", duration: 184, formats: dashFormats, dashAudios },
      }),
    });
    const res = (await (await withDash.app.fetch(post({ url: VIDEO }))).json()) as {
      status: string;
      url: string;
      filename: string;
      prepare?: boolean;
    };
    expect(res.status).toBe("tunnel");
    expect(res.filename).toBe("tiktok-7691747452965211400.mp4");
    expect(res.prepare).toBe(true);

    const localUrl = res.url.replace("https://media.example.com/", "http://ytdlp:9100/");
    const file = videoFile("TIKTOKDASHMUXED");
    const prep = await withDash.app.fetch(new Request(`${localUrl}&prepare=1`));
    setTimeout(() => settleAll({ ok: true, ...file }), 20);
    expect((await lines(prep)).at(-1)).toEqual({ ready: true, size: file.size });
    expect(muxed[0].source).toMatchObject({
      videoUrls: [V16, V19],
      audioUrls: [A16, A19],
      cdn: "tiktok",
      headers: { Referer: VIDEO, "User-Agent": "UA" },
      cookie: "ttwid=abc; tt_chain_token=tok==",
    });
    expect(muxed[0].source.fallback).toBeDefined();
    await new Response(muxed[0].source.fallback!().stdout).text();
    expect(withDash.fetched).toMatchObject([
      { kind: "video", source: VIDEO, formatId: "h264_540p_492616-0", urls: [P16, P19] },
    ]);

    const dlRes = await withDash.app.fetch(new Request(localUrl));
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get("content-length")).toBe(String(file.size));
    expect(await dlRes.text()).toBe("TIKTOKDASHMUXED");
    expect(delivered).toEqual([new URL(localUrl).searchParams.get("id") ?? ""]);

    // Even with allowRenders: false (SLIDESHOW_RENDERS=0), DASH mux still prepares with Content-Length,
    // while CPU-bound slideshows and transcodes stay off.
    const noCpu = setup({
      renders: fakeRenders(1, { ok: true, ...videoFile("MUXONLY") }).renders,
      allowRenders: false,
      resolve: async () => ({
        ok: true,
        info: { id: "7691747452965211400", duration: 184, formats: dashFormats, dashAudios },
      }),
    });
    const noCpuRes = (await (await noCpu.app.fetch(post({ url: VIDEO }))).json()) as { url: string; prepare?: boolean };
    expect(noCpuRes.prepare).toBe(true);
    const noCpuDl = await noCpu.app.fetch(new Request(noCpuRes.url.replace("https://media.example.com/", "http://ytdlp:9100/")));
    expect(noCpuDl.status).toBe(200);
    expect(noCpuDl.headers.get("content-length")).toBe("7");

    // Oversized TikTok DASH (> maxMuxBytes) falls back at resolve time to progressive relay (direct Content-Length).
    const hugeDash = setup({
      renders: fakeRenders().renders,
      maxMuxBytes: 1 << 20,
      resolve: async () => ({
        ok: true,
        info: { id: "7691747452965211400", duration: 184, formats: dashFormats, dashAudios },
      }),
    });
    const hugeRes = (await (await hugeDash.app.fetch(post({ url: VIDEO }))).json()) as { url: string; prepare?: boolean };
    expect(hugeRes.prepare).toBeUndefined();
    await (await hugeDash.app.fetch(new Request(hugeRes.url.replace("https://media.example.com/", "http://ytdlp:9100/")))).text();
    expect(hugeDash.fetched).toMatchObject([{ kind: "video", formatId: "h264_540p_492616-0", urls: [P16, P19] }]);

    // Without dashAudios, falls back to 540p progressive with audio instead of silent 1080p video.
    const noDash = setup({
      renders: fakeRenders().renders,
      resolve: async () => ({
        ok: true,
        info: { id: "7691747452965211400", duration: 184, formats: dashFormats },
      }),
    });
    const noDashRes = (await (await noDash.app.fetch(post({ url: VIDEO }))).json()) as { url: string };
    await (await noDash.app.fetch(new Request(noDashRes.url.replace("https://media.example.com/", "http://ytdlp:9100/")))).text();
    expect(noDash.fetched).toMatchObject([{ kind: "video", formatId: "h264_540p_492616-0", urls: [P16, P19] }]);
  });

  test("TikTok DASH AV1 1080p (acodec: none) + bitrateAudioInfo → tiktok_transcode con audioDownload y copyAudio", async () => {
    const V16 = "https://v16-webapp-prime.tiktok.com/video/tos/alisg/1080/media-video-av01/";
    const A16 = "https://v16-webapp-prime.tiktok.com/video/tos/alisg/a64/media-audio-und-mp4a/";
    const { renders, transcoded, settleAll } = fakeRenders(0.5);
    const { app, fetched } = setup({
      renders,
      resolve: async () => ({
        ok: true,
        info: {
          id: "7691747452965211401",
          duration: 30,
          formats: [
            { format_id: "h264_540p-0", url: "https://v16-webapp-prime.tiktok.com/540.mp4", ext: "mp4", vcodec: "h264", acodec: "aac", width: 576, height: 1024 },
            { format_id: "av01_1080p-0", url: V16, ext: "mp4", vcodec: "av01.0.08M.08", acodec: "none", width: 1080, height: 1920, cookies: 'ttwid="abc"' },
          ],
          dashAudios: [{ urls: [A16], acodec: "aac", bitrate: 64906 }],
        },
      }),
    });
    const data = (await (await app.fetch(post({ url: VIDEO }))).json()) as { url: string; prepare?: boolean };
    expect(data.prepare).toBe(true);
    const localUrl = data.url.replace("https://media.example.com/", "http://ytdlp:9100/");
    const prep = app.fetch(new Request(`${localUrl}&prepare=1`));
    setTimeout(() => settleAll({ ok: true, ...videoFile("AV1MUXED") }), 20);
    await lines(await prep);
    const src = transcoded[0].source;
    expect(src.kind).toBe("download");
    if (src.kind === "download") {
      expect(src.copyAudio).toBe(true);
      expect(src.audioDownload).toBeDefined();
      await new Response(src.audioDownload!().stdout).text();
      expect(fetched).toMatchObject([
        { kind: "tiktok_dash_audio", urls: [A16], cookie: "ttwid=abc", ext: "m4a" },
      ]);
    }
  });

  test("TikTok con códec incompatible (AV1 1080p) usa prepare: true y transcodifica desde el relevo de video", async () => {
    const { renders, transcoded, delivered, settleAll } = fakeRenders(0.5);
    const { app, fetched } = setup({
      renders,
      resolve: async () => ({
        ok: true,
        info: {
          id: "7702947070604332319",
          duration: 15,
          formats: [
            { format_id: "h264_720p", url: "https://v16-webapp-prime.tiktok.com/720.mp4", ext: "mp4", vcodec: "h264", acodec: "aac", width: 720, height: 1280 },
            { format_id: "av1_1080p-0", url: "https://v19-webapp-prime.tiktok.com/1080.mp4", ext: "mp4", vcodec: "av01.0.08M.08", acodec: "aac", width: 1080, height: 1920, cookies: 'ttwid="abc"' },
          ],
        },
      }),
    });
    const data = (await (await app.fetch(post({ url: VIDEO }))).json()) as {
      status: string;
      url: string;
      filename: string;
      prepare?: boolean;
    };
    expect(data.status).toBe("tunnel");
    expect(data.filename).toBe("tiktok-7702947070604332319.mp4");
    expect(data.prepare).toBe(true);

    const localUrl = data.url.replace("https://media.example.com/", "http://ytdlp:9100/");
    const file = videoFile("TIKTOKH264");
    const progressRes = await app.fetch(new Request(`${localUrl}&prepare=1`));
    setTimeout(() => settleAll({ ok: true, ...file }), 20);
    expect((await lines(progressRes)).at(-1)).toEqual({ ready: true, size: file.size });
    const src = transcoded[0].source;
    expect(src.kind).toBe("download");
    if (src.kind === "download") {
      expect(src.copyAudio).toBe(true);
      expect(src.evenDimensions).toBe(true);
      expect(src.duration).toBe(15);
      await new Response(src.download().stdout).text();
      expect(fetched).toMatchObject([
        {
          kind: "video",
          formatId: "av1_1080p-0",
          urls: ["https://v19-webapp-prime.tiktok.com/1080.mp4"],
          cookie: "ttwid=abc",
        },
      ]);
    }
    const dlRes = await app.fetch(new Request(localUrl));
    expect(dlRes.status).toBe(200);
    expect(await dlRes.text()).toBe("TIKTOKH264");
    expect(delivered).toEqual([new URL(localUrl).searchParams.get("id") ?? ""]);
  });

  test("TikTok AV1 de más de MAX_TRANSCODE_SECONDS cae al formato directo de mayor resolución sin prepare", async () => {
    const { app, fetched } = setup({
      renders: fakeRenders().renders,
      resolve: async () => ({
        ok: true,
        info: {
          id: "7702947070604332319",
          duration: MAX_TRANSCODE_SECONDS + 1,
          formats: [
            { format_id: "h264_720p", url: "https://v16-webapp-prime.tiktok.com/720.mp4", ext: "mp4", vcodec: "h264", acodec: "aac", width: 720, height: 1280 },
            { format_id: "av1_1080p-0", url: "https://v19-webapp-prime.tiktok.com/1080.mp4", ext: "mp4", vcodec: "av01.0.08M.08", acodec: "aac", width: 1080, height: 1920 },
          ],
        },
      }),
    });
    const data = (await (await app.fetch(post({ url: VIDEO }))).json()) as { url: string; prepare?: boolean };
    expect(data.prepare).toBeUndefined();
    await (await app.fetch(new Request(data.url.replace("https://media.example.com/", "http://ytdlp:9100/")))).text();
    expect(fetched).toMatchObject([{ kind: "video", formatId: "h264_720p" }]);
  });

  test("Instagram Reel 1080p VP9 → prepare: true + thumb + headers; Reel 720p H.264 → directo sin prepare", async () => {
    const IG_LINK = "https://www.instagram.com/instagram/reel/Dfpi5ubhRsN/";
    const IG_CDN = "https://scontent-iad3-1.cdninstagram.com/o1/v/t2/f2/";
    const IG_THUMB = "https://scontent-iad3-1.cdninstagram.com/v/t51.2885-15/cover.jpg";
    const efg720 = encodeURIComponent(
      Buffer.from(JSON.stringify({ vencode_tag: "xpv_progressive.INSTAGRAM.CLIPS.C3.720.dash_baseline_1_v1" })).toString("base64"),
    );

    const { renders, transcoded, settleAll } = fakeRenders(0.5);
    const ig1080 = setup({
      renders,
      resolve: async () => ({
        ok: true,
        info: {
          id: "Dfpi5ubhRsN",
          headers: { Referer: "https://www.instagram.com/" },
          thumbnails: [{ id: "0", url: IG_THUMB }],
          formats: [
            { format_id: "aud", url: `${IG_CDN}a.m4a`, ext: "m4a", vcodec: "none", acodec: "mp4a.40.5", tbr: 68 },
            { format_id: "1", url: `${IG_CDN}720.mp4?efg=${efg720}`, ext: "mp4", width: 720, height: 1280 },
            { format_id: "vp9", url: `${IG_CDN}1080.mp4`, ext: "mp4", width: 1080, height: 1920, vcodec: "vp09.00.41.08", acodec: "none", tbr: 3200 },
          ],
        },
      }),
    });
    const res1080 = (await (await ig1080.app.fetch(post({ url: IG_LINK }))).json()) as {
      status: string;
      url: string;
      filename: string;
      prepare?: boolean;
      thumb?: string;
    };
    expect(res1080).toMatchObject({ status: "tunnel", filename: "instagram-Dfpi5ubhRsN.mp4", prepare: true });
    expect(res1080.thumb).toBeTruthy();
    const local1080 = res1080.url.replace("https://media.example.com/", "http://ytdlp:9100/");
    const pRes = await ig1080.app.fetch(new Request(`${local1080}&prepare=1`));
    setTimeout(() => settleAll({ ok: true, ...videoFile("IG1080") }), 20);
    await lines(pRes);
    expect(transcoded[0].source).toEqual({
      videoUrl: `${IG_CDN}1080.mp4`,
      audioUrl: `${IG_CDN}a.m4a`,
      cdn: "instagram",
      headers: { Referer: "https://www.instagram.com/" },
      vcodec: "vp09.00.41.08",
      width: 1080,
      height: 1920,
      copyAudio: true,
      evenDimensions: true,
    });
    await (await ig1080.app.fetch(new Request(res1080.thumb!.replace("https://media.example.com/", "http://ytdlp:9100/")))).text();
    expect(ig1080.fetched).toEqual([
      {
        kind: "photo",
        cdn: "instagram",
        headers: { Referer: "https://www.instagram.com/" },
        url: IG_THUMB,
        filename: "instagram-Dfpi5ubhRsN-thumb.jpg",
        ext: "jpg",
      },
    ]);

    // 720p H.264 Reel: delivered directly from Meta CDN with dl=1, without prepare or VPS egress.
    const ig720 = setup({
      renders: fakeRenders().renders,
      resolve: async () => ({
        ok: true,
        info: {
          id: "Dfp2916y8mk",
          headers: { Referer: "https://www.instagram.com/" },
          formats: [{ format_id: "1", url: `${IG_CDN}720.mp4?efg=${efg720}`, ext: "mp4", width: 720, height: 1280 }],
        },
      }),
    });
    const res720 = (await (await ig720.app.fetch(post({ url: "https://www.instagram.com/instagram/reel/Dfp2916y8mk/" }))).json()) as {
      status: string;
      url: string;
      filename: string;
      prepare?: boolean;
    };
    expect(res720.status).toBe("redirect");
    expect(res720.filename).toBe("instagram-Dfp2916y8mk.mp4");
    expect(res720.prepare).toBeUndefined();
    expect(res720.url).toBe(`${IG_CDN}720.mp4?efg=${efg720}&dl=1`);
    expect(ig720.fetched).toEqual([]);

    // Long Instagram Reel (duration_s > MAX_TRANSCODE_SECONDS in efg) skips transcode immediately -> direct 720p H.264 redirect.
    const efgLong = encodeURIComponent(
      Buffer.from(JSON.stringify({ vencode_tag: "ig-xpvds.clips.igwww-C3.dash_r2evevp9", duration_s: MAX_TRANSCODE_SECONDS + 10 })).toString("base64"),
    );
    const igLong = setup({
      renders: fakeRenders().renders,
      resolve: async () => ({
        ok: true,
        info: {
          id: "Dfpi5ubhRsN",
          headers: { Referer: "https://www.instagram.com/" },
          formats: [
            { format_id: "aud", url: `${IG_CDN}a.m4a`, ext: "m4a", vcodec: "none", acodec: "mp4a.40.5", tbr: 68 },
            { format_id: "1", url: `${IG_CDN}720.mp4?efg=${efg720}`, ext: "mp4", width: 720, height: 1280 },
            { format_id: "vp9", url: `${IG_CDN}1080.mp4?efg=${efgLong}`, ext: "mp4", width: 1080, height: 1920, vcodec: "vp09.00.40.08", acodec: "none", tbr: 1700 },
          ],
        },
      }),
    });
    const resLong = (await (await igLong.app.fetch(post({ url: IG_LINK }))).json()) as {
      status: string;
      url: string;
      prepare?: boolean;
    };
    expect(resLong.status).toBe("redirect");
    expect(resLong.prepare).toBeUndefined();
    expect(resLong.url).toBe(`${IG_CDN}720.mp4?efg=${efg720}&dl=1`);
    expect(igLong.fetched).toEqual([]);
  });

  test("los videos de TikTok, Facebook e Instagram devuelven un túnel de audio MP3 (y los silenciosos, no)", async () => {
    const tt = setup();
    const ttRes = (await (await tt.app.fetch(post({ url: VIDEO }))).json()) as {
      audio?: string;
      audioFilename?: string;
    };
    expect(ttRes.audioFilename).toBe("tiktok-7704834703446117662-audio.mp3");
    expect(ttRes.audio).toStartWith("https://media.example.com/ytdlp/tunnel?id=");
    const ttAudioResp = await tt.app.fetch(new Request(ttRes.audio!));
    expect(ttAudioResp.status).toBe(200);
    expect(ttAudioResp.headers.get("content-type")).toBe("audio/mpeg");
    expect(ttAudioResp.headers.get("content-disposition")).toBe('attachment; filename="tiktok-7704834703446117662-audio.mp3"');
    expect(tt.fetched.at(-1)).toMatchObject({ kind: "video_audio", cdn: "tiktok", filename: "tiktok-7704834703446117662-audio.mp3" });

    const fbUrl = "https://www.facebook.com/watch/?v=42";
    const fbCdn = "https://video.xx.fbcdn.net/v/";
    const fb = setup({
      resolve: async () => ({
        ok: true,
        info: {
          id: "fb42",
          formats: [
            { format_id: "dash-v", url: `${fbCdn}v.mp4`, ext: "mp4", vcodec: "avc1.640028", acodec: "none", width: 1080, height: 1920, tbr: 2000 },
            { format_id: "dash-a", url: `${fbCdn}a.m4a`, ext: "m4a", vcodec: "none", acodec: "mp4a.40.2", abr: 128 },
          ],
        },
      }),
    });
    const fbRes = (await (await fb.app.fetch(post({ url: fbUrl }))).json()) as {
      audio?: string;
      audioFilename?: string;
    };
    expect(fbRes.audioFilename).toBe("facebook-fb42-audio.mp3");
    const fbAudioResp = await fb.app.fetch(new Request(fbRes.audio!));
    expect(fbAudioResp.status).toBe(200);
    expect(fbAudioResp.headers.get("content-type")).toBe("audio/mpeg");
    expect(fb.fetched.at(-1)).toMatchObject({
      kind: "video_audio",
      cdn: "facebook",
      urls: [`${fbCdn}a.m4a`],
      filename: "facebook-fb42-audio.mp3",
    });

    // Silent Facebook video (video_only with no audio track) omits audio.
    const fbSilent = setup({
      resolve: async () => ({
        ok: true,
        info: {
          id: "fbSilent",
          formats: [
            { format_id: "dash-v", url: `${fbCdn}v.mp4`, ext: "mp4", vcodec: "avc1.640028", acodec: "none", width: 1080, height: 1920 },
          ],
        },
      }),
    });
    const silentRes = (await (await fbSilent.app.fetch(post({ url: fbUrl }))).json()) as {
      audio?: string;
      audioFilename?: string;
    };
    expect(silentRes.audio).toBeUndefined();
    expect(silentRes.audioFilename).toBeUndefined();
  });
});

describe("otras rutas", () => {
  test("/health responde y lo demás es 404", async () => {
    const { app } = setup();
    expect(await (await app.fetch(new Request("http://ytdlp:9100/health"))).text()).toBe("ok");
    expect((await app.fetch(new Request("http://ytdlp:9100/nope"))).status).toBe(404);
    expect((await app.fetch(new Request("http://ytdlp:9100/", { method: "GET" }))).status).toBe(404);
  });
});
