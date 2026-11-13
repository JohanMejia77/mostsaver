import { timingSafeEqual } from "node:crypto";
import { errorCodeFor } from "./errors";
import { pickFormat } from "./formats";
import { isTikTokUrl } from "./hosts";
import type { createSlots } from "./slots";
import type { createTunnelStore } from "./tunnels";
import type { Download, YtdlpResult } from "./ytdlp";

/**
 * The whole resolve answers within this budget, below the web's 20 s timeout
 * (src/lib/engines/cobalt.ts), so a "busy" answer reaches visitors as busy.
 */
export const DEFAULT_RESOLVE_TIMEOUT_MS = 18_000;
/** How long a resolve waits for a free yt-dlp slot before answering 429. */
export const DEFAULT_SLOT_WAIT_MS = 8_000;
/** How long a download may take to send its first byte before answering 502. */
export const DEFAULT_FIRST_BYTE_MS = 30_000;
/** Downloads of one tunnel at the same time: a retry or a second tab, never the whole pool. */
export const MAX_DOWNLOADS_PER_TUNNEL = 2;

const MAX_BODY_BYTES = 8 * 1024;
const CONTENT_TYPES: Record<string, string> = { mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime" };
const NO_STORE = { "Cache-Control": "no-store" };

export interface AppDeps {
  apiKey: string;
  /** The media domain as the public sees it, with a trailing slash. */
  publicUrl: string;
  /** Runs yt-dlp within `timeoutMs`, killing it when the time is up. */
  resolve: (url: string, timeoutMs: number) => Promise<YtdlpResult>;
  store: ReturnType<typeof createTunnelStore>;
  /** yt-dlp processes resolving links. */
  slots: ReturnType<typeof createSlots>;
  /** yt-dlp processes streaming files to visitors. */
  downloads: ReturnType<typeof createSlots>;
  download: (source: string, formatId: string) => Download;
  resolveTimeoutMs?: number;
  slotWaitMs?: number;
  firstByteMs?: number;
  /** How long a download waits for a free yt-dlp slot before answering 503. */
  downloadWaitMs?: number;
}

function error(status: number, code: string): Response {
  return Response.json({ status: "error", error: { code } }, { status, headers: NO_STORE });
}

function plain(status: number, text: string, extra: Record<string, string> = {}): Response {
  return new Response(text, { status, headers: { ...NO_STORE, ...extra } });
}

function sameKey(given: string | null, expected: string): boolean {
  const a = Buffer.from(given ?? "");
  const b = Buffer.from(`Api-Key ${expected}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

const TIMED_OUT = Symbol("timed out");

/**
 * The service, with the same API as Cobalt: `POST /` resolves a TikTok link
 * into a tunnel, and `GET /ytdlp/tunnel?id=` (the public path, so development
 * and production share URLs) streams the file. Links and file URLs are never
 * logged.
 */
export function createApp(deps: AppDeps) {
  const resolveTimeoutMs = deps.resolveTimeoutMs ?? DEFAULT_RESOLVE_TIMEOUT_MS;
  const slotWaitMs = Math.min(deps.slotWaitMs ?? DEFAULT_SLOT_WAIT_MS, resolveTimeoutMs);
  const firstByteMs = deps.firstByteMs ?? DEFAULT_FIRST_BYTE_MS;
  const downloadWaitMs = deps.downloadWaitMs ?? 10_000;
  const activeDownloads = new Map<string, number>();

  async function resolve(request: Request): Promise<Response> {
    if (!sameKey(request.headers.get("authorization"), deps.apiKey)) {
      return error(401, "error.api.auth.key.invalid");
    }
    const text = await request.text();
    let input: unknown;
    try {
      input = text.length > MAX_BODY_BYTES ? null : (JSON.parse(text) as { url?: unknown })?.url;
    } catch {
      input = null;
    }
    if (typeof input !== "string" || !isTikTokUrl(input)) {
      return error(400, "error.api.link.unsupported");
    }

    const started = Date.now();
    const release = await deps.slots.acquire(slotWaitMs);
    if (!release) return error(429, "error.api.rate_exceeded");
    try {
      const remaining = resolveTimeoutMs - (Date.now() - started);
      if (remaining <= 0) return error(400, "error.api.fetch.fail");
      // yt-dlp gets only the time left and is killed when it runs out, so the
      // slot is never released while a process still runs.
      const result = await deps.resolve(input, remaining);
      if (!result.ok) return error(400, errorCodeFor(result.stderr));

      const format = pickFormat(result.info.formats);
      if (!format) return error(400, "error.api.fetch.empty");

      const ext = (format.ext ?? "mp4").replace(/[^a-z0-9]/gi, "") || "mp4";
      const filename = `tiktok-${result.info.id.replace(/[^\w-]/g, "")}.${ext}`;
      const id = deps.store.put({ source: input, formatId: format.format_id, filename, ext });
      return Response.json(
        { status: "tunnel", url: `${deps.publicUrl}ytdlp/tunnel?id=${id}`, filename },
        { headers: NO_STORE },
      );
    } finally {
      release();
    }
  }

  async function tunnel(request: Request, id: string | null): Promise<Response> {
    const entry = id ? deps.store.get(id) : undefined;
    if (!id || !entry) return plain(404, "Not found");

    const active = activeDownloads.get(id) ?? 0;
    if (active >= MAX_DOWNLOADS_PER_TUNNEL) return plain(429, "Too many downloads", { "Retry-After": "10" });
    activeDownloads.set(id, active + 1);
    const leave = () => {
      const left = (activeDownloads.get(id) ?? 1) - 1;
      if (left > 0) activeDownloads.set(id, left);
      else activeDownloads.delete(id);
    };

    const release = await deps.downloads.acquire(downloadWaitMs);
    if (!release) {
      leave();
      return plain(503, "Busy", { "Retry-After": "30" });
    }

    const download = deps.download(entry.source, entry.formatId);
    const reader = download.stdout.getReader();
    let over = false;
    const finish = () => {
      if (over) return;
      over = true;
      request.signal.removeEventListener("abort", finish);
      download.kill();
      release();
      leave();
      reader.cancel().catch(() => {});
    };
    // A visitor who leaves stops yt-dlp at once, not after its time cap.
    if (request.signal.aborted) {
      finish();
      return plain(499, "Client closed request");
    }
    request.signal.addEventListener("abort", finish, { once: true });

    // Nothing is sent before the first bytes, and they must come in time: a
    // stalled or failed download is a 502, never an empty file or a held slot.
    let timer: ReturnType<typeof setTimeout> | undefined;
    let first: Awaited<ReturnType<typeof reader.read>> | typeof TIMED_OUT;
    try {
      first = await Promise.race([
        reader.read(),
        new Promise<typeof TIMED_OUT>((done) => {
          timer = setTimeout(() => done(TIMED_OUT), firstByteMs);
        }),
      ]);
    } catch {
      first = TIMED_OUT;
    } finally {
      clearTimeout(timer);
    }
    if (first === TIMED_OUT || first.done || !first.value?.byteLength) {
      finish();
      return plain(502, "Bad gateway");
    }
    const firstChunk = first.value;

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(firstChunk);
      },
      async pull(controller) {
        try {
          const next = await reader.read();
          if (!next.done) {
            controller.enqueue(next.value);
            return;
          }
          // The end of the bytes is not the end of the file: a yt-dlp that
          // failed midway must break the download, not finish it as complete.
          const code = await download.exited;
          finish();
          if (code === 0) controller.close();
          else controller.error(new Error(`yt-dlp exited with ${code}`));
        } catch (failure) {
          finish();
          controller.error(failure);
        }
      },
      cancel() {
        finish();
      },
    });
    return new Response(body, {
      status: 200,
      headers: {
        ...NO_STORE,
        "Content-Type": CONTENT_TYPES[entry.ext] ?? "application/octet-stream",
        "Content-Disposition": `attachment; filename="${entry.filename}"`,
      },
    });
  }

  return {
    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);
      if (request.method === "POST" && url.pathname === "/") return resolve(request);
      if (request.method === "GET" && url.pathname === "/ytdlp/tunnel") {
        return tunnel(request, url.searchParams.get("id"));
      }
      if (request.method === "GET" && url.pathname === "/health") return new Response("ok");
      return new Response("Not found", { status: 404 });
    },
  };
}
