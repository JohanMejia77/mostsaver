import { rmSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { FACEBOOK_MEDIA_UA } from "./facebook";
import {
  type SupportedNetwork,
  isFacebookCdnUrl,
  isInstagramCdnUrl,
  isTikTokCdnUrl,
  isTikTokCookieHost,
  isTikTokVideoUrl,
} from "./hosts";
import type { ByteBudget } from "./mux";
import type { Download } from "./ytdlp";

/**
 * ffmpeg turns a post's sound into MP3: input only from its stdin (no
 * network or file protocols), the first audio stream, LAME VBR `-q:a 4`
 * (audibly transparent for TikTok's 64–128 kb/s AAC while 35–60% smaller and
 * faster than 192k CBR), written to stdout.
 */
export const FFMPEG_ARGS = [
  "-hide_banner",
  "-nostats",
  "-loglevel",
  "error",
  "-threads",
  "1",
  "-protocol_whitelist",
  "pipe",
  "-i",
  "pipe:0",
  "-map",
  "0:a:0",
  "-c:a",
  "libmp3lame",
  "-q:a",
  "4",
  "-f",
  "mp3",
  "pipe:1",
] as const;

/** Same LAME VBR `-q:a 4` conversion written to a tmpfs file so exact `Content-Length` is known upfront. */
export function mp3FileArgs(outputPath: string): string[] {
  return [
    "-hide_banner",
    "-nostats",
    "-loglevel",
    "error",
    "-threads",
    "1",
    "-protocol_whitelist",
    "pipe",
    "-i",
    "pipe:0",
    "-map",
    "0:a:0",
    "-c:a",
    "libmp3lame",
    "-q:a",
    "4",
    "-f",
    "mp3",
    "-y",
    outputPath,
  ];
}

export interface RelayOptions {
  /** A photo is relayed as it is; a sound always leaves as MP3. */
  kind: "photo" | "audio";
  /** Which network's CDN hosts are allowed for this relay (TikTok by default). */
  cdn?: SupportedNetwork;
  /** Optional sanitized HTTP headers (e.g. Instagram's Referer/User-Agent). */
  headers?: Record<string, string>;
  /** The largest file relayed, in bytes; a larger one breaks the download. */
  maxBytes: number;
  /** How long the whole relay may take. */
  maxMs: number;
  /** ffmpeg's path, for sounds that are not MP3 already. */
  ffmpeg?: string;
  /** Optional `nice` binary to run MP3 encoding below interactive HTTP traffic. */
  nice?: string;
  /** Tmpfs directory for buffering converted MP3s up to `maxBufferedBytes` so exact `Content-Length` is sent. */
  tmpDir?: string;
  /** Largest source audio size (bytes) eligible for buffered MP3 conversion. */
  maxBufferedBytes?: number;
  /** Shared byte cap across concurrent tmpfs buffers. */
  budget?: ByteBudget;
  fetch?: typeof fetch;
}

/** "ID3" or an MPEG audio Layer III frame header (AAC's ADTS headers have layer bits 00). */
export function isMp3(head: Uint8Array): boolean {
  if (head.length >= 3 && head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) return true;
  return head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0 && ((head[1] >> 1) & 0x03) === 0x01;
}

export function isImage(type: string, head: Uint8Array): boolean {
  if (/^image\//i.test(type)) return true;
  return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff; // JPEG without a type
}

/**
 * Opens a file on TikTok's, Facebook's or Instagram's file servers, following
 * at most two redirects and only while they stay there. A string is the
 * failure, for the logs.
 */
export async function openCdnFile(
  url: string,
  signal: AbortSignal,
  doFetch: typeof fetch,
  cdn: SupportedNetwork = "tiktok",
  extraHeaders?: Record<string, string>,
): Promise<Response | string> {
  const isAllowed =
    cdn === "facebook"
      ? isFacebookCdnUrl
      : cdn === "instagram"
        ? isInstagramCdnUrl
        : isTikTokCdnUrl;
  const headers: Record<string, string> = {};
  if (extraHeaders) {
    for (const [key, value] of Object.entries(extraHeaders)) {
      if (typeof value !== "string" || SKIPPED_VIDEO_HEADERS.has(key.toLowerCase())) continue;
      if (/[\r\n]/.test(key) || /[\r\n]/.test(value)) continue;
      headers[key] = value;
    }
  }
  // Always request uncompressed bytes so upstream CDNs preserve exact Content-Length.
  headers["Accept-Encoding"] = "identity";
  if (cdn === "facebook" && !Object.keys(headers).some((k) => k.toLowerCase() === "user-agent")) {
    headers["User-Agent"] = FACEBOOK_MEDIA_UA;
  }
  let next = url;
  for (let hop = 0; hop < 3; hop += 1) {
    if (!isAllowed(next)) return "relay: off cdn";
    const response = await doFetch(next, { redirect: "manual", signal, headers });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      response.body?.cancel().catch(() => {});
      next = new URL(location, next).href;
      continue;
    }
    if (!response.ok || !response.body) {
      response.body?.cancel().catch(() => {});
      return `relay: HTTP ${response.status}`;
    }
    return response;
  }
  return "relay: too many redirects";
}

/** Reads until at least `size` bytes have come (or the file ends) and returns them all. */
async function readHead(reader: ReadableStreamDefaultReader<Uint8Array>, size: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (length < size) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.byteLength;
  }
  return chunks.length === 1 ? chunks[0] : new Uint8Array(Buffer.concat(chunks));
}

/** The declared Content-Length when the response is not content-encoded, or undefined. */
function declaredLengthOf(response: Response): number | undefined {
  const encoding = response.headers.get("content-encoding")?.trim().toLowerCase();
  if (encoding && encoding !== "identity") return undefined;
  const raw = response.headers.get("content-length")?.trim();
  if (!raw || !/^[1-9]\d*$/.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : undefined;
}

/** The head already read, then the rest of the file; past `max` bytes (or short of `expected`) it fails and errors. */
function capped(
  head: Uint8Array,
  reader: ReadableStreamDefaultReader<Uint8Array>,
  max: number,
  failed: (reason: string) => void,
  expected?: number,
): ReadableStream<Uint8Array> {
  let size = head.byteLength;
  let sentHead = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!sentHead) {
        sentHead = true;
        if (size > max) {
          failed("relay: too large");
          controller.error(new Error("too large"));
          return;
        }
        controller.enqueue(head);
        return;
      }
      try {
        const next = await reader.read();
        if (next.done) {
          if (expected !== undefined && size !== expected) {
            failed("relay: truncated");
            controller.error(new Error("truncated"));
            return;
          }
          controller.close();
          return;
        }
        size += next.value.byteLength;
        if (size > max || (expected !== undefined && size > expected)) {
          failed("relay: too large");
          controller.error(new Error("too large"));
          return;
        }
        controller.enqueue(next.value);
      } catch (error) {
        failed("relay: source failed");
        controller.error(error);
      }
    },
    cancel() {
      reader.cancel().catch(() => {});
    },
  });
}

/**
 * A photo or a sound from TikTok's file servers, relayed as it arrives, with
 * the same shape as a yt-dlp download: `exited` is 0 only when the whole file
 * went through, and `stderr` says why it did not ("relay: HTTP 403"…), never
 * with the file's URL. Nothing is fetched until the first read.
 */
export function relayFile(url: string, options: RelayOptions): Download {
  const doFetch = options.fetch ?? fetch;
  const controller = new AbortController();
  let reason = "";
  let converter: ReturnType<typeof Bun.spawn> | undefined;
  let output: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let outPath: string | undefined;
  let releaseBudget: (() => void) | null = null;
  let settled = false;
  let settle!: (code: number) => void;
  const exited = new Promise<number>((resolve) => {
    settle = resolve;
  });
  let sizeSettled = false;
  let resolveSize!: (bytes: number | undefined) => void;
  const settleSize = (bytes: number | undefined) => {
    if (sizeSettled) return;
    sizeSettled = true;
    resolveSize(bytes);
  };
  const size = new Promise<number | undefined>((resolve) => {
    resolveSize = resolve;
  });

  const cleanupTemp = () => {
    if (outPath) {
      const path = outPath;
      outPath = undefined;
      try {
        rmSync(path, { force: true });
      } catch {
        // tmpfs file already gone
      }
    }
    if (releaseBudget) {
      const release = releaseBudget;
      releaseBudget = null;
      release();
    }
  };

  const fail = (why: string) => {
    if (settled) return;
    settled = true;
    reason = why;
    clearTimeout(timer);
    controller.abort();
    output?.cancel().catch(() => {});
    converter?.kill("SIGKILL");
    cleanupTemp();
    settleSize(undefined);
    settle(1);
  };
  const succeed = () => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    cleanupTemp();
    settleSize(undefined);
    settle(0);
  };
  const timer = setTimeout(() => fail("relay: timed out"), options.maxMs);

  async function start(): Promise<ReadableStream<Uint8Array> | null> {
    const response = await openCdnFile(url, controller.signal, doFetch, options.cdn, options.headers);
    if (typeof response === "string") {
      fail(response);
      return null;
    }
    const declared = declaredLengthOf(response);
    if (declared !== undefined && declared > options.maxBytes) {
      response.body?.cancel().catch(() => {});
      fail("relay: too large");
      return null;
    }
    const type = response.headers.get("content-type") ?? "";
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const head = await readHead(reader, 4);
    if (head.byteLength === 0) {
      fail("relay: empty file");
      return null;
    }
    const wrong = options.kind === "photo" ? !isImage(type, head) : /^text\//i.test(type);
    if (wrong) {
      reader.cancel().catch(() => {});
      fail(options.kind === "photo" ? "relay: not an image" : "relay: not audio");
      return null;
    }
    const passthrough = options.kind === "photo" || isMp3(head);
    const expected = passthrough && declared !== undefined && head.byteLength <= declared ? declared : undefined;
    const maxBuffered = options.maxBufferedBytes ?? 0;
    const reserveFromBudget = async (bytes: number): Promise<(() => void) | null> => {
      if (!options.budget) return () => {};
      return options.budget.acquire
        ? await options.budget.acquire(bytes, Math.min(15_000, options.maxMs), controller.signal)
        : options.budget.tryReserve(bytes);
    };
    if (passthrough) {
      if (expected !== undefined) {
        settleSize(expected);
        return capped(head, reader, options.maxBytes, fail, expected);
      }
      // Rare fallback: upstream CDN omitted Content-Length (or sent Content-Encoding)
      // on a photo or MP3. Buffer to tmpDir when configured so exact Content-Length is sent.
      if (options.tmpDir && maxBuffered > 0) {
        const cap = Math.min(options.maxBytes, maxBuffered);
        const reserve = Math.min(cap, options.kind === "photo" ? 8 << 20 : 16 << 20);
        releaseBudget = await reserveFromBudget(reserve);
        if (settled) {
          reader.cancel().catch(() => {});
          cleanupTemp();
          return null;
        }
        if (releaseBudget) {
          const path = join(options.tmpDir, `${options.kind}-${crypto.randomUUID()}.bin`);
          outPath = path;
          const writer = Bun.file(path).writer();
          let buffered = head.byteLength;
          let errorReason: string | undefined;
          try {
            if (buffered > cap) {
              errorReason = "relay: too large";
            } else {
              writer.write(head);
              for (;;) {
                const next = await reader.read();
                if (next.done) break;
                buffered += next.value.byteLength;
                if (buffered > cap) {
                  errorReason = "relay: too large";
                  break;
                }
                writer.write(next.value);
              }
            }
          } catch {
            errorReason = "relay: source failed";
          } finally {
            await writer.end();
          }
          if (errorReason) {
            reader.cancel().catch(() => {});
            fail(errorReason);
            return null;
          }
          if (settled || buffered <= 0) {
            if (!settled) fail("relay: empty file");
            return null;
          }
          settleSize(buffered);
          return Bun.file(path).stream() as ReadableStream<Uint8Array>;
        }
      }
      settleSize(undefined);
      return capped(head, reader, options.maxBytes, fail, expected);
    }
    if (!options.ffmpeg) {
      fail("relay: no converter");
      return null;
    }
    // LAME VBR -q:a 4 can be larger than low-bitrate AAC input; reserve 2× input + 256 KB headroom.
    // When upstream omits Content-Length, still buffer up to `maxBuffered` so Content-Length is exact.
    const reserveBytes =
      declared !== undefined
        ? declared <= maxBuffered
          ? Math.ceil(declared * 2) + 256 * 1024
          : undefined
        : maxBuffered > 0
          ? Math.min(maxBuffered, 16 << 20)
          : undefined;
    if (options.tmpDir && reserveBytes !== undefined && maxBuffered > 0) {
      releaseBudget = await reserveFromBudget(reserveBytes);
      if (settled) {
        reader.cancel().catch(() => {});
        cleanupTemp();
        return null;
      }
    }
    const inputCap = releaseBudget && declared === undefined ? Math.min(options.maxBytes, maxBuffered) : options.maxBytes;
    const source = capped(
      head,
      reader,
      inputCap,
      fail,
      declared !== undefined && head.byteLength <= declared ? declared : undefined,
    );
    if (releaseBudget && options.tmpDir) {
      const path = join(options.tmpDir, `audio-${crypto.randomUUID()}.mp3`);
      outPath = path;
      const cmd = options.nice
        ? [options.nice, "-n", "10", options.ffmpeg, ...mp3FileArgs(path)]
        : [options.ffmpeg, ...mp3FileArgs(path)];
      converter = Bun.spawn(cmd, {
        stdin: source,
        stdout: "ignore",
        stderr: "ignore",
      });
      const code = await converter.exited;
      converter = undefined;
      if (settled) {
        try {
          rmSync(path, { force: true });
        } catch {
          // already removed
        }
        cleanupTemp();
        return null;
      }
      if (code !== 0) {
        fail("relay: converter failed");
        return null;
      }
      let fileSize: number;
      try {
        fileSize = (await stat(path)).size;
      } catch {
        fail("relay: converter failed");
        return null;
      }
      if (settled || fileSize <= 0) {
        if (!settled) fail("relay: empty file");
        return null;
      }
      settleSize(fileSize);
      return Bun.file(path).stream() as ReadableStream<Uint8Array>;
    }
    // Converting to MP3 on the fly: final size is not known ahead of time.
    settleSize(undefined);
    const streamCmd = options.nice
      ? [options.nice, "-n", "10", options.ffmpeg, ...FFMPEG_ARGS]
      : [options.ffmpeg, ...FFMPEG_ARGS];
    converter = Bun.spawn(streamCmd, { stdin: source, stdout: "pipe", stderr: "ignore" });
    return converter.stdout as ReadableStream<Uint8Array>;
  }

  const stdout = new ReadableStream<Uint8Array>({
    async pull(out) {
      try {
        if (!output) {
          const stream = await start();
          if (!stream) {
            out.close();
            return;
          }
          output = stream.getReader();
        }
        const next = await output.read();
        if (!next.done) {
          out.enqueue(next.value);
          return;
        }
        // ffmpeg's output ends both when it finishes and when it fails: its exit code tells them apart.
        if (converter && (await converter.exited) !== 0) fail("relay: converter failed");
        succeed();
        out.close();
      } catch {
        // A failure already recorded (too large, timed out…) keeps its reason.
        fail("relay: failed");
        out.close();
      }
    },
    cancel() {
      fail("relay: stopped");
    },
    // No read-ahead: the file is fetched on the first read, not when the tunnel is opened.
  }, { highWaterMark: 0 });

  return {
    stdout,
    kill: () => fail("relay: stopped"),
    exited,
    size,
    stderr: exited.then(() => reason),
  };
}

export interface VideoRelayOptions {
  /** Candidate CDN mirror URLs for the same video. */
  urls: readonly string[];
  /** Which network's CDN hosts are allowed (TikTok by default). */
  cdn?: SupportedNetwork;
  /** HTTP headers extracted by yt-dlp (User-Agent, Referer, Accept…). */
  headers?: Record<string, string>;
  /** Unquoted Cookie request header; sent only to `.tiktok.com` hosts. */
  cookie?: string;
  /** Maximum video size in bytes; larger files fail. */
  maxBytes: number;
  /** Maximum total transfer duration in milliseconds. */
  maxMs: number;
  /** Maximum wait in milliseconds for a mirror to deliver its first video bytes. */
  connectMs?: number;
  fetch?: typeof fetch;
}

const SKIPPED_VIDEO_HEADERS = new Set([
  "cookie",
  "host",
  "range",
  "accept-encoding",
  "connection",
  "content-length",
  "transfer-encoding",
]);

function buildVideoHeaders(
  raw: Record<string, string> | undefined,
  cookie: string | undefined,
  url: string,
  cdn: SupportedNetwork,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (raw) {
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value !== "string" || SKIPPED_VIDEO_HEADERS.has(key.toLowerCase())) continue;
      if (/[\r\n]/.test(key) || /[\r\n]/.test(value)) continue;
      out[key] = value;
    }
  }
  out["Accept-Encoding"] = "identity";
  if (cdn === "facebook" && !Object.keys(out).some((k) => k.toLowerCase() === "user-agent")) {
    out["User-Agent"] = FACEBOOK_MEDIA_UA;
  }
  if (cdn === "tiktok" && cookie && isTikTokCookieHost(url)) {
    out.Cookie = cookie;
  }
  return out;
}

function looksLikeHtml(head: Uint8Array): boolean {
  const prefix = new TextDecoder().decode(head.subarray(0, 32)).trimStart().toLowerCase();
  return prefix.startsWith("<!doctype") || prefix.startsWith("<html");
}

export type OpenedMirror = {
  head: Uint8Array;
  reader: ReadableStreamDefaultReader<Uint8Array>;
  declared: number | undefined;
  abort: AbortController;
};

export interface MirrorRaceOptions {
  urls: readonly string[];
  cdn?: SupportedNetwork;
  headers?: Record<string, string>;
  cookie?: string;
  maxBytes: number;
  connectMs?: number;
  signal: AbortSignal;
  fetch?: typeof fetch;
}

async function openVideoMirror(
  url: string,
  options: Pick<MirrorRaceOptions, "cdn" | "headers" | "cookie" | "maxBytes">,
  abort: AbortController,
  doFetch: typeof fetch,
): Promise<{ ok: true; mirror: OpenedMirror } | { ok: false; reason: string }> {
  const cdn = options.cdn ?? "tiktok";
  const isAllowed =
    cdn === "facebook"
      ? isFacebookCdnUrl
      : cdn === "instagram"
        ? isInstagramCdnUrl
        : isTikTokVideoUrl;
  let next = url;
  for (let hop = 0; hop < 3; hop += 1) {
    if (!isAllowed(next)) return { ok: false, reason: "relay: off cdn" };
    let response: Response;
    try {
      response = await doFetch(next, {
        headers: buildVideoHeaders(options.headers, options.cookie, next, cdn),
        redirect: "manual",
        signal: abort.signal,
      });
    } catch {
      return { ok: false, reason: abort.signal.aborted ? "relay: timed out" : "relay: source failed" };
    }
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      response.body?.cancel().catch(() => {});
      try {
        next = new URL(location, next).href;
      } catch {
        return { ok: false, reason: "relay: off cdn" };
      }
      continue;
    }
    if (!response.ok || !response.body) {
      response.body?.cancel().catch(() => {});
      return { ok: false, reason: `relay: HTTP ${response.status}` };
    }
    const declared = declaredLengthOf(response);
    if (declared !== undefined && declared > options.maxBytes) {
      response.body.cancel().catch(() => {});
      return { ok: false, reason: "relay: too large" };
    }
    const type = response.headers.get("content-type") ?? "";
    if (/^text\//i.test(type)) {
      response.body.cancel().catch(() => {});
      return { ok: false, reason: "relay: not video" };
    }
    const reader = response.body.getReader();
    let first: Awaited<ReturnType<typeof reader.read>>;
    try {
      first = await reader.read();
    } catch {
      reader.cancel().catch(() => {});
      return { ok: false, reason: abort.signal.aborted ? "relay: timed out" : "relay: source failed" };
    }
    if (first.done || !first.value?.byteLength) {
      reader.cancel().catch(() => {});
      return { ok: false, reason: "relay: empty file" };
    }
    const head = first.value;
    if (head.byteLength > options.maxBytes || (declared !== undefined && head.byteLength > declared)) {
      reader.cancel().catch(() => {});
      return { ok: false, reason: "relay: too large" };
    }
    if (looksLikeHtml(head)) {
      reader.cancel().catch(() => {});
      return { ok: false, reason: "relay: not video" };
    }
    return { ok: true, mirror: { head, reader, declared, abort } };
  }
  return { ok: false, reason: "relay: too many redirects" };
}

/**
 * Races one or more CDN mirror URLs for a media stream (such as TikTok's v16
 * Akamai and v19 Fastly mirrors, or a single Meta CDN track) and returns the
 * first to deliver valid bytes, aborting all losing mirrors immediately.
 */
export async function raceVideoMirrors(
  options: MirrorRaceOptions,
): Promise<{ ok: true; mirror: OpenedMirror } | { ok: false; reason: string }> {
  const doFetch = options.fetch ?? fetch;
  const cdn = options.cdn ?? "tiktok";
  const isAllowed =
    cdn === "facebook"
      ? isFacebookCdnUrl
      : cdn === "instagram"
        ? isInstagramCdnUrl
        : isTikTokVideoUrl;
  const candidates = [...new Set(options.urls)].filter((url) => isAllowed(url));
  if (candidates.length === 0) return { ok: false, reason: "relay: off cdn" };
  const children = candidates.map(() => new AbortController());
  const abortAll = () => {
    for (const child of children) child.abort();
  };
  if (options.signal.aborted) {
    abortAll();
    return { ok: false, reason: "relay: timed out" };
  }
  options.signal.addEventListener("abort", abortAll, { once: true });
  let timedOut = false;
  const connectTimer =
    options.connectMs !== undefined && options.connectMs > 0
      ? setTimeout(() => {
          timedOut = true;
          abortAll();
        }, options.connectMs)
      : undefined;

  return new Promise((resolve) => {
    let won = false;
    let failed = 0;
    let bestReason = "relay: source failed";

    candidates.forEach((url, index) => {
      const child = children[index];
      openVideoMirror(url, options, child, doFetch).then((outcome) => {
        if (outcome.ok) {
          if (won) {
            outcome.mirror.reader.cancel().catch(() => {});
            child.abort();
            return;
          }
          if (options.signal.aborted) {
            won = true;
            clearTimeout(connectTimer);
            options.signal.removeEventListener("abort", abortAll);
            outcome.mirror.reader.cancel().catch(() => {});
            abortAll();
            resolve({ ok: false, reason: "relay: timed out" });
            return;
          }
          won = true;
          clearTimeout(connectTimer);
          children.forEach((other, otherIndex) => {
            if (otherIndex !== index) other.abort();
          });
          resolve({ ok: true, mirror: outcome.mirror });
          return;
        }
        if (won) return;
        if (!bestReason.startsWith("relay: HTTP ") || outcome.reason.startsWith("relay: HTTP ")) {
          bestReason = outcome.reason;
        }
        failed += 1;
        if (failed === candidates.length) {
          clearTimeout(connectTimer);
          options.signal.removeEventListener("abort", abortAll);
          resolve({ ok: false, reason: timedOut || options.signal.aborted ? "relay: timed out" : bestReason });
        }
      });
    });
  });
}

/**
 * Relays a TikTok video directly from TikTok's CDN mirrors using the URLs,
 * headers and unquoted cookies yt-dlp already extracted — skipping a second
 * yt-dlp process and TikTok webpage round-trip. When multiple mirrors exist
 * (such as v16 Akamai and v19 Fastly), they are raced and the first to deliver
 * valid video bytes wins while losing connections are aborted immediately.
 */
export function relayVideo(options: VideoRelayOptions): Download {
  const doFetch = options.fetch ?? fetch;
  const master = new AbortController();
  let reason = "";
  let settled = false;
  let settle!: (code: number) => void;
  const exited = new Promise<number>((resolve) => {
    settle = resolve;
  });
  let sizeSettled = false;
  let resolveSize!: (bytes: number | undefined) => void;
  const settleSize = (bytes: number | undefined) => {
    if (sizeSettled) return;
    sizeSettled = true;
    resolveSize(bytes);
  };
  const size = new Promise<number | undefined>((resolve) => {
    resolveSize = resolve;
  });

  let activeReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const fail = (why: string) => {
    if (settled) return;
    settled = true;
    reason = why;
    clearTimeout(timer);
    master.abort();
    activeReader?.cancel().catch(() => {});
    settleSize(undefined);
    settle(1);
  };
  const succeed = () => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    settleSize(undefined);
    settle(0);
  };
  const timer = setTimeout(() => fail("relay: timed out"), options.maxMs);

  let winner: OpenedMirror | undefined;
  let sent = 0;
  const stdout = new ReadableStream<Uint8Array>({
    async pull(out) {
      try {
        if (!winner) {
          const outcome = await raceVideoMirrors({
            urls: options.urls,
            cdn: options.cdn,
            headers: options.headers,
            cookie: options.cookie,
            maxBytes: options.maxBytes,
            connectMs: Math.min(options.connectMs ?? 10_000, options.maxMs),
            signal: master.signal,
            fetch: doFetch,
          });
          if (!outcome.ok) {
            fail(outcome.reason);
            out.close();
            return;
          }
          const opened = outcome.mirror;
          winner = opened;
          activeReader = opened.reader;
          sent = opened.head.byteLength;
          settleSize(opened.declared);
          out.enqueue(opened.head);
          return;
        }
        const next = await winner.reader.read();
        if (!next.done) {
          sent += next.value.byteLength;
          if (sent > options.maxBytes || (winner.declared !== undefined && sent > winner.declared)) {
            fail("relay: too large");
            out.close();
            return;
          }
          out.enqueue(next.value);
          return;
        }
        if (winner.declared !== undefined && sent !== winner.declared) {
          fail("relay: truncated");
          out.close();
          return;
        }
        succeed();
        out.close();
      } catch {
        fail("relay: source failed");
        out.close();
      }
    },
    cancel() {
      fail("relay: stopped");
    },
  }, { highWaterMark: 0 });

  return {
    stdout,
    kill: () => fail("relay: stopped"),
    exited,
    size,
    stderr: exited.then(() => reason),
  };
}

/**
 * Tries `primary` first; if it closes without sending a single byte (for
 * example an expired signed URL or HTTP 403), transparently switches to
 * `fallback` before emitting the first chunk. Once a byte has been emitted from
 * `primary`, it never falls back mid-stream.
 */
export function downloadWithFallback(primary: () => Download, fallback: () => Download): Download {
  let active: Download | undefined;
  let activeReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let killed = false;

  let settleExit!: (code: number) => void;
  let exitSettled = false;
  const finishExit = (code: number) => {
    if (exitSettled) return;
    exitSettled = true;
    settleExit(code);
  };
  const exited = new Promise<number>((resolve) => {
    settleExit = resolve;
  });

  let settleSize!: (bytes: number | undefined) => void;
  let sizeSettled = false;
  const finishSize = (bytes: number | undefined) => {
    if (sizeSettled) return;
    sizeSettled = true;
    settleSize(bytes);
  };
  const size = new Promise<number | undefined>((resolve) => {
    settleSize = resolve;
  });

  let settleStderr!: (text: string) => void;
  let stderrSettled = false;
  const finishStderr = (text: string) => {
    if (stderrSettled) return;
    stderrSettled = true;
    settleStderr(text);
  };
  const stderr = new Promise<string>((resolve) => {
    settleStderr = resolve;
  });

  const bind = (dl: Download) => {
    active = dl;
    (dl.size ?? Promise.resolve(undefined)).then(finishSize, () => finishSize(undefined));
    dl.exited.then(finishExit, () => finishExit(1));
    (dl.stderr ?? Promise.resolve("")).then(finishStderr, () => finishStderr(""));
  };

  const stop = () => {
    if (killed) return;
    killed = true;
    active?.kill();
    activeReader?.cancel().catch(() => {});
    finishSize(undefined);
    finishStderr("relay: stopped");
    finishExit(1);
  };

  const stdout = new ReadableStream<Uint8Array>({
    async pull(out) {
      try {
        if (!activeReader) {
          const firstTry = primary();
          active = firstTry;
          const firstReader = firstTry.stdout.getReader();
          activeReader = firstReader;
          let firstChunk: Awaited<ReturnType<typeof firstReader.read>>;
          try {
            firstChunk = await firstReader.read();
          } catch {
            firstChunk = { done: true, value: undefined };
          }
          if (killed) {
            firstTry.kill();
            out.close();
            return;
          }
          if (!firstChunk.done && firstChunk.value?.byteLength) {
            bind(firstTry);
            out.enqueue(firstChunk.value);
            return;
          }
          // Primary yielded no bytes: fall back before sending anything downstream.
          firstTry.kill();
          firstReader.cancel().catch(() => {});
          const secondTry = fallback();
          bind(secondTry);
          const secondReader = secondTry.stdout.getReader();
          activeReader = secondReader;
          const fallbackChunk = await secondReader.read();
          if (killed || fallbackChunk.done || !fallbackChunk.value?.byteLength) {
            out.close();
            return;
          }
          out.enqueue(fallbackChunk.value);
          return;
        }
        const next = await activeReader.read();
        if (!next.done) {
          out.enqueue(next.value);
          return;
        }
        out.close();
      } catch {
        stop();
        out.close();
      }
    },
    cancel() {
      stop();
    },
  }, { highWaterMark: 0 });

  return { stdout, kill: stop, exited, size, stderr };
}

export interface ExtractAudioOptions {
  /** ffmpeg binary path for extracting/converting audio to MP3. */
  ffmpeg: string;
  /** Optional `nice` binary to run MP3 encoding below interactive HTTP traffic. */
  nice?: string;
  /** Maximum total duration in milliseconds. */
  maxMs: number;
  /** Tmpfs directory for buffering converted MP3 so exact `Content-Length` is known upfront. */
  tmpDir?: string;
  /** Largest MP3 buffer reservation (bytes) in tmpfs. */
  maxBufferedBytes?: number;
  /** Shared byte cap across concurrent tmpfs buffers. */
  budget?: ByteBudget;
}

/**
 * Extracts and converts the audio track from any `Download` source (a DASH
 * audio stream or a progressive video stream) to MP3 via ffmpeg (`-map 0:a:0`,
 * LAME VBR `-q:a 4`). When `tmpDir` is configured, buffers the small MP3 output
 * to tmpfs so exact `Content-Length` is sent; already-MP3 sources pass through.
 */
export function extractAudioToMp3(openSource: () => Download, options: ExtractAudioOptions): Download {
  const controller = new AbortController();
  let reason = "";
  let source: Download | undefined;
  let converter: ReturnType<typeof Bun.spawn> | undefined;
  let output: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let outPath: string | undefined;
  let releaseBudget: (() => void) | null = null;
  let settled = false;
  let settle!: (code: number) => void;
  const exited = new Promise<number>((resolve) => {
    settle = resolve;
  });
  let sizeSettled = false;
  let resolveSize!: (bytes: number | undefined) => void;
  const settleSize = (bytes: number | undefined) => {
    if (sizeSettled) return;
    sizeSettled = true;
    resolveSize(bytes);
  };
  const size = new Promise<number | undefined>((resolve) => {
    resolveSize = resolve;
  });

  const cleanupTemp = () => {
    if (outPath) {
      const path = outPath;
      outPath = undefined;
      try {
        rmSync(path, { force: true });
      } catch {
        // tmpfs file already gone
      }
    }
    if (releaseBudget) {
      const release = releaseBudget;
      releaseBudget = null;
      release();
    }
  };

  const fail = (why: string) => {
    if (settled) return;
    settled = true;
    reason = why;
    clearTimeout(timer);
    controller.abort();
    output?.cancel().catch(() => {});
    source?.kill();
    converter?.kill("SIGKILL");
    cleanupTemp();
    settleSize(undefined);
    settle(1);
  };
  const succeed = () => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    cleanupTemp();
    settleSize(undefined);
    settle(0);
  };
  const timer = setTimeout(() => fail("relay: timed out"), options.maxMs);

  async function start(): Promise<ReadableStream<Uint8Array> | null> {
    source = openSource();
    const reader = source.stdout.getReader();
    let head: Uint8Array;
    try {
      head = await readHead(reader, 4);
    } catch {
      reader.cancel().catch(() => {});
      fail("relay: source failed");
      return null;
    }
    if (head.byteLength === 0) {
      const sourceReason = source.stderr ? (await source.stderr).trim() : "";
      fail(sourceReason || "relay: empty file");
      return null;
    }
    if (settled) {
      reader.cancel().catch(() => {});
      return null;
    }

    const inputStream = new ReadableStream<Uint8Array>({
      async pull(ctrl) {
        if (head.byteLength > 0) {
          const first = head;
          head = new Uint8Array(0);
          ctrl.enqueue(first);
          return;
        }
        try {
          const next = await reader.read();
          if (next.done) {
            ctrl.close();
            return;
          }
          ctrl.enqueue(next.value);
        } catch (err) {
          ctrl.error(err);
        }
      },
      cancel() {
        reader.cancel().catch(() => {});
        source?.kill();
      },
    });

    if (isMp3(head)) {
      if (source.size) {
        const known = await source.size;
        if (settled) return null;
        if (known !== undefined && known > 0) {
          settleSize(known);
          return inputStream;
        }
      }
      settleSize(undefined);
      return inputStream;
    }

    const maxBuffered = options.maxBufferedBytes ?? 0;
    if (options.tmpDir && maxBuffered > 0) {
      // Size the tmpfs reservation realistically so many users extract MP3s concurrently
      // instead of reserving a flat 16 MiB for a ~500 KB audio track.
      let knownSourceSize: number | undefined;
      if (source.size) {
        let sizeTimer: ReturnType<typeof setTimeout> | undefined;
        knownSourceSize = await Promise.race([
          source.size.catch(() => undefined),
          new Promise<undefined>((done) => {
            sizeTimer = setTimeout(() => done(undefined), 25);
          }),
        ]);
        clearTimeout(sizeTimer);
      }
      const reserveBytes =
        knownSourceSize !== undefined && knownSourceSize > 0 && knownSourceSize <= 8 << 20
          ? Math.min(maxBuffered, Math.max(2 << 20, Math.ceil(knownSourceSize * 2) + 256 * 1024))
          : Math.min(maxBuffered, 6 << 20);
      if (options.budget) {
        releaseBudget = options.budget.acquire
          ? await options.budget.acquire(reserveBytes, Math.min(15_000, options.maxMs), controller.signal)
          : options.budget.tryReserve(reserveBytes);
      } else {
        releaseBudget = () => {};
      }
      if (settled) {
        reader.cancel().catch(() => {});
        source.kill();
        cleanupTemp();
        return null;
      }
    }

    if (releaseBudget && options.tmpDir) {
      const path = join(options.tmpDir, `video-audio-${crypto.randomUUID()}.mp3`);
      outPath = path;
      const cmd = options.nice
        ? [options.nice, "-n", "10", options.ffmpeg, ...mp3FileArgs(path)]
        : [options.ffmpeg, ...mp3FileArgs(path)];
      converter = Bun.spawn(cmd, {
        stdin: inputStream,
        stdout: "ignore",
        stderr: "ignore",
      });
      const code = await converter.exited;
      converter = undefined;
      if (settled) {
        try {
          rmSync(path, { force: true });
        } catch {
          // already removed
        }
        cleanupTemp();
        return null;
      }
      if (code !== 0) {
        fail("relay: converter failed");
        return null;
      }
      let fileSize: number;
      try {
        fileSize = (await stat(path)).size;
      } catch {
        fail("relay: converter failed");
        return null;
      }
      if (settled || fileSize <= 0) {
        if (!settled) fail("relay: empty file");
        return null;
      }
      settleSize(fileSize);
      return Bun.file(path).stream() as ReadableStream<Uint8Array>;
    }

    settleSize(undefined);
    const streamCmd = options.nice
      ? [options.nice, "-n", "10", options.ffmpeg, ...FFMPEG_ARGS]
      : [options.ffmpeg, ...FFMPEG_ARGS];
    converter = Bun.spawn(streamCmd, {
      stdin: inputStream,
      stdout: "pipe",
      stderr: "ignore",
    });
    return converter.stdout as ReadableStream<Uint8Array>;
  }

  const stdout = new ReadableStream<Uint8Array>({
    async pull(out) {
      try {
        if (!output) {
          const stream = await start();
          if (!stream) {
            out.close();
            return;
          }
          output = stream.getReader();
        }
        const next = await output.read();
        if (!next.done) {
          out.enqueue(next.value);
          return;
        }
        if (converter && (await converter.exited) !== 0) fail("relay: converter failed");
        succeed();
        out.close();
      } catch {
        fail("relay: failed");
        out.close();
      }
    },
    cancel() {
      fail("relay: stopped");
    },
  }, { highWaterMark: 0 });

  return {
    stdout,
    kill: () => fail("relay: stopped"),
    exited,
    size,
    stderr: exited.then(() => reason),
  };
}
