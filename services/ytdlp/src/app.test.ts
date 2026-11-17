import { describe, expect, test } from "bun:test";
import { COBALT_TIMEOUT_MS } from "../../../src/lib/engines/cobalt";
import { DEFAULT_RESOLVE_TIMEOUT_MS, DEFAULT_SLOT_WAIT_MS, createApp } from "./app";
import type { YtdlpFormat } from "./formats";
import { createSlots } from "./slots";
import { createTunnelStore } from "./tunnels";
import type { YtdlpResult } from "./ytdlp";

const KEY = "11111111-2222-4333-8444-555555555555";
const VIDEO = "https://www.tiktok.com/@tiktok/video/7704834703446117662";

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
    download?: (source: string, formatId: string) => FakeDownload;
    downloads?: ReturnType<typeof createSlots>;
    now?: () => number;
    slots?: ReturnType<typeof createSlots>;
    resolveTimeoutMs?: number;
    slotWaitMs?: number;
    firstByteMs?: number;
  } = {},
) {
  const resolved: string[] = [];
  const timeouts: number[] = [];
  const fetched: { source: string; formatId: string }[] = [];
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
    store: createTunnelStore({ ttlMs: 600_000, now: options.now }),
    slots: options.slots ?? createSlots(4),
    downloads: options.downloads ?? createSlots(8),
    download: (source, formatId) => {
      fetched.push({ source, formatId });
      return options.download ? options.download(source, formatId) : bytes("VIDEOBYTES");
    },
    resolveTimeoutMs: options.resolveTimeoutMs,
    slotWaitMs: options.slotWaitMs,
    firstByteMs: options.firstByteMs,
    downloadWaitMs: 50,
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
  });

  test("yt-dlp recibe el enlace normalizado que se validó, no el texto pegado", async () => {
    const { app, resolved, fetched } = setup();
    const pasted = " https://WWW.TikTok.com/@tiktok/video/7704834703446117662\\@evil.example\t";
    const normalized = "https://www.tiktok.com/@tiktok/video/7704834703446117662/@evil.example";
    const { url } = (await (await app.fetch(post({ url: pasted }))).json()) as { url: string };
    expect(resolved).toEqual([normalized]);
    await (await app.fetch(new Request(url))).text();
    expect(fetched.map((download) => download.source)).toEqual([normalized]);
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
    expect(fetched).toEqual([{ source: VIDEO, formatId: "h264_540p" }]);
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

describe("otras rutas", () => {
  test("/health responde y lo demás es 404", async () => {
    const { app } = setup();
    expect(await (await app.fetch(new Request("http://ytdlp:9100/health"))).text()).toBe("ok");
    expect((await app.fetch(new Request("http://ytdlp:9100/nope"))).status).toBe(404);
    expect((await app.fetch(new Request("http://ytdlp:9100/", { method: "GET" }))).status).toBe(404);
  });
});
