import { type ChildProcess, spawn } from "node:child_process";
import type { Writable } from "node:stream";
import { openCdnFile } from "./relay";
import type { Download } from "./ytdlp";

/**
 * Remuxes separate DASH video (pipe:0) and audio (pipe:3) streams into a
 * fragmented MP4 on stdout (pipe:1) without decoding or touching the disk:
 * `-protocol_whitelist pipe` keeps ffmpeg off the network and filesystem,
 * `-c copy` preserves original quality (AV1/VP9/H.264 + AAC) at minimal CPU
 * and memory, and `frag_keyframe+empty_moov+default_base_moof` streams from
 * the first keyframe.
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

export interface MuxOptions {
  /** Video-only DASH stream on Facebook's CDN (`*.fbcdn.net`). */
  videoUrl: string;
  /** Audio-only DASH stream on Facebook's CDN (`*.fbcdn.net`). */
  audioUrl: string;
  /** Path to the ffmpeg binary. */
  ffmpeg: string;
  /** Combined maximum bytes read across video and audio; larger streams fail. */
  maxBytes: number;
  /** Maximum total duration in milliseconds. */
  maxMs: number;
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
): Promise<{ ok: true; track: OpenedTrack } | { ok: false; reason: string }> {
  let response: Response | string;
  try {
    response = await openCdnFile(url, signal, doFetch, "facebook");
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
 * Streams a Facebook DASH video + audio pair through ffmpeg `-c copy` over
 * pipes, with full backpressure from visitor socket back to Facebook's CDN.
 * Matches `Download` so `app.ts` treats it identically to other tunnels.
 */
export function muxStreams(options: MuxOptions): Download {
  const doFetch = options.fetch ?? fetch;
  const controller = new AbortController();
  let proc: ChildProcess | undefined;
  let videoReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let audioReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let reason = "";
  let settled = false;
  let settle!: (code: number) => void;
  const exited = new Promise<number>((resolve) => {
    settle = resolve;
  });
  // Streaming fragmented MP4 has no known final byte length ahead of time.
  const size = Promise.resolve<number | undefined>(undefined);

  const fail = (why: string) => {
    if (settled) return;
    settled = true;
    reason = why;
    clearTimeout(timer);
    controller.abort();
    videoReader?.cancel().catch(() => {});
    audioReader?.cancel().catch(() => {});
    try {
      proc?.stdin?.destroy();
      (proc?.stdio[3] as Writable | null | undefined)?.destroy();
      proc?.stdout?.destroy();
      proc?.kill("SIGKILL");
    } catch {
      // process already gone
    }
    settle(1);
    closeOut();
  };

  const succeed = () => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    settle(0);
  };

  const timer = setTimeout(() => fail("mux: timed out"), options.maxMs);

  let started = false;
  let resumeStdout = () => {};
  let closeOut = () => {};

  const stdout = new ReadableStream<Uint8Array>(
    {
      async pull(out) {
        if (started) {
          resumeStdout();
          return;
        }
        started = true;

        const [videoOutcome, audioOutcome] = await Promise.all([
          openTrack(options.videoUrl, options.maxBytes, controller.signal, doFetch),
          openTrack(options.audioUrl, options.maxBytes, controller.signal, doFetch),
        ]);

        if (settled) {
          if (videoOutcome.ok) videoOutcome.track.reader.cancel().catch(() => {});
          if (audioOutcome.ok) audioOutcome.track.reader.cancel().catch(() => {});
          out.close();
          return;
        }

        if (!videoOutcome.ok || !audioOutcome.ok) {
          if (videoOutcome.ok) videoOutcome.track.reader.cancel().catch(() => {});
          if (audioOutcome.ok) audioOutcome.track.reader.cancel().catch(() => {});
          fail(!videoOutcome.ok ? videoOutcome.reason : (audioOutcome as { ok: false; reason: string }).reason);
          out.close();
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
          out.close();
          return;
        }

        try {
          proc = spawn(options.ffmpeg, [...MUX_FFMPEG_ARGS], {
            stdio: ["pipe", "pipe", "ignore", "pipe"],
          });
        } catch {
          fail("mux: ffmpeg failed");
          out.close();
          return;
        }

        const stdin = proc.stdin;
        const audioPipe = proc.stdio[3] as Writable | null;
        const ffmpegOut = proc.stdout;
        if (!stdin || !audioPipe || !ffmpegOut) {
          fail("mux: ffmpeg failed");
          out.close();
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

        const pumpsDone = Promise.all([pump(video, stdin), pump(audio, audioPipe)]);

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
            closeOut();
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
