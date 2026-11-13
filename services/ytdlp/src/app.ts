import { timingSafeEqual } from "node:crypto";
import { errorCodeFor } from "./errors";
import { pickFormat } from "./formats";
import { isTikTokUrl } from "./hosts";
import type { createSlots } from "./slots";
import type { createTunnelStore } from "./tunnels";
import type { Download, YtdlpResult } from "./ytdlp";

const MAX_BODY_BYTES = 8 * 1024;
const CONTENT_TYPES: Record<string, string> = { mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime" };
const NO_STORE = { "Cache-Control": "no-store" };

export interface AppDeps {
  apiKey: string;
  /** The media domain as the public sees it, with a trailing slash. */
  publicUrl: string;
  resolve: (url: string) => Promise<YtdlpResult>;
  store: ReturnType<typeof createTunnelStore>;
  /** yt-dlp processes resolving links. */
  slots: ReturnType<typeof createSlots>;
  /** yt-dlp processes streaming files to visitors. */
  downloads: ReturnType<typeof createSlots>;
  download: (source: string, formatId: string) => Download;
  resolveTimeoutMs?: number;
  /** How long a download waits for a free yt-dlp slot before answering 503. */
  downloadWaitMs?: number;
}

function error(status: number, code: string): Response {
  return Response.json({ status: "error", error: { code } }, { status, headers: NO_STORE });
}

function sameKey(given: string | null, expected: string): boolean {
  const a = Buffer.from(given ?? "");
  const b = Buffer.from(`Api-Key ${expected}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

const TIMED_OUT = Symbol("timed out");

/**
 * The service, with the same API as Cobalt: `POST /` resolves a TikTok link
 * into a tunnel, `GET /ytdlp/tunnel?id=` (the public path, so dev and production share URLs) streams the file. Links and file URLs are
 * never logged.
 */
export function createApp(deps: AppDeps) {
  const resolveTimeoutMs = deps.resolveTimeoutMs ?? 20_000;
  const downloadWaitMs = deps.downloadWaitMs ?? 10_000;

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
    const release = await deps.slots.acquire(resolveTimeoutMs);
    if (!release) return error(429, "error.api.rate_exceeded");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const remaining = Math.max(0, resolveTimeoutMs - (Date.now() - started));
      const timeout = new Promise<typeof TIMED_OUT>((resolveTimeout) => {
        timer = setTimeout(() => resolveTimeout(TIMED_OUT), remaining);
      });
      const result = await Promise.race([deps.resolve(input), timeout]);
      if (result === TIMED_OUT) return error(400, "error.api.fetch.fail");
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
      clearTimeout(timer);
      release();
    }
  }

  async function tunnel(id: string | null): Promise<Response> {
    const entry = id ? deps.store.get(id) : undefined;
    if (!entry) return new Response("Not found", { status: 404, headers: NO_STORE });
    const release = await deps.downloads.acquire(downloadWaitMs);
    if (!release) return new Response("Busy", { status: 503, headers: { ...NO_STORE, "Retry-After": "30" } });

    const download = deps.download(entry.source, entry.formatId);
    const reader = download.stdout.getReader();
    const finish = () => {
      download.kill();
      release();
    };
    // Nothing before the first bytes: an error page is a 502, never an empty file.
    let first: Awaited<ReturnType<typeof reader.read>>;
    try {
      first = await reader.read();
    } catch {
      finish();
      return new Response("Bad gateway", { status: 502, headers: NO_STORE });
    }
    if (first.done || !first.value?.byteLength) {
      finish();
      return new Response("Bad gateway", { status: 502, headers: NO_STORE });
    }

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(first.value);
      },
      async pull(controller) {
        try {
          const next = await reader.read();
          if (next.done) {
            controller.close();
            release();
          } else {
            controller.enqueue(next.value);
          }
        } catch (error) {
          finish();
          controller.error(error);
        }
      },
      cancel() {
        finish();
        return reader.cancel().catch(() => {});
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
      if (request.method === "GET" && url.pathname === "/ytdlp/tunnel") return tunnel(url.searchParams.get("id"));
      if (request.method === "GET" && url.pathname === "/health") return new Response("ok");
      return new Response("Not found", { status: 404 });
    },
  };
}
