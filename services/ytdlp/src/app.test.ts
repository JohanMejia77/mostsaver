import { describe, expect, test } from "bun:test";
import { COBALT_TIMEOUT_MS } from "../../../src/lib/engines/cobalt";
import { DEFAULT_RESOLVE_TIMEOUT_MS, DEFAULT_SLOT_WAIT_MS, SHORT_LINK_WAIT_MS, createApp } from "./app";
import type { YtdlpFormat } from "./formats";
import type { PhotoRead, PhotoTarget } from "./posts";
import { createSlots } from "./slots";
import { type TunnelEntry, createTunnelStore } from "./tunnels";
import type { YtdlpResult } from "./ytdlp";

const KEY = "11111111-2222-4333-8444-555555555555";
const VIDEO = "https://www.tiktok.com/@tiktok/video/7704834703446117662";
const PHOTOS = "https://www.tiktok.com/@tiktok/photo/7704774145829063967";
const SHORT = "https://vm.tiktok.com/ZMabc123/";
const CDN = "https://p16-common-sign.tiktokcdn.com/photomode/";
const POST: PhotoRead = {
  ok: true,
  post: {
    id: "7704774145829063967",
    photos: [
      { url: `${CDN}a~tplv-photomode-image.jpeg?x-signature=1`, ext: "jpg" },
      { url: `${CDN}b~tplv-photomode-image.jpeg?x-signature=2`, ext: "jpg" },
    ],
    audio: "https://v77.tiktokcdn.com/sound/?mime_type=audio_mp4",
  },
};

const formats: YtdlpFormat[] = [
  { format_id: "download", url: "https://cdn/wm", vcodec: "h264", format_note: "watermarked" },
  { format_id: "h264_540p", url: "https://cdn/clean.mp4", ext: "mp4", vcodec: "h264", height: 1024 },
];

type FakeDownload = {
  stdout: ReadableStream<Uint8Array>;
  kill(): void;
  exited: Promise<number>;
  stderr?: Promise<string>;
};
const bytes = (text: string, code = 0, stderr = ""): FakeDownload => ({
  stdout: new Response(text).body as ReadableStream<Uint8Array>,
  kill() {},
  exited: Promise.resolve(code),
  stderr: Promise.resolve(stderr),
});
// What yt-dlp prints when TikTok refuses: the link and the video id are in it.
const REFUSED = `ERROR: [TikTok] 7704834703446117662: Unable to download webpage: HTTP Error 403: Forbidden (${VIDEO})`;

function setup(
  options: {
    resolve?: (url: string, timeoutMs: number) => Promise<YtdlpResult>;
    readPhotos?: (target: PhotoTarget, timeoutMs: number) => Promise<PhotoRead>;
    followShortLink?: (link: string, timeoutMs: number) => Promise<string | null>;
    download?: (entry: TunnelEntry) => FakeDownload;
    downloads?: ReturnType<typeof createSlots>;
    relays?: ReturnType<typeof createSlots>;
    now?: () => number;
    slots?: ReturnType<typeof createSlots>;
    resolveTimeoutMs?: number;
    slotWaitMs?: number;
    firstByteMs?: number;
  } = {},
) {
  const resolved: string[] = [];
  const timeouts: number[] = [];
  const read: { target: PhotoTarget; timeoutMs: number }[] = [];
  const followed: { link: string; timeoutMs: number }[] = [];
  const fetched: TunnelEntry[] = [];
  const logs: string[] = [];
  const app = createApp({
    apiKey: KEY,
    publicUrl: "https://media.example.com/",
    resolve: async (url, timeoutMs) => {
      resolved.push(url);
      timeouts.push(timeoutMs);
      return options.resolve
        ? options.resolve(url, timeoutMs)
        : { ok: true, info: { id: "7704834703446117662", formats } };
    },
    readPhotos: async (target, timeoutMs) => {
      read.push({ target, timeoutMs });
      return options.readPhotos ? options.readPhotos(target, timeoutMs) : POST;
    },
    followShortLink: async (link, timeoutMs) => {
      followed.push({ link, timeoutMs });
      return options.followShortLink ? options.followShortLink(link, timeoutMs) : null;
    },
    store: createTunnelStore({ ttlMs: 600_000, now: options.now }),
    slots: options.slots ?? createSlots(4),
    downloads: options.downloads ?? createSlots(8),
    relays: options.relays ?? createSlots(32),
    download: (entry) => {
      fetched.push(entry);
      return options.download ? options.download(entry) : bytes("VIDEOBYTES");
    },
    resolveTimeoutMs: options.resolveTimeoutMs,
    slotWaitMs: options.slotWaitMs,
    firstByteMs: options.firstByteMs,
    downloadWaitMs: 50,
    log: (line) => logs.push(line),
  });
  return { app, resolved, read, followed, fetched, timeouts, logs };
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
    expect(logs).toEqual(["ytdlp: resolve failed: error.api.fetch.fail (HTTP 403)"]);
    expect(logs.join(" ")).not.toContain("tiktok");
    expect(logs.join(" ")).not.toContain("7704834703446117662");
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
    const { app, fetched, logs } = setup();
    const id = await tunnelId(app);
    const response = await app.fetch(new Request(`http://ytdlp:9100/ytdlp/tunnel?id=${id}`));
    expect(response.status).toBe(200);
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
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch });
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
  test("picker con un túnel por foto y el sonido en MP3, sin ejecutar yt-dlp", async () => {
    const { app, resolved, read } = setup();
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
    expect(read).toHaveLength(1);
    expect(read[0].target).toEqual({ user: "tiktok", id: "7704774145829063967" });
    expect(read[0].timeoutMs).toBeLessThanOrEqual(DEFAULT_RESOLVE_TIMEOUT_MS);
    expect(resolved).toHaveLength(0);
  });

  test("sin sonido, el picker llega sin audio", async () => {
    const { app } = setup({
      readPhotos: async () => ({ ok: true, post: { id: "1", photos: [{ url: `${CDN}a.jpeg`, ext: "jpg" }] } }),
    });
    const data = (await (await app.fetch(post({ url: PHOTOS }))).json()) as Picker;
    expect(data.picker).toHaveLength(1);
    expect(data.audio).toBeUndefined();
    expect(data.audioFilename).toBeUndefined();
  });

  test("un enlace corto que lleva a fotos se sigue y se leen las fotos", async () => {
    const { app, followed, read, resolved } = setup({ followShortLink: async () => `${PHOTOS}?_r=1&_t=abc` });
    const data = (await (await app.fetch(post({ url: SHORT }))).json()) as Picker;
    expect(data.status).toBe("picker");
    expect(followed).toHaveLength(1);
    expect(followed[0].link).toBe(SHORT);
    expect(followed[0].timeoutMs).toBeLessThanOrEqual(SHORT_LINK_WAIT_MS);
    expect(read[0].target).toEqual({ user: "tiktok", id: "7704774145829063967" });
    expect(resolved).toHaveLength(0);
  });

  test("un enlace corto que lleva a un video sigue yendo a yt-dlp tal como se pegó", async () => {
    const { app, read, resolved } = setup({ followShortLink: async () => VIDEO });
    const data = (await (await app.fetch(post({ url: SHORT }))).json()) as { status: string };
    expect(data.status).toBe("tunnel");
    expect(resolved).toEqual([SHORT]);
    expect(read).toHaveLength(0);
  });

  test("un enlace corto que no responde también va a yt-dlp", async () => {
    const { app, resolved } = setup({ followShortLink: async () => null });
    expect(((await (await app.fetch(post({ url: SHORT }))).json()) as { status: string }).status).toBe("tunnel");
    expect(resolved).toEqual([SHORT]);
  });

  test("un enlace normal de video no se sigue", async () => {
    const { app, followed } = setup();
    await app.fetch(post({ url: VIDEO }));
    expect(followed).toHaveLength(0);
  });

  test("un fallo al leer las fotos → su código, y el registro dice por qué sin el enlace", async () => {
    const { app, logs } = setup({
      readPhotos: async () => ({ ok: false, code: "error.api.fetch.rate", reason: "challenge" }),
    });
    expect(await (await app.fetch(post({ url: PHOTOS }))).json()).toEqual({
      status: "error",
      error: { code: "error.api.fetch.rate" },
    });
    expect(logs).toEqual(["ytdlp: photos failed: challenge"]);
  });

  test("si la lectura lanza un error → fetch.fail", async () => {
    const { app } = setup({
      readPhotos: async () => {
        throw new Error("boom");
      },
    });
    expect(await (await app.fetch(post({ url: PHOTOS }))).json()).toEqual({
      status: "error",
      error: { code: "error.api.fetch.fail" },
    });
  });

  test("las fotos esperan su turno en los mismos huecos que yt-dlp", async () => {
    const slots = createSlots(1);
    await slots.acquire(10);
    const { app, read } = setup({ slots, slotWaitMs: 30 });
    const response = await app.fetch(post({ url: PHOTOS }));
    expect(response.status).toBe(429);
    expect(read).toHaveLength(0);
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

describe("otras rutas", () => {
  test("/health responde y lo demás es 404", async () => {
    const { app } = setup();
    expect(await (await app.fetch(new Request("http://ytdlp:9100/health"))).text()).toBe("ok");
    expect((await app.fetch(new Request("http://ytdlp:9100/nope"))).status).toBe(404);
    expect((await app.fetch(new Request("http://ytdlp:9100/", { method: "GET" }))).status).toBe(404);
  });
});
