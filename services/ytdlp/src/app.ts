import { timingSafeEqual } from "node:crypto";
import { errorCodeFor, failureClass } from "./errors";
import { pickFormat } from "./formats";
import { isShortLink, isTikTokUrl } from "./hosts";
import { type PhotoRead, type PhotoTarget, photoPostOf } from "./posts";
import type { createSlots } from "./slots";
import type { TunnelEntry, createTunnelStore } from "./tunnels";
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
/** The most a short link's redirect may take; past it, yt-dlp follows the link as before. */
export const SHORT_LINK_WAIT_MS = 5_000;

/** The largest resolve body read; the web sends well under 1 KB. */
export const MAX_BODY_BYTES = 8 * 1024;
const CONTENT_TYPES: Record<string, string> = {
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  mp3: "audio/mpeg",
};
const NO_STORE = { "Cache-Control": "no-store" };

export interface AppDeps {
  apiKey: string;
  /** The media domain as the public sees it, with a trailing slash. */
  publicUrl: string;
  /** Runs yt-dlp within `timeoutMs`, killing it when the time is up. */
  resolve: (url: string, timeoutMs: number) => Promise<YtdlpResult>;
  /** Reads a photo post's page within `timeoutMs` (yt-dlp does not take photo posts). */
  readPhotos: (target: PhotoTarget, timeoutMs: number) => Promise<PhotoRead>;
  /** Where a short link leads, or null; never throws. */
  followShortLink: (link: string, timeoutMs: number) => Promise<string | null>;
  store: ReturnType<typeof createTunnelStore>;
  /** Links being resolved, by yt-dlp or by reading a photo post. */
  slots: ReturnType<typeof createSlots>;
  /** Processes streaming files to visitors: yt-dlp for videos, ffmpeg for sounds. */
  downloads: ReturnType<typeof createSlots>;
  /** Photos relayed from TikTok's file servers. */
  relays: ReturnType<typeof createSlots>;
  /** Starts sending a tunnel's file. */
  download: (entry: TunnelEntry) => Download;
  resolveTimeoutMs?: number;
  slotWaitMs?: number;
  firstByteMs?: number;
  /** How long a download waits for a free slot before answering 503. */
  downloadWaitMs?: number;
  /** One line per failure, by class, never the link (console.error by default). */
  log?: (line: string) => void;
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

/**
 * The body as text, or null when it is longer than `max` bytes. A declared
 * length over the cap is refused unread; otherwise reading stops at the cap.
 */
async function readCapped(request: Request, max: number): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** The promise's value, or null when it takes longer than `ms`. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((done) => {
        timer = setTimeout(() => done(null), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const stderrOf = (download: Download) => download.stderr ?? Promise.resolve("");

/**
 * The service, with the same API as Cobalt: `POST /` resolves a TikTok link
 * into a tunnel (a video) or a picker (a photo post's photos and sound), and
 * `GET /ytdlp/tunnel?id=` (the public path, so development and production
 * share URLs) streams a file. Links and file URLs are never logged.
 */
export function createApp(deps: AppDeps) {
  const resolveTimeoutMs = deps.resolveTimeoutMs ?? DEFAULT_RESOLVE_TIMEOUT_MS;
  const slotWaitMs = Math.min(deps.slotWaitMs ?? DEFAULT_SLOT_WAIT_MS, resolveTimeoutMs);
  const firstByteMs = deps.firstByteMs ?? DEFAULT_FIRST_BYTE_MS;
  const downloadWaitMs = deps.downloadWaitMs ?? 10_000;
  const log = deps.log ?? ((line: string) => console.error(line));
  const activeDownloads = new Map<string, number>();

  const tunnelUrl = (entry: TunnelEntry) => `${deps.publicUrl}ytdlp/tunnel?id=${deps.store.put(entry)}`;

  /** A photo post's photos and sound, each behind its own tunnel, the way Cobalt answers a picker. */
  async function resolvePhotos(target: PhotoTarget, timeoutMs: number): Promise<Response> {
    if (timeoutMs <= 0) return error(400, "error.api.fetch.fail");
    let read: PhotoRead;
    try {
      read = await deps.readPhotos(target, timeoutMs);
    } catch {
      read = { ok: false, code: "error.api.fetch.fail", reason: "read failed" };
    }
    if (!read.ok) {
      log(`ytdlp: photos failed: ${read.reason}`);
      return error(400, read.code);
    }
    const base = `tiktok-${read.post.id.replace(/[^\w-]/g, "")}`;
    const picker = read.post.photos.map((photo, index) => {
      const ext = photo.ext.replace(/[^a-z0-9]/gi, "") || "jpg";
      return { type: "photo", url: tunnelUrl({ kind: "photo", url: photo.url, filename: `${base}-${index + 1}.${ext}`, ext }) };
    });
    const answer: Record<string, unknown> = { status: "picker", picker };
    if (read.post.audio) {
      const audioFilename = `${base}-audio.mp3`;
      answer.audio = tunnelUrl({ kind: "audio", url: read.post.audio, filename: audioFilename, ext: "mp3" });
      answer.audioFilename = audioFilename;
    }
    return Response.json(answer, { headers: NO_STORE });
  }

  async function resolve(request: Request): Promise<Response> {
    if (!sameKey(request.headers.get("authorization"), deps.apiKey)) {
      return error(401, "error.api.auth.key.invalid");
    }
    const text = await readCapped(request, MAX_BODY_BYTES);
    let input: unknown;
    try {
      input = text === null ? null : (JSON.parse(text) as { url?: unknown })?.url;
    } catch {
      input = null;
    }
    if (typeof input !== "string" || !isTikTokUrl(input)) {
      return error(400, "error.api.link.unsupported");
    }
    // yt-dlp gets the link as it was checked, never the pasted text, which
    // another URL parser could read differently (spaces, tabs, backslashes).
    const link = new URL(input).href;

    const started = Date.now();
    const release = await deps.slots.acquire(slotWaitMs);
    if (!release) return error(429, "error.api.rate_exceeded");
    try {
      const left = () => resolveTimeoutMs - (Date.now() - started);

      // A short link only says whether it leads to photos once it is followed.
      // Videos keep going to yt-dlp as the link that was pasted.
      let photos = photoPostOf(link);
      if (!photos && isShortLink(link)) {
        const wait = Math.min(SHORT_LINK_WAIT_MS, left());
        const target = wait > 0 ? await deps.followShortLink(link, wait) : null;
        photos = target ? photoPostOf(target) : null;
      }
      if (photos) return await resolvePhotos(photos, left());

      const remaining = left();
      if (remaining <= 0) return error(400, "error.api.fetch.fail");
      // yt-dlp gets only the time left and is killed when it runs out, so the
      // slot is never released while a process still runs.
      const result = await deps.resolve(link, remaining);
      if (!result.ok) {
        log(`ytdlp: resolve failed: ${failureClass(result.stderr)}`);
        return error(400, errorCodeFor(result.stderr));
      }

      const format = pickFormat(result.info.formats);
      if (!format) {
        log("ytdlp: resolve found no usable format");
        return error(400, "error.api.fetch.empty");
      }

      const ext = (format.ext ?? "mp4").replace(/[^a-z0-9]/gi, "") || "mp4";
      const filename = `tiktok-${result.info.id.replace(/[^\w-]/g, "")}.${ext}`;
      const url = tunnelUrl({ kind: "video", source: link, formatId: format.format_id, filename, ext });
      return Response.json({ status: "tunnel", url, filename }, { headers: NO_STORE });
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

    // Photos are light relays; videos and sounds run a process (yt-dlp, ffmpeg).
    const pool = entry.kind === "photo" ? deps.relays : deps.downloads;
    const release = await pool.acquire(downloadWaitMs);
    if (!release) {
      leave();
      return plain(503, "Busy", { "Retry-After": "30" });
    }

    const download = deps.download(entry);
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
    // A visitor who leaves stops the download at once, not after its time cap.
    if (request.signal.aborted) {
      finish();
      return plain(499, "Client closed request");
    }
    request.signal.addEventListener("abort", finish, { once: true });

    // Nothing is sent before the first bytes, and they must come in time: a
    // stalled or failed download is a 502, never an empty file or a held slot.
    let first: Awaited<ReturnType<typeof reader.read>> | null;
    try {
      first = await within(reader.read(), firstByteMs);
    } catch {
      first = { done: true, value: undefined };
    }
    if (first === null) {
      finish();
      log("ytdlp: download stalled before its first byte");
      return plain(502, "Bad gateway");
    }
    // The visitor left while the download started: not a failure, and nobody to answer.
    if (over) return plain(499, "Client closed request");
    if (first.done || !first.value?.byteLength) {
      // The download closed its output without a byte: it failed, and says why as it exits.
      const code = await within(download.exited, 1000);
      finish();
      log(`ytdlp: download failed: exit ${code ?? "?"}, ${failureClass(await stderrOf(download))}`);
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
          // The end of the bytes is not the end of the file: a download that
          // failed midway must break, not finish as complete.
          const code = await download.exited;
          const left = over; // the visitor had already gone: not a failure
          finish();
          if (code === 0) {
            controller.close();
            return;
          }
          if (!left) log(`ytdlp: download failed: exit ${code}, ${failureClass(await stderrOf(download))}`);
          controller.error(new Error(`download exited with ${code}`));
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
        // The site's preview reads the file from its own origin, as it does Cobalt's.
        "Access-Control-Allow-Origin": "*",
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
