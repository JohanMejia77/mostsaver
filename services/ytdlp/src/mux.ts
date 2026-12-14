import { type ChildProcess, spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { Writable } from "node:stream";
import { openCdnFile } from "./relay";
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
  /** Bytes currently reserved. */
  used(): number;
}

export function createByteBudget(limitBytes: number): ByteBudget {
  let active = 0;
  return {
    tryReserve(bytes: number) {
      if (bytes <= 0 || active + bytes > limitBytes) return null;
      active += bytes;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        active = Math.max(0, active - bytes);
      };
    },
    used: () => active,
  };
}

export interface MuxOptions {
  /** Video-only DASH stream on Meta's CDN (`*.fbcdn.net` / `*.cdninstagram.com`). */
  videoUrl: string;
  /** Audio-only DASH stream on Meta's CDN (`*.fbcdn.net` / `*.cdninstagram.com`). */
  audioUrl: string;
  /** Which Meta network's CDN hosts are allowed (Facebook by default). */
  cdn?: "facebook" | "instagram";
  /** Optional sanitized HTTP headers (e.g. Instagram's Referer/User-Agent). */
  headers?: Record<string, string>;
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

function declaredLengthOf(response: Response): number | undefined {
  const encoding = response.headers.get("content-encoding")?.trim().toLowerCase();
  if (encoding && encoding !== "identity") return undefined;
  const raw = response.headers.get("content-length")?.trim();
  if (!raw || !/^[1-9]\d*$/.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : undefined;
}

function looksLikeHtml(head: Uint8Array): boolean {
  const prefix = new TextDecoder().decode(head.subarray(0, 32)).trimStart().toLowerCase();
  return prefix.startsWith("<!doctype") || prefix.startsWith("<html");
}

function waitForDrain(sink: Writable): Promise<boolean> {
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

type OpenedTrack = {
  head: Uint8Array;
  reader: ReadableStreamDefaultReader<Uint8Array>;
  declared: number | undefined;
};

async function openTrack(
  url: string,
  maxBytes: number,
  signal: AbortSignal,
  doFetch: typeof fetch,
  cdn: "facebook" | "instagram" = "facebook",
  headers?: Record<string, string>,
): Promise<{ ok: true; track: OpenedTrack } | { ok: false; reason: string }> {
  let response: Response | string;
  try {
    response = await openCdnFile(url, signal, doFetch, cdn, headers);
  } catch {
    return { ok: false, reason: signal.aborted ? "mux: timed out" : "mux: source failed" };
  }
  if (typeof response === "string") {
    return { ok: false, reason: response.replace(/^relay:/, "mux:") };
  }
  const declared = declaredLengthOf(response);
  if (declared !== undefined && declared > maxBytes) {
    response.body?.cancel().catch(() => {});
    return { ok: false, reason: "mux: too large" };
  }
  const type = response.headers.get("content-type") ?? "";
  if (/^text\//i.test(type)) {
    response.body?.cancel().catch(() => {});
    return { ok: false, reason: "mux: not media" };
  }
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  let first: Awaited<ReturnType<typeof reader.read>>;
  try {
    first = await reader.read();
  } catch {
    reader.cancel().catch(() => {});
    return { ok: false, reason: signal.aborted ? "mux: timed out" : "mux: source failed" };
  }
  if (first.done || !first.value?.byteLength) {
    reader.cancel().catch(() => {});
    return { ok: false, reason: "mux: empty file" };
  }
  const head = first.value;
  if (head.byteLength > maxBytes || (declared !== undefined && head.byteLength > declared)) {
    reader.cancel().catch(() => {});
    return { ok: false, reason: "mux: too large" };
  }
  if (looksLikeHtml(head)) {
    reader.cancel().catch(() => {});
    return { ok: false, reason: "mux: not media" };
  }
  return { ok: true, track: { head, reader, declared } };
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
        const [videoOutcome, audioOutcome] = await Promise.all([
          openTrack(options.videoUrl, options.maxBytes, controller.signal, doFetch, cdn, options.headers),
          openTrack(options.audioUrl, options.maxBytes, controller.signal, doFetch, cdn, options.headers),
        ]);

        if (settled) {
          if (videoOutcome.ok) videoOutcome.track.reader.cancel().catch(() => {});
          if (audioOutcome.ok) audioOutcome.track.reader.cancel().catch(() => {});
          closeOut();
          return;
        }

        if (!videoOutcome.ok || !audioOutcome.ok) {
          if (videoOutcome.ok) videoOutcome.track.reader.cancel().catch(() => {});
          if (audioOutcome.ok) audioOutcome.track.reader.cancel().catch(() => {});
          fail(!videoOutcome.ok ? videoOutcome.reason : (audioOutcome as { ok: false; reason: string }).reason);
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
