import { isTikTokCdnUrl } from "./hosts";
import type { Download } from "./ytdlp";

/**
 * ffmpeg turns a post's sound into MP3: input only from its stdin (no
 * network or file protocols), the first audio stream, MP3 at 192 kb/s
 * (TikTok's sounds are AAC at about 128 kb/s), written to stdout.
 */
export const FFMPEG_ARGS = [
  "-hide_banner",
  "-nostats",
  "-loglevel",
  "error",
  "-protocol_whitelist",
  "pipe",
  "-i",
  "pipe:0",
  "-map",
  "0:a:0",
  "-c:a",
  "libmp3lame",
  "-b:a",
  "192k",
  "-f",
  "mp3",
  "pipe:1",
] as const;

export interface RelayOptions {
  /** A photo is relayed as it is; a sound always leaves as MP3. */
  kind: "photo" | "audio";
  /** The largest file relayed, in bytes; a larger one breaks the download. */
  maxBytes: number;
  /** How long the whole relay may take. */
  maxMs: number;
  /** ffmpeg's path, for sounds that are not MP3 already. */
  ffmpeg?: string;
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
 * Opens a file on TikTok's file servers, following at most two redirects and
 * only while they stay there. A string is the failure, for the logs.
 */
export async function openCdnFile(url: string, signal: AbortSignal, doFetch: typeof fetch): Promise<Response | string> {
  let next = url;
  for (let hop = 0; hop < 3; hop += 1) {
    if (!isTikTokCdnUrl(next)) return "relay: off cdn";
    const response = await doFetch(next, { redirect: "manual", signal });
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

/** The head already read, then the rest of the file; past `max` bytes it fails and errors. */
function capped(
  head: Uint8Array,
  reader: ReadableStreamDefaultReader<Uint8Array>,
  max: number,
  failed: (reason: string) => void,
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
          controller.close();
          return;
        }
        size += next.value.byteLength;
        if (size > max) {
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
  let settled = false;
  let settle!: (code: number) => void;
  const exited = new Promise<number>((resolve) => {
    settle = resolve;
  });

  const fail = (why: string) => {
    if (settled) return;
    settled = true;
    reason = why;
    clearTimeout(timer);
    controller.abort();
    converter?.kill("SIGKILL");
    settle(1);
  };
  const succeed = () => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    settle(0);
  };
  const timer = setTimeout(() => fail("relay: timed out"), options.maxMs);

  async function start(): Promise<ReadableStream<Uint8Array> | null> {
    const response = await openCdnFile(url, controller.signal, doFetch);
    if (typeof response === "string") {
      fail(response);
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
    const source = capped(head, reader, options.maxBytes, fail);
    if (options.kind === "photo" || isMp3(head)) return source;
    if (!options.ffmpeg) {
      fail("relay: no converter");
      return null;
    }
    converter = Bun.spawn([options.ffmpeg, ...FFMPEG_ARGS], { stdin: source, stdout: "pipe", stderr: "ignore" });
    return converter.stdout as ReadableStream<Uint8Array>;
  }

  let output: ReadableStreamDefaultReader<Uint8Array> | undefined;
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
    stderr: exited.then(() => reason),
  };
}
