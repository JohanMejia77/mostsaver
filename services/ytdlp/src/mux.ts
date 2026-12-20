import { type ChildProcess, spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { Writable } from "node:stream";
import type { SupportedNetwork } from "./hosts";
import { type OpenedMirror, raceVideoMirrors } from "./relay";
import type { Download } from "./ytdlp";

/**
 * Remuxes separate DASH video (pipe:0) and audio (pipe:3) streams into a
 * fragmented MP4 on stdout (pipe:1) without touching the filesystem: used when
 * the video exceeds the buffered tmpfs cap or its stream size is unknown.
 */
export const MUX_FFMPEG_ARGS = [
  "-hide_banner",
  "-nostats",
  "-loglevel",
  "error",
  "-protocol_whitelist",
  "pipe",
  "-i",
  "pipe:0",
  "-i",
  "pipe:3",
  "-map",
  "0:v:0",
  "-map",
  "1:a:0",
  "-c",
  "copy",
  "-movflags",
  "frag_keyframe+empty_moov+default_base_moof",
  "-f",
  "mp4",
  "pipe:1",
] as const;

/**
 * Remuxes DASH video (pipe:0) and audio (pipe:3) into a standard `+faststart`
 * MP4 file in tmpfs so its exact `Content-Length` is known before sending the
 * first byte. Both untrusted inputs stay locked to `-protocol_whitelist pipe`.
 */
export function muxFileArgs(outputPath: string): string[] {
  return [
    "-hide_banner",
    "-nostats",
    "-loglevel",
    "error",
    "-protocol_whitelist",
    "pipe",
    "-i",
    "pipe:0",
    "-protocol_whitelist",
    "pipe",
    "-i",
    "pipe:3",
    "-map",
    "0:v:0",
    "-map",
    "1:a:0",
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    "-f",
    "mp4",
    "-y",
    outputPath,
  ];
}

/**
 * Bounded byte budget shared across concurrent buffered muxes so temporary
 * files in `/tmp` (a RAM-backed tmpfs) can never exhaust container memory.
 */
export interface ByteBudget {
  /** Reserves `bytes` and returns an idempotent release function, or null if over budget. */
  tryReserve(bytes: number): (() => void) | null;
  /**
   * Reserves `bytes`, waiting up to `timeoutMs` (or until `signal` aborts) for
   * active reservations to free enough space. Returns null immediately when
   * `bytes` exceeds the budget's total limit or the wait queue is full.
   */
  acquire?(bytes: number, timeoutMs: number, signal?: AbortSignal): Promise<(() => void) | null>;
  /** Bytes currently reserved. */
  used(): number;
  /** Total capacity of this budget in bytes. */
  limit?(): number;
}

export function createByteBudget(limitBytes: number, options: { maxWaiting?: number } = {}): ByteBudget {
  const maxWaiting = options.maxWaiting ?? 16;
  let active = 0;
  type Waiter = { bytes: number; wake: () => void };
  const waiting: Waiter[] = [];

  const flush = () => {
    while (waiting.length > 0 && active + waiting[0].bytes <= limitBytes) {
      waiting.shift()!.wake();
    }
  };

  const grant = (bytes: number): (() => void) => {
    active += bytes;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      active = Math.max(0, active - bytes);
      flush();
    };
  };

  return {
    tryReserve(bytes: number) {
      if (bytes <= 0 || active + bytes > limitBytes) return null;
      return grant(bytes);
    },
    acquire(bytes: number, timeoutMs: number, signal?: AbortSignal): Promise<(() => void) | null> {
      if (bytes <= 0 || bytes > limitBytes || signal?.aborted) {
        return Promise.resolve(null);
      }
      if (waiting.length === 0 && active + bytes <= limitBytes) {
        return Promise.resolve(grant(bytes));
      }
      if (waiting.length >= maxWaiting) {
        return Promise.resolve(null);
      }
      return new Promise((resolve) => {
        const cleanup = () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
        };
        const waiter: Waiter = {
          bytes,
          wake: () => {
            cleanup();
            resolve(grant(bytes));
          },
        };
        const cancel = () => {
          cleanup();
          const index = waiting.indexOf(waiter);
          if (index !== -1) waiting.splice(index, 1);
          flush();
          resolve(null);
        };
        const onAbort = () => cancel();
        const timer = setTimeout(cancel, timeoutMs);
        signal?.addEventListener("abort", onAbort, { once: true });
        waiting.push(waiter);
      });
    },
    used: () => active,
    limit: () => limitBytes,
  };
}

export interface MuxOptions {
  /** Video-only DASH stream URL (single-URL convenience for Meta CDN). */
  videoUrl?: string;
  /** Candidate video-only DASH mirror URLs (raced in parallel, e.g. TikTok v16/v19). */
  videoUrls?: readonly string[];
  /** Audio-only DASH stream URL (single-URL convenience for Meta CDN). */
  audioUrl?: string;
  /** Candidate audio-only DASH mirror URLs (raced in parallel, e.g. TikTok v16/v19). */
  audioUrls?: readonly string[];
  /** Which network's CDN hosts are allowed (Facebook by default). */
  cdn?: SupportedNetwork;
  /** Optional sanitized HTTP headers (e.g. Instagram/TikTok Referer and User-Agent). */
  headers?: Record<string, string>;
  /** Unquoted Cookie request header; sent only to `.tiktok.com` hosts when `cdn === "tiktok"`. */
  cookie?: string;
  /** Maximum wait in milliseconds for mirrors to deliver their first bytes. */
  connectMs?: number;
  /** Path to the ffmpeg binary. */
  ffmpeg: string;
  /** Combined maximum bytes read across video and audio; larger streams fail. */
  maxBytes: number;
  /** Maximum total duration in milliseconds. */
  maxMs: number;
  /**
   * Directory (tmpfs in Docker) used to mux videos up to `maxBufferedBytes`
   * into a `+faststart` MP4 with exact `Content-Length` before streaming.
   * Larger or unknown-length streams fall back to pipe streaming.
   */
  tmpDir?: string;
  /** Largest combined input size (bytes) eligible for buffered muxing. */
  maxBufferedBytes?: number;
  /** Shared concurrent byte cap across all active buffered muxes. */
  budget?: ByteBudget;
  fetch?: typeof fetch;
}

export function waitForDrain(sink: Writable): Promise<boolean> {
  return new Promise((resolve) => {
    if (sink.destroyed || sink.writableEnded) {
      resolve(false);
      return;
    }
    const done = (ok: boolean) => {
      sink.off("drain", onDrain);
      sink.off("close", onClose);
      sink.off("error", onClose);
      resolve(ok);
    };
    const onDrain = () => done(true);
    const onClose = () => done(false);
    sink.once("drain", onDrain);
    sink.once("close", onClose);
    sink.once("error", onClose);
  });
}

type OpenedTrack = Pick<OpenedMirror, "head" | "reader" | "declared">;

async function openTrack(
  urls: readonly string[],
  maxBytes: number,
  signal: AbortSignal,
  doFetch: typeof fetch,
  cdn: SupportedNetwork = "facebook",
  headers?: Record<string, string>,
  cookie?: string,
  connectMs?: number,
): Promise<{ ok: true; track: OpenedTrack } | { ok: false; reason: string }> {
  const outcome = await raceVideoMirrors({
    urls,
    cdn,
    headers,
    cookie,
    maxBytes,
    connectMs,
    signal,
    fetch: doFetch,
  });
  if (!outcome.ok) {
    const mapped =
      outcome.reason === "relay: not video" ? "mux: not media" : outcome.reason.replace(/^relay:/, "mux:");
    return { ok: false, reason: mapped };
  }
  return { ok: true, track: outcome.mirror };
}

/**
 * Remuxes a Facebook DASH video + audio pair through ffmpeg `-c copy`.
 *
 * When `tmpDir` and `maxBufferedBytes` are set and both tracks fit within the
 * per-file cap and shared `budget`, ffmpeg writes a `+faststart` MP4 to tmpfs
 * first so the response carries an exact `Content-Length` (deleted as soon as
 * delivery ends or aborts). Larger or unknown-size streams fall back to live
 * fragmented-MP4 pipe streaming with full backpressure.
 */
export function muxStreams(options: MuxOptions): Download {
  const doFetch = options.fetch ?? fetch;
  const controller = new AbortController();
  let proc: ChildProcess | undefined;
  let videoReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let audioReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let fileReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let outPath: string | undefined;
  let releaseBudget: (() => void) | null = null;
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
    videoReader?.cancel().catch(() => {});
    audioReader?.cancel().catch(() => {});
    fileReader?.cancel().catch(() => {});
    try {
      proc?.stdin?.destroy();
      (proc?.stdio[3] as Writable | null | undefined)?.destroy();
      proc?.stdout?.destroy();
      proc?.kill("SIGKILL");
    } catch {
      // process already gone
    }
    cleanupTemp();
    settleSize(undefined);
    settle(1);
    closeOut();
  };

  const succeed = () => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    cleanupTemp();
    settleSize(undefined);
    settle(0);
  };

  const timer = setTimeout(() => fail("mux: timed out"), options.maxMs);

  let started = false;
  let resumeStdout = () => {};
  let closeOut = () => {};

  const stdout = new ReadableStream<Uint8Array>(
    {
      async pull(out) {
        if (fileReader) {
          try {
            const next = await fileReader.read();
            if (!next.done) {
              out.enqueue(next.value);
              return;
            }
            succeed();
            closeOut();
          } catch {
            fail("mux: failed");
          }
          return;
        }
        if (started) {
          resumeStdout();
          return;
        }
        started = true;

        let closed = false;
        closeOut = () => {
          if (closed) return;
          closed = true;
          try {
            out.close();
          } catch {
            // already closed or errored
          }
        };

        const cdn = options.cdn ?? "facebook";
        const videoUrls = options.videoUrls?.length ? options.videoUrls : options.videoUrl ? [options.videoUrl] : [];
        const audioUrls = options.audioUrls?.length ? options.audioUrls : options.audioUrl ? [options.audioUrl] : [];
        const connectMs =
          options.connectMs ?? (cdn === "tiktok" ? Math.min(10_000, options.maxMs) : undefined);
        let firstFailReason: string | undefined;
        const open = (urls: readonly string[]) =>
          openTrack(urls, options.maxBytes, controller.signal, doFetch, cdn, options.headers, options.cookie, connectMs).then(
            (outcome) => {
              if (!outcome.ok && firstFailReason === undefined) {
                firstFailReason = outcome.reason;
                controller.abort();
              }
              return outcome;
            },
          );
        const [videoOutcome, audioOutcome] = await Promise.all([open(videoUrls), open(audioUrls)]);

        if (settled) {
          if (videoOutcome.ok) videoOutcome.track.reader.cancel().catch(() => {});
          if (audioOutcome.ok) audioOutcome.track.reader.cancel().catch(() => {});
          closeOut();
          return;
        }

        if (!videoOutcome.ok || !audioOutcome.ok) {
          if (videoOutcome.ok) videoOutcome.track.reader.cancel().catch(() => {});
          if (audioOutcome.ok) audioOutcome.track.reader.cancel().catch(() => {});
          fail(firstFailReason ?? (!videoOutcome.ok ? videoOutcome.reason : (audioOutcome as { ok: false; reason: string }).reason));
          return;
        }

        const video = videoOutcome.track;
        const audio = audioOutcome.track;
        videoReader = video.reader;
        audioReader = audio.reader;

        if (
          video.declared !== undefined &&
          audio.declared !== undefined &&
          video.declared + audio.declared > options.maxBytes
        ) {
          fail("mux: too large");
          return;
        }

        const estimated =
          video.declared !== undefined && audio.declared !== undefined ? video.declared + audio.declared : undefined;
        // Reserve 5% + 256 KB headroom for MP4 container boxes (moov/mdat).
        const reserveBytes = estimated !== undefined ? Math.ceil(estimated * 1.05) + 256 * 1024 : undefined;
        const maxBuffered = options.maxBufferedBytes ?? 0;
        if (
          options.tmpDir &&
          estimated !== undefined &&
          reserveBytes !== undefined &&
          maxBuffered > 0 &&
          estimated <= maxBuffered
        ) {
          releaseBudget = options.budget ? options.budget.tryReserve(reserveBytes) : () => {};
        }

        let totalBytes = 0;
        const pump = async (track: OpenedTrack, sink: Writable): Promise<boolean> => {
          let trackBytes = track.head.byteLength;
          totalBytes += trackBytes;
          if (totalBytes > options.maxBytes) {
            fail("mux: too large");
            return false;
          }
          if (!sink.destroyed && !sink.writableEnded) {
            if (!sink.write(track.head) && !(await waitForDrain(sink))) {
              return false;
            }
          } else {
            return false;
          }

          try {
            for (;;) {
              const next = await track.reader.read();
              if (next.done) {
                if (track.declared !== undefined && trackBytes !== track.declared) {
                  fail("mux: truncated");
                  return false;
                }
                if (!sink.destroyed && !sink.writableEnded) sink.end();
                return true;
              }
              trackBytes += next.value.byteLength;
              totalBytes += next.value.byteLength;
              if (totalBytes > options.maxBytes || (track.declared !== undefined && trackBytes > track.declared)) {
                fail("mux: too large");
                return false;
              }
              if (sink.destroyed || sink.writableEnded) return false;
              if (!sink.write(next.value) && !(await waitForDrain(sink))) {
                return false;
              }
            }
          } catch {
            fail("mux: source failed");
            return false;
          }
        };

        if (releaseBudget && options.tmpDir) {
          outPath = join(options.tmpDir, `fb-mux-${crypto.randomUUID()}.mp4`);
          try {
            proc = spawn(options.ffmpeg, muxFileArgs(outPath), {
              stdio: ["pipe", "ignore", "ignore", "pipe"],
            });
          } catch {
            fail("mux: ffmpeg failed");
            return;
          }

          const stdin = proc.stdin;
          const audioPipe = proc.stdio[3] as Writable | null;
          if (!stdin || !audioPipe) {
            fail("mux: ffmpeg failed");
            return;
          }

          stdin.on("error", () => {});
          audioPipe.on("error", () => {});
          proc.on("error", () => fail("mux: ffmpeg failed"));

          const procClosed = new Promise<number | null>((resolve) => {
            proc!.once("close", (code) => resolve(code));
            proc!.once("error", () => resolve(null));
          });

          const [exitCode, [videoOk, audioOk]] = await Promise.all([
            procClosed,
            Promise.all([pump(video, stdin), pump(audio, audioPipe)]),
          ]);

          if (settled) {
            closeOut();
            return;
          }
          if (exitCode !== 0 || !videoOk || !audioOk) {
            fail("mux: ffmpeg failed");
            return;
          }

          let fileSize: number;
          try {
            fileSize = (await stat(outPath)).size;
          } catch {
            fail("mux: ffmpeg failed");
            return;
          }
          if (settled || fileSize <= 0) {
            if (!settled) fail("mux: empty file");
            return;
          }

          settleSize(fileSize);
          fileReader = (Bun.file(outPath).stream() as ReadableStream<Uint8Array>).getReader();
          try {
            const firstChunk = await fileReader.read();
            if (settled) {
              closeOut();
              return;
            }
            if (firstChunk.done || !firstChunk.value?.byteLength) {
              fail("mux: empty file");
              return;
            }
            out.enqueue(firstChunk.value);
          } catch {
            fail("mux: failed");
          }
          return;
        }

        // Streaming fragmented MP4 fallback: exact final length is unknown ahead of time.
        settleSize(undefined);
        try {
          proc = spawn(options.ffmpeg, [...MUX_FFMPEG_ARGS], {
            stdio: ["pipe", "pipe", "ignore", "pipe"],
          });
        } catch {
          fail("mux: ffmpeg failed");
          return;
        }

        const stdin = proc.stdin;
        const audioPipe = proc.stdio[3] as Writable | null;
        const ffmpegOut = proc.stdout;
        if (!stdin || !audioPipe || !ffmpegOut) {
          fail("mux: ffmpeg failed");
          return;
        }

        stdin.on("error", () => {});
        audioPipe.on("error", () => {});
        ffmpegOut.on("error", () => {});
        proc.on("error", () => fail("mux: ffmpeg failed"));

        const procClosed = new Promise<number | null>((resolve) => {
          proc!.once("close", (code) => resolve(code));
          proc!.once("error", () => resolve(null));
        });

        const pumpsDone = Promise.all([pump(video, stdin), pump(audio, audioPipe)]);

        resumeStdout = () => {
          if (!closed && !settled) ffmpegOut.resume();
        };

        ffmpegOut.on("data", (chunk: Buffer) => {
          if (closed || settled) return;
          out.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
          if (out.desiredSize !== null && out.desiredSize <= 0) {
            ffmpegOut.pause();
          }
        });

        let finalizing = false;
        const finalize = async () => {
          if (finalizing) return;
          finalizing = true;
          const exitCode = await procClosed;
          if (exitCode !== 0) {
            fail("mux: ffmpeg failed");
            return;
          }
          const [videoOk, audioOk] = await pumpsDone;
          if (!settled) {
            if (videoOk && audioOk) {
              succeed();
            } else {
              fail("mux: ffmpeg failed");
            }
          }
          closeOut();
        };

        ffmpegOut.once("end", finalize);
        ffmpegOut.once("close", finalize);
      },
      cancel() {
        fail("mux: stopped");
      },
    },
    { highWaterMark: 0 },
  );

  return {
    stdout,
    kill: () => fail("mux: stopped"),
    exited,
    size,
    stderr: exited.then(() => reason),
  };
}
