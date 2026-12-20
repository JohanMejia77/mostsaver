import { type ChildProcess, spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { appendFile, mkdtemp, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Writable } from "node:stream";
import { createExpandState, expandH264Holds } from "./h264-skip";
import type { SupportedNetwork } from "./hosts";
import { readImageSize } from "./image-size";
import { type ByteBudget, muxFileArgs, waitForDrain } from "./mux";
import { isImage, openCdnFile, raceVideoMirrors } from "./relay";
import {
  MAX_VIDEO_SECONDS,
  type PhotoSize,
  SLIDESHOW_KEYINT,
  compactSlideshowArgs,
  joinArgs,
  joinList,
  muxSlideshowArgs,
  planCompactSlideshow,
  planLayout,
  planPasses,
  planSlideshow,
  slideshowArgs,
  videoSeconds,
} from "./slideshow";
import type { createSlots } from "./slots";
import type { Download } from "./ytdlp";

/** What a photo post's video is made of: its photos and its sound, on TikTok's file servers. */
export interface SlideshowSource {
  photos: { url: string; ext: string }[];
  audio?: string;
}

/**
 * A non-H.264 video (AV1/VP9/HEVC) to transcode on demand to compact H.264 + AAC:
 * either fetched directly from Facebook/Instagram's CDN (with optional DASH audio),
 * or streamed from a `Download` (e.g. TikTok CDN mirror relay with yt-dlp fallback).
 */
export type TranscodeSource =
  | {
      kind?: "cdn";
      cdn?: "facebook" | "instagram";
      videoUrl: string;
      audioUrl?: string;
      headers?: Record<string, string>;
      /** Source video codec (e.g. `av01.0.08M.08` or `vp09...`), used for decoder tuning. */
      vcodec?: string;
      /** Source video dimensions, used to size the shared RAM encode budget. */
      width?: number;
      height?: number;
      /** Copy the audio stream bit-exact (`-c:a copy`) when it is already AAC. */
      copyAudio?: boolean;
      /** Omit the even-dimension crop filter when width and height are already even. */
      evenDimensions?: boolean;
      duration?: number;
    }
  | {
      kind: "download";
      /** Produces the source video stream (e.g. TikTok mirror relay with yt-dlp fallback). */
      download: () => Download;
      /** Optional separate DASH audio stream (e.g. TikTok DASH audio mirror relay). */
      audioDownload?: () => Download;
      /** Source video codec (e.g. `av01.0.08M.08` or `vp09...`), used for decoder tuning. */
      vcodec?: string;
      /** Source video dimensions, used to size the shared RAM encode budget. */
      width?: number;
      height?: number;
      /** Copy the audio stream bit-exact (`-c:a copy`) when it is already AAC. */
      copyAudio?: boolean;
      /** Omit the even-dimension crop filter when width and height are already even. */
      evenDimensions?: boolean;
      duration?: number;
    };

/**
 * A DASH video + audio pair (TikTok, Facebook or Instagram) remuxed on demand
 * with `ffmpeg -c copy -movflags +faststart` into tmpfs so every download
 * carries an exact `Content-Length` and smooth preparation progress without
 * hitting the direct tunnel's 30 s first-byte timeout.
 */
export interface MuxSource {
  videoUrls: readonly string[];
  audioUrls: readonly string[];
  cdn?: SupportedNetwork;
  headers?: Record<string, string>;
  cookie?: string;
  /** Optional progressive fallback stream if DASH mirrors fail before byte 1 or exceed `maxMuxBytes`. */
  fallback?: () => Download;
}

/**
 * Longest non-H.264 video (AV1/VP9) transcoded on demand (5 minutes): preserves
 * full original 1080p resolution across Reels and standard videos while staying
 * within `/tmp`'s tmpfs cap.
 */
export const MAX_TRANSCODE_SECONDS = 300;
/** Short clips (≤ 20 s) use CRF 24; longer clips switch to CRF 25 (both preserve SSIM > 0.993 at original resolution). */
export const FAST_TRANSCODE_SECONDS = 20;
/** Grace period after the last explicit client disconnects before aborting an in-progress render. */
export const DEFAULT_ABANDON_MS = 10_000;
/** Shorter grace period for speculative background prewarms whose tab closed or switched links. */
export const DEFAULT_PREWARM_ABANDON_MS = 2_000;
/** Largest DASH remux buffered in tmpfs (pipe-to-file holds 1× output size only). */
export const MAX_MUX_BYTES = 160 << 20;
const DEFAULT_MAX_VIDEO_BYTES = 64 << 20;
/** Conservative RAM estimates used by `encodeBudget` to govern mixed slideshow + transcode concurrency. */
export const SLIDESHOW_ENCODE_RAM = 90 << 20;
export const TRANSCODE_HD_ENCODE_RAM = 135 << 20;
export const TRANSCODE_SD_ENCODE_RAM = 80 << 20;

/**
 * Checks whether the opening bytes of an ISO BMFF / MP4 stream place `moov`
 * before `mdat`, meaning FFmpeg can demux it sequentially from `pipe:0` /
 * `pipe:3` with zero temporary input staging in tmpfs. Every Meta and TikTok
 * DASH track starts with `ftyp` followed immediately by `moov` (~800 bytes).
 */
export function isPipeStreamableMp4(head: Uint8Array): boolean {
  if (head.byteLength < 16) return false;
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  let pos = 0;
  let sawFtyp = false;
  for (let boxes = 0; boxes < 8 && pos + 8 <= head.byteLength; boxes += 1) {
    const rawSize = view.getUint32(pos, false);
    const type = String.fromCharCode(head[pos + 4], head[pos + 5], head[pos + 6], head[pos + 7]);
    if (boxes === 0) {
      if (type !== "ftyp" && type !== "styp") return false;
      sawFtyp = true;
    } else if (type === "moov") {
      return sawFtyp;
    } else if (type === "mdat") {
      return false;
    }
    let size = rawSize;
    if (size === 1) {
      if (pos + 16 > head.byteLength) return false;
      const hi = view.getUint32(pos + 8, false);
      const lo = view.getUint32(pos + 12, false);
      size = hi * 4_294_967_296 + lo;
    }
    if (size < 8 || !Number.isFinite(size)) return false;
    pos += size;
  }
  return false;
}

/**
 * ffmpeg arguments to transcode a non-H.264 video (AV1/VP9) and optional DASH
 * audio track into a universally playable 8-bit H.264 High + AAC `+faststart`
 * MP4 (QuickTime, Safari, iOS, Android, Windows) at full original resolution.
 *
 * Tuned for low peak RSS (~123–148 MiB at 1080p/2K vs ~241–305 MiB before) and
 * ~1.8–2.3× faster throughput so multiple users transcode simultaneously on a
 * 1 GiB VPS without swap pressure:
 * - Zero B-frame/lookahead buffering (`bframes=0:rc-lookahead=0:sync-lookahead=0:ref=1:weightp=0:partitions=none`)
 * - Preserves `cabac=1`, `8x8dct=1`, `deblock`, `subme=1`, and `aq-mode=2` for
 *   original visual quality (SSIM 0.993–0.997, exceeding prior `veryfast` CRF 24)
 * - Uses `sliced-threads=1` when `threads > 1` so multi-threaded solo encodes
 *   keep single-thread memory footprint
 * - Bounds `libdav1d` to `-max_frame_delay 1` on AV1 inputs and `-filter_threads 1`
 * - Copies AAC audio bit-exact (`-c:a copy`)
 */
export function transcodeArgs(
  files: { video: string; audio?: string; output: string },
  options: {
    threads: number;
    copyAudio?: boolean;
    evenDimensions?: boolean;
    duration?: number;
    vcodec?: string;
    inputProtocol?: "file" | "pipe";
  },
): string[] {
  const proto = options.inputProtocol ?? "file";
  // Bound decoder threads (libdav1d/vp9) as well as encoder threads so concurrent
  // transcodes never spawn unbounded thread pools or spike RAM/pids_limit.
  const decoderThreads = Math.max(1, Math.min(2, options.threads));
  const isAv1 = /^av0?1/i.test(options.vcodec ?? "");
  const videoInput = [
    "-threads",
    String(decoderThreads),
    ...(isAv1 ? ["-max_frame_delay", "1"] : []),
    "-protocol_whitelist",
    proto,
    "-i",
    files.video,
  ];
  const audioInput = files.audio ? ["-protocol_whitelist", proto, "-i", files.audio] : [];
  const audioArgs = options.copyAudio ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "128k"];
  const fastMode = options.duration !== undefined && options.duration > FAST_TRANSCODE_SECONDS;
  const crf = fastMode ? "25" : "24";
  const x264Params = [
    "aq-mode=2",
    "bframes=0",
    "rc-lookahead=0",
    "sync-lookahead=0",
    "ref=1",
    "weightp=0",
    "partitions=none",
    ...(options.threads > 1 ? ["sliced-threads=1"] : []),
  ].join(":");
  return [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "error",
    "-nostats",
    "-progress",
    "pipe:1",
    ...videoInput,
    ...audioInput,
    "-filter_threads",
    "1",
    "-map",
    "0:v:0",
    "-map",
    files.audio ? "1:a:0" : "0:a:0?",
    ...(options.evenDimensions ? [] : ["-vf", "crop=trunc(iw/2)*2:trunc(ih/2)*2"]),
    "-c:v",
    "libx264",
    "-preset",
    "superfast",
    "-crf",
    crf,
    "-x264-params",
    x264Params,
    "-pix_fmt",
    "yuv420p",
    "-threads",
    String(options.threads),
    ...audioArgs,
    "-movflags",
    "+faststart",
    "-f",
    "mp4",
    "-y",
    files.output,
  ];
}

/** The finished video, or why it failed: a fixed vocabulary, never a URL or a path. */
export type RenderOutcome = { ok: true; path: string; size: number } | { ok: false; reason: string };

export interface RenderJob {
  /** From 0 to 1: fetching the files takes the first tenth, ffmpeg the rest. */
  readonly progress: number;
  /** Settles once. */
  readonly done: Promise<RenderOutcome>;
}

export interface RendererOptions {
  ffmpeg: string;
  ffprobe: string;
  /** `nice`, to run ffmpeg below the site and the downloads; without it, ffmpeg runs as it is. */
  nice?: string;
  /** Each render works in its own folder in here (a tmpfs in the container). */
  tmpDir: string;
  /** Concurrent slideshow encodes (lightweight with P-skip hold expansion). */
  slots: ReturnType<typeof createSlots>;
  /** Concurrent heavy AV1/VP9 → H.264 transcodes; defaults to `slots`. */
  transcodeSlots?: ReturnType<typeof createSlots>;
  /**
   * Optional I/O slots for downloading source photos/video before acquiring a
   * CPU encode slot, so slow CDN downloads overlap across users instead of
   * holding CPU slots idle. When omitted, the CPU slot covers the whole job.
   */
  fetchSlots?: ReturnType<typeof createSlots>;
  /** Concurrent I/O-bound DASH remuxes (`-c copy`, minimal CPU); defaults to `slots`. */
  muxSlots?: ReturnType<typeof createSlots>;
  /** Optional shared tmpfs byte budget across staged transcode inputs when `fetchSlots` is enabled. */
  stageBudget?: ByteBudget;
  /** Optional shared RAM budget across active CPU encodes (slideshows + transcodes) to prevent swap thrashing. */
  encodeBudget?: ByteBudget;
  /** How long a render waits for its turn before giving up as busy. */
  slotWaitMs: number;
  /** The most one render may take, from its first download to ffmpeg's end. */
  maxMs: number;
  /** How long a finished video waits for its download before it is deleted. */
  keepMs: number;
  /** Finished videos kept at once; past it the oldest goes. */
  maxKept: number;
  /** Optional combined byte cap across kept finished videos in tmpfs; evicts older videos first. */
  maxKeptBytes?: number;
  /** Grace period (ms) before killing an in-progress render after all clients disconnect (0 disables). */
  abandonMs?: number;
  /** Shorter grace period (ms) when only speculative prewarm clients were watching. */
  prewarmAbandonMs?: number;
  maxPhotoBytes: number;
  maxAudioBytes: number;
  /** Largest downloaded video track for on-demand transcoding (64 MiB by default). */
  maxVideoBytes?: number;
  /** Largest DASH remux written to tmpfs (`MAX_MUX_BYTES` = 160 MiB by default). */
  maxMuxBytes?: number;
  /** Optional shared byte cap across concurrent active DASH remuxes in tmpfs. */
  muxBudget?: ByteBudget;
  /** ffmpeg's encoder threads. */
  threads: number;
  /** Photos ffmpeg reads in one run (PHOTOS_PER_PASS by default); a post with more is made in several. */
  photosPerPass?: number;
  fetch?: typeof fetch;
  /** One line per failure, by reason (console.error by default). */
  log?: (line: string) => void;
}

const PARALLEL_DOWNLOADS = 6;
/**
 * ffprobe processes at once: the sound's and up to three photos'. Each holds
 * about 10 MB of its own, so a 35-photo post probed all at once took 191 MB.
 */
export const PARALLEL_PROBES = 4;
/**
 * Photos per ffmpeg run. ffmpeg holds every photo of a run in memory (about
 * 12 MB each at 1080p), so a post with more photos is made in several runs
 * and joined (slideshow.ts, planPasses). A 35-photo post took 490 MB in one
 * run and 111 MB in runs of 4, in 6.5 s instead of 5.9 s; runs of 2 saved
 * 24 MB more for 20 % more time.
 */
export const PHOTOS_PER_PASS = 4;
const PROBE_MS = 15_000;

type Job = {
  progress: number;
  done: Promise<RenderOutcome>;
  /** Aborts downloads, probes and ffmpeg on timeout or client abandonment. */
  controller: AbortController;
  abandoned: boolean;
  /** Active HTTP listeners (`?prepare=1` or waiting downloads) attached to this job. */
  watchers: number;
  /** True once a non-prewarm client has watched this job (uses full `abandonMs`). */
  explicitWatched: boolean;
  abandonTimer?: ReturnType<typeof setTimeout>;
  /** The job's folder, once it exists. */
  dir?: string;
  /** Finished video size in bytes, once ready. */
  size?: number;
  finished: boolean;
  expiry?: ReturnType<typeof setTimeout>;
};

class Failure extends Error {}

function looksLikeHtml(head: Uint8Array): boolean {
  const prefix = new TextDecoder().decode(head.subarray(0, 32)).trimStart().toLowerCase();
  return prefix.startsWith("<!doctype") || prefix.startsWith("<html");
}

function declaredLengthOf(response: Response): number | undefined {
  const encoding = response.headers.get("content-encoding")?.trim().toLowerCase();
  if (encoding && encoding !== "identity") return undefined;
  const raw = response.headers.get("content-length")?.trim();
  if (!raw || !/^[1-9]\d*$/.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : undefined;
}

/** Writes a file from a supported network's file servers to `path`, refusing what is not the expected kind or is too big. */
async function fetchTo(
  url: string,
  path: string,
  kind: "photo" | "audio" | "video",
  max: number,
  signal: AbortSignal,
  doFetch: typeof fetch,
  cdn: SupportedNetwork = "tiktok",
  headers?: Record<string, string>,
  onProgress?: (bytes: number, total?: number) => void,
): Promise<void> {
  const response = await openCdnFile(url, signal, doFetch, cdn, headers);
  if (typeof response === "string") throw new Failure(`render: ${kind} ${response.replace("relay: ", "")}`);
  const type = response.headers.get("content-type") ?? "";
  const declared = declaredLengthOf(response);
  if ((declared ?? Number(response.headers.get("content-length"))) > max) {
    response.body?.cancel().catch(() => {});
    throw new Failure(`render: ${kind} too large`);
  }
  const writer = Bun.file(path).writer();
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  let size = 0;
  try {
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      if (size === 0) {
        const wrong =
          kind === "photo"
            ? !isImage(type, chunk)
            : /^text\//i.test(type) || looksLikeHtml(chunk);
        if (wrong) {
          throw new Failure(
            `render: ${kind === "photo" ? "not an image" : kind === "audio" ? "not audio" : "not video"}`,
          );
        }
      }
      size += chunk.byteLength;
      if (size > max) throw new Failure(`render: ${kind} too large`);
      writer.write(chunk);
      onProgress?.(size, declared);
    }
  } catch (error) {
    reader.cancel().catch(() => {});
    throw error;
  } finally {
    await writer.end();
  }
  if (size === 0) throw new Failure(`render: ${kind} empty`);
  if (declared !== undefined && size !== declared) throw new Failure(`render: ${kind} truncated`);
}

type OpenedPipeTrack = {
  head: Uint8Array;
  reader: ReadableStreamDefaultReader<Uint8Array>;
  declared?: number;
  stop: () => void;
  exited?: Promise<number>;
};

/** Reads at least `minBytes` from a stream (or until EOF) so MP4 top-level boxes are inspectable. */
async function readAtLeast(
  head: Uint8Array,
  reader: ReadableStreamDefaultReader<Uint8Array>,
  minBytes: number,
  maxBytes: number,
): Promise<{ head: Uint8Array; eof: boolean }> {
  if (head.byteLength >= minBytes) return { head, eof: false };
  const chunks: Uint8Array[] = head.byteLength > 0 ? [head] : [];
  let total = head.byteLength;
  let eof = false;
  while (total < minBytes) {
    const next = await reader.read();
    if (next.done) {
      eof = true;
      break;
    }
    total += next.value.byteLength;
    if (total > maxBytes) throw new Failure("render: video too large");
    chunks.push(next.value);
  }
  const merged = chunks.length === 1 ? chunks[0] : new Uint8Array(Buffer.concat(chunks));
  return { head: merged, eof };
}

/** Writes an already-opened track (`head` + remaining `reader`) to a local file in tmpfs. */
async function writeOpenedTrackTo(
  track: OpenedPipeTrack,
  path: string,
  kind: "video" | "audio",
  max: number,
  signal: AbortSignal,
  onProgress?: (bytes: number, total?: number) => void,
): Promise<void> {
  if (track.declared !== undefined && track.declared > max) {
    track.stop();
    throw new Failure(`render: ${kind} too large`);
  }
  if (track.head.byteLength > max) {
    track.stop();
    throw new Failure(`render: ${kind} too large`);
  }
  const writer = Bun.file(path).writer();
  let size = track.head.byteLength;
  try {
    if (size > 0) {
      writer.write(track.head);
      onProgress?.(size, track.declared);
    }
    for (;;) {
      const { done, value: chunk } = await track.reader.read();
      if (done) break;
      size += chunk.byteLength;
      if (size > max || (track.declared !== undefined && size > track.declared)) {
        throw new Failure(`render: ${kind} too large`);
      }
      writer.write(chunk);
      onProgress?.(size, track.declared);
    }
    if (track.exited) {
      const code = await track.exited;
      if (signal.aborted) throw new Failure("render: timed out");
      if (code !== 0) throw new Failure(`render: ${kind} failed`);
    }
  } catch (error) {
    track.stop();
    throw error;
  } finally {
    await writer.end();
  }
  if (size === 0) throw new Failure(`render: ${kind} empty`);
  if (track.declared !== undefined && size !== track.declared) throw new Failure(`render: ${kind} truncated`);
}

function transcodeRamBytes(source: Pick<TranscodeSource, "width" | "height">): number {
  const maxSide = Math.max(source.width ?? 0, source.height ?? 0);
  return maxSide > 0 && maxSide <= 1280 ? TRANSCODE_SD_ENCODE_RAM : TRANSCODE_HD_ENCODE_RAM;
}

/** Writes a streamed `Download` (e.g. TikTok mirror relay + yt-dlp fallback) to `path`, enforcing size and exit status. */
async function fetchDownloadTo(
  dl: Download,
  path: string,
  kind: "video" | "audio",
  max: number,
  signal: AbortSignal,
  onProgress?: (bytes: number, total?: number) => void,
): Promise<void> {
  const stop = () => dl.kill();
  if (signal.aborted) {
    stop();
    throw new Failure("render: timed out");
  }
  signal.addEventListener("abort", stop, { once: true });
  let total: number | undefined;
  dl.size?.then(
    (bytes) => {
      if (typeof bytes === "number" && Number.isSafeInteger(bytes) && bytes > 0) total = bytes;
    },
    () => {},
  );
  const writer = Bun.file(path).writer();
  const reader = dl.stdout.getReader();
  let size = 0;
  try {
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      if (size === 0 && looksLikeHtml(chunk)) {
        throw new Failure(kind === "audio" ? "render: not audio" : "render: not video");
      }
      size += chunk.byteLength;
      if (size > max) throw new Failure(`render: ${kind} too large`);
      writer.write(chunk);
      onProgress?.(size, total);
    }
    const code = await dl.exited;
    if (signal.aborted) throw new Failure("render: timed out");
    if (code !== 0) throw new Failure(`render: ${kind} failed`);
  } catch (error) {
    dl.kill();
    reader.cancel().catch(() => {});
    throw error;
  } finally {
    signal.removeEventListener("abort", stop);
    await writer.end();
  }
  if (size === 0) throw new Failure(`render: ${kind} empty`);
}

async function runProbe(ffprobe: string, args: string[], signal?: AbortSignal): Promise<string | null> {
  if (signal?.aborted) return null;
  const proc = Bun.spawn([ffprobe, ...args], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: PROBE_MS,
    killSignal: "SIGKILL",
  });
  const stop = () => proc.kill("SIGKILL");
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const [text, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    if (signal?.aborted || code !== 0) return null;
    return text;
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}

/**
 * The sound's length in seconds and whether it is AAC, read by ffprobe; null
 * when it cannot be read. The length is what decoding gives (every frame's
 * samples over the sample rate), not the file's stated duration: an MP3's
 * counts its encoder delay and padding in FFmpeg 7.1 and not in 8.0 (a 2 s
 * sound read 2.04 s, one frame too many), while decoding drops them in both.
 * A 10-minute MP3 decodes in under half a second.
 */
async function probeSound(
  ffprobe: string,
  path: string,
  signal?: AbortSignal,
): Promise<{ seconds: number; aac: boolean } | null> {
  const text = await runProbe(
    ffprobe,
    [
      "-v", "error", "-protocol_whitelist", "file", "-select_streams", "a:0",
      "-show_entries", "stream=codec_name,sample_rate:frame=nb_samples", "-of", "json", path,
    ],
    signal,
  );
  if (text === null) return null;
  try {
    const data = JSON.parse(text) as {
      streams?: { codec_name?: string; sample_rate?: string }[];
      frames?: { nb_samples?: number }[];
    };
    const samples = (data.frames ?? []).reduce((sum, frame) => sum + (Number(frame.nb_samples) || 0), 0);
    const seconds = samples / Number(data.streams?.[0]?.sample_rate);
    const codec = data.streams?.[0]?.codec_name;
    if (!codec || !(seconds > 0)) return null;
    return { seconds, aac: codec === "aac" };
  } catch {
    return null;
  }
}

/** Runs `tasks` at most `limit` at a time; their results, in order. */
async function inTurns<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, async () => {
      while (next < tasks.length) {
        const index = next++;
        results[index] = await tasks[index]();
      }
    }),
  );
  return results;
}

/** A photo's size in pixels, read by ffprobe; null when it is not a picture ffmpeg can read. */
async function probePhoto(ffprobe: string, path: string, signal?: AbortSignal): Promise<PhotoSize | null> {
  const text = await runProbe(
    ffprobe,
    [
      "-v", "error", "-protocol_whitelist", "file", "-select_streams", "v:0",
      "-show_entries", "stream=width,height", "-of", "json", path,
    ],
    signal,
  );
  if (text === null) return null;
  try {
    const stream = (JSON.parse(text) as { streams?: { width?: number; height?: number }[] }).streams?.[0];
    return stream?.width && stream.height ? { width: stream.width, height: stream.height } : null;
  } catch {
    return null;
  }
}

/** A video container's duration in seconds, read by ffprobe; null when it cannot be read. */
async function probeDuration(ffprobe: string, path: string, signal?: AbortSignal): Promise<number | null> {
  const text = await runProbe(
    ffprobe,
    ["-v", "error", "-protocol_whitelist", "file", "-show_entries", "format=duration", "-of", "json", path],
    signal,
  );
  if (text === null) return null;
  try {
    const seconds = Number((JSON.parse(text) as { format?: { duration?: unknown } }).format?.duration);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  } catch {
    return null;
  }
}

/**
 * Videos made with ffmpeg on demand (TikTok photo-post slideshows and
 * Facebook AV1/VP9 → H.264 transcodes). One render per key (the tunnel's id),
 * shared by every request for it while it lasts. The inputs and output live in
 * the render's own folder: the inputs go as soon as the video is made, and the
 * video once it has been delivered whole, or after `keepMs` if nobody downloads it.
 */
export function createRenderer(options: RendererOptions) {
  const doFetch = options.fetch ?? fetch;
  const log = options.log ?? ((line: string) => console.error(line));
  const maxVideoBytes = options.maxVideoBytes ?? DEFAULT_MAX_VIDEO_BYTES;
  const abandonMs = options.abandonMs ?? DEFAULT_ABANDON_MS;
  const prewarmAbandonMs =
    options.prewarmAbandonMs ?? (abandonMs > 0 ? Math.min(abandonMs, DEFAULT_PREWARM_ABANDON_MS) : 0);
  const jobs = new Map<string, Job>();

  function removeDir(dir?: string) {
    // At once, not later: a deleted video must be gone when this returns (a few files in memory).
    if (!dir) return;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // nothing left to do: the folder is in a tmpfs that a restart empties
    }
  }

  function discard(key: string) {
    const job = jobs.get(key);
    if (!job) return;
    jobs.delete(key);
    clearTimeout(job.expiry);
    clearTimeout(job.abandonTimer);
    removeDir(job.dir);
  }

  /** Keeps at most `maxKept` finished videos (and within `maxKeptBytes` when set): unwatched oldest goes first. */
  function evict(protectKey?: string) {
    const finished = [...jobs].filter(([, job]) => job.finished);
    let count = finished.length;
    let bytes = finished.reduce((sum, [, job]) => sum + (job.size ?? 0), 0);
    for (const [key, job] of finished) {
      const overCount = count > options.maxKept;
      const overBytes = options.maxKeptBytes !== undefined && count > 1 && bytes > options.maxKeptBytes;
      if (!overCount && !overBytes) break;
      // Never delete a finished video while a client is actively downloading it,
      // nor the video that just finished (whose client is about to start downloading).
      if (key === protectKey || job.watchers > 0) continue;
      discard(key);
      count -= 1;
      bytes -= job.size ?? 0;
    }
  }

  /** Shares the total thread budget dynamically across concurrent encodes so solo jobs get full speed and parallel jobs stay lean. */
  function threadsForEncode(): number {
    const slideshowActive = options.slots.active?.() ?? 1;
    const transcodeActive =
      options.transcodeSlots && options.transcodeSlots !== options.slots ? (options.transcodeSlots.active?.() ?? 0) : 0;
    const active = Math.max(1, slideshowActive + transcodeActive);
    return Math.max(1, Math.floor(options.threads / active));
  }

  /** Runs CPU-heavy ffmpeg at lowest scheduling priority (`nice -n 19`) so Caddy, web, DNS and resolves stay instant. */
  async function runFfmpeg(
    args: string[],
    controller: AbortController,
    isTimedOut: () => boolean,
    isAbandoned: () => boolean,
    onLine: (line: string) => void = () => {},
  ) {
    if (controller.signal.aborted) {
      throw new Failure(isTimedOut() ? "render: timed out" : isAbandoned() ? "render: abandoned" : "render: failed");
    }
    const command = options.nice ? [options.nice, "-n", "19", options.ffmpeg, ...args] : [options.ffmpeg, ...args];
    const proc = Bun.spawn(command, { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
    const stop = () => proc.kill("SIGKILL");
    controller.signal.addEventListener("abort", stop, { once: true });
    let pending = "";
    const decoder = new TextDecoder();
    const progress = (proc.stdout as ReadableStream<Uint8Array>).getReader();
    for (;;) {
      const { done, value: chunk } = await progress.read();
      if (done) break;
      pending += decoder.decode(chunk, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) onLine(line.trim());
    }
    const tail = (pending + decoder.decode()).trim();
    if (tail) onLine(tail);
    const code = await proc.exited;
    controller.signal.removeEventListener("abort", stop);
    if (isTimedOut()) throw new Failure("render: timed out");
    if (isAbandoned()) throw new Failure("render: abandoned");
    if (code !== 0) throw new Failure("render: ffmpeg failed");
  }

  async function render(job: Job, source: SlideshowSource): Promise<RenderOutcome> {
    const controller = job.controller;
    const staged = Boolean(options.fetchSlots);
    if (staged && options.slots.hasRoom && !options.slots.hasRoom()) {
      return { ok: false, reason: "render: busy" };
    }
    let releaseFetch: (() => void) | null = null;
    let releaseEncode: (() => void) | null = null;
    let releaseEncodeRam: (() => void) | null = null;
    const freeFetch = () => {
      if (!releaseFetch) return;
      const done = releaseFetch;
      releaseFetch = null;
      done();
    };
    const freeEncode = () => {
      if (!releaseEncode) return;
      const done = releaseEncode;
      releaseEncode = null;
      done();
    };
    const freeEncodeRam = () => {
      if (!releaseEncodeRam) return;
      const done = releaseEncodeRam;
      releaseEncodeRam = null;
      done();
    };

    if (staged) {
      releaseFetch = await options.fetchSlots!.acquire(options.slotWaitMs, controller.signal);
      if (!releaseFetch) return { ok: false, reason: job.abandoned ? "render: abandoned" : "render: busy" };
    } else {
      releaseEncode = await options.slots.acquire(options.slotWaitMs, controller.signal);
      if (!releaseEncode) return { ok: false, reason: job.abandoned ? "render: abandoned" : "render: busy" };
    }

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, options.maxMs);
    try {
      if (job.abandoned) throw new Failure("render: abandoned");
      job.dir = await mkdtemp(join(options.tmpDir, "slideshow-"));
      const dir = job.dir;
      const photos = source.photos.map((photo, n) => join(dir, `photo-${n + 1}.${photo.ext.replace(/[^a-z0-9]/gi, "") || "jpg"}`));
      const audio = source.audio ? join(dir, "sound") : undefined;
      const tasks = [
        ...source.photos.map((photo, n) => () => fetchTo(photo.url, photos[n], "photo", options.maxPhotoBytes, controller.signal, doFetch)),
        ...(source.audio && audio ? [() => fetchTo(source.audio as string, audio, "audio", options.maxAudioBytes, controller.signal, doFetch)] : []),
      ];
      let fetched = 0;
      let next = 0;
      // The first failed download stops the others: the video cannot be made without it.
      let failure: unknown;
      await Promise.all(
        Array.from({ length: Math.min(PARALLEL_DOWNLOADS, tasks.length) }, async () => {
          while (next < tasks.length && failure === undefined) {
            const task = tasks[next++];
            try {
              await task();
            } catch (error) {
              failure ??= error;
              controller.abort();
              return;
            }
            fetched += 1;
            job.progress = 0.1 * (fetched / tasks.length);
          }
        }),
      );
      if (failure !== undefined) throw failure;

      // Read JPEG/PNG/WebP dimensions in pure TS (0 spawned processes); fall back
      // to ffprobe only for unrecognized formats (HEIC, exotic containers, mocks).
      const fastSizes = await Promise.all(photos.map((photo) => readImageSize(photo)));
      const needProbeIndexes: number[] = [];
      for (let i = 0; i < fastSizes.length; i += 1) {
        if (fastSizes[i] === null) needProbeIndexes.push(i);
      }
      const [sound, probedSizes] = await Promise.all([
        audio ? probeSound(options.ffprobe, audio, controller.signal) : Promise.resolve(null),
        needProbeIndexes.length > 0
          ? inTurns(
              needProbeIndexes.map((idx) => () => probePhoto(options.ffprobe, photos[idx], controller.signal)),
              audio ? PARALLEL_PROBES - 1 : PARALLEL_PROBES,
            )
          : Promise.resolve([]),
      ]);
      const sizes: (PhotoSize | null)[] = [...fastSizes];
      needProbeIndexes.forEach((idx, pos) => {
        sizes[idx] = probedSizes[pos] ?? null;
      });
      // Network I/O and probing are complete: release fetch slot before waiting on CPU encode.
      freeFetch();

      if (timedOut) throw new Failure("render: timed out");
      if (job.abandoned) throw new Failure("render: abandoned");
      if (audio && !sound) throw new Failure("render: audio unreadable");
      if (sizes.some((size) => size === null)) throw new Failure("render: photo unreadable");
      const seconds = videoSeconds(sound?.seconds, photos.length);
      if (seconds > MAX_VIDEO_SECONDS) throw new Failure("render: too long");

      const plan = planSlideshow(seconds, photos.length);
      // The video takes the photos' own shape, up to 1080p: no black bars.
      const layout = planLayout(sizes as PhotoSize[]);
      const output = join(dir, "video.mp4");
      const soundFile = audio && sound ? { path: audio, aac: sound.aac } : undefined;

      if (!releaseEncode) {
        releaseEncode = await options.slots.acquire(options.slotWaitMs, controller.signal);
        if (!releaseEncode) {
          throw new Failure(timedOut ? "render: timed out" : job.abandoned ? "render: abandoned" : "render: busy");
        }
      }
      if (options.encodeBudget) {
        releaseEncodeRam = options.encodeBudget.acquire
          ? await options.encodeBudget.acquire(SLIDESHOW_ENCODE_RAM, options.slotWaitMs, controller.signal)
          : options.encodeBudget.tryReserve(SLIDESHOW_ENCODE_RAM);
        if (!releaseEncodeRam) {
          throw new Failure(timedOut ? "render: timed out" : job.abandoned ? "render: abandoned" : "render: busy");
        }
      }
      if (timedOut) throw new Failure("render: timed out");
      if (job.abandoned) throw new Failure("render: abandoned");

      const ffmpeg = (args: string[], onFrame: (frame: number) => void = () => {}) =>
        runFfmpeg(args, controller, () => timedOut, () => job.abandoned, (line) => {
          const frame = /^frame=(\d+)/.exec(line);
          if (frame) onFrame(Number(frame[1]));
        });

      const passes = planPasses(plan, options.photosPerPass ?? PHOTOS_PER_PASS);
      const compactPasses = passes.map((pass) => planCompactSlideshow(pass.plan));
      const useCompact = compactPasses.some((c) => c.expandable);
      let completedCompact = false;

      if (useCompact) {
        // Encode only 1 frame per still hold + slide frames, expand holds with
        // zero-loss H.264 P-skip slices, then wrap into +faststart MP4 with -c:v copy.
        // Lock thread count once for all passes of this job so libx264 emits byte-identical
        // SPS/PPS across passes even if another user joins mid-slideshow.
        const passThreads = threadsForEncode();
        const reachedCompact = (frames: number) => {
          job.progress = Math.max(job.progress, 0.1 + 0.85 * Math.min(1, frames / plan.frames));
        };
        const videoH264 = join(dir, "video.h264");
        const expandState = createExpandState();
        let made = 0;
        let expandedOk = true;
        for (let n = 0; n < passes.length; n += 1) {
          const pass = passes[n];
          const compact = compactPasses[n];
          const passH264 = join(dir, `pass-${n + 1}.h264`);
          const args = compactSlideshowArgs(
            pass.plan,
            { ...layout, fit: pass.photos.map((photo) => layout.fit[photo]) },
            { photos: pass.photos.map((photo) => photos[photo]), output: passH264 },
            { threads: passThreads },
          );
          await ffmpeg(args, (frame) => {
            const share = Math.min(1, frame / Math.max(1, compact.frames));
            reachedCompact(made + share * pass.plan.frames);
          });
          const rawPass = await Bun.file(passH264).bytes();
          await rm(passH264, { force: true });
          const expanded = expandH264Holds(rawPass, compact.holdCounts, {
            expectedCompactFrames: compact.frames,
            keyint: SLIDESHOW_KEYINT,
            state: expandState,
          });
          if (!expanded) {
            log(`ytdlp: compact slideshow fallback: ${expandState.failReason ?? "incompatible"}`);
            expandedOk = false;
            break;
          }
          await appendFile(videoH264, expanded);
          made += pass.plan.frames;
          reachedCompact(made);
        }
        if (expandedOk) {
          await ffmpeg(muxSlideshowArgs({ video: videoH264, audio: soundFile, output }));
          await rm(videoH264, { force: true });
          completedCompact = true;
        } else {
          await rm(videoH264, { force: true });
        }
      }

      if (!completedCompact) {
        // Fallback for rapid-fire 1-frame-per-photo slideshows (no holds to skip) or
        // unexpected encoder SPS/PPS: full-frame encode with optional multi-pass join.
        const reached = (frames: number) => {
          job.progress = Math.max(job.progress, 0.1 + 0.9 * Math.min(1, frames / plan.frames));
        };
        if (passes.length === 1) {
          await ffmpeg(
            slideshowArgs(plan, layout, { photos, audio: soundFile, output }, { threads: threadsForEncode() }),
            reached,
          );
        } else {
          const names: string[] = [];
          const fallbackThreads = threadsForEncode();
          let made = 0;
          for (const pass of passes) {
            const name = `pass-${names.length + 1}.mp4`;
            const args = slideshowArgs(
              pass.plan,
              { ...layout, fit: pass.photos.map((photo) => layout.fit[photo]) },
              { photos: pass.photos.map((photo) => photos[photo]), output: join(dir, name) },
              { threads: fallbackThreads },
            );
            await ffmpeg(args, (frame) => reached(made + frame));
            made += pass.plan.frames;
            names.push(name);
          }
          const list = join(dir, "passes.ffconcat");
          await Bun.write(list, joinList(names));
          await ffmpeg(joinArgs({ list, audio: soundFile, output }));
          await Promise.all([list, ...names.map((name) => join(dir, name))].map((path) => rm(path, { force: true })));
        }
      }

      await Promise.all([...photos, ...(audio ? [audio] : [])].map((path) => rm(path, { force: true })));
      const { size } = await stat(output);
      if (!(size > 0)) throw new Failure("render: ffmpeg failed");
      job.progress = 1;
      return { ok: true, path: output, size };
    } catch (error) {
      const reason = timedOut
        ? "render: timed out"
        : job.abandoned
          ? "render: abandoned"
          : error instanceof Failure
            ? error.message
            : "render: failed";
      return { ok: false, reason };
    } finally {
      clearTimeout(timer);
      freeFetch();
      freeEncodeRam();
      freeEncode();
    }
  }

  async function transcode(job: Job, source: TranscodeSource): Promise<RenderOutcome> {
    if (source.duration && source.duration > MAX_TRANSCODE_SECONDS) {
      return { ok: false, reason: "render: too long" };
    }
    const controller = job.controller;
    const encodeSlots = options.transcodeSlots ?? options.slots;
    const hasDuration = Boolean(source.duration && source.duration > 0);
    const hasSeparateAudio = source.kind === "download" ? Boolean(source.audioDownload) : Boolean(source.audioUrl);
    // Stream DASH video + audio directly into ffmpeg via pipes whenever duration is
    // already known: saves 100% of input tmpfs RAM (3–64 MiB per concurrent user)
    // and overlaps network transfer with decode/encode. Non-faststart MP4s
    // (`mdat` before `moov`) transparently fall back to staged files.
    const tryPipeFirst = hasDuration && hasSeparateAudio;
    const staged = Boolean(options.fetchSlots) && !tryPipeFirst;
    if (staged && encodeSlots.hasRoom && !encodeSlots.hasRoom()) {
      return { ok: false, reason: "render: busy" };
    }

    let releaseFetch: (() => void) | null = null;
    let releaseEncode: (() => void) | null = null;
    let releaseEncodeRam: (() => void) | null = null;
    let releaseStage: (() => void) | null = null;
    const freeFetch = () => {
      if (!releaseFetch) return;
      const done = releaseFetch;
      releaseFetch = null;
      done();
    };
    const freeEncode = () => {
      if (!releaseEncode) return;
      const done = releaseEncode;
      releaseEncode = null;
      done();
    };
    const freeEncodeRam = () => {
      if (!releaseEncodeRam) return;
      const done = releaseEncodeRam;
      releaseEncodeRam = null;
      done();
    };
    const freeStage = () => {
      if (!releaseStage) return;
      const done = releaseStage;
      releaseStage = null;
      done();
    };

    const acquireEncodeSlotAndRam = async () => {
      if (!releaseEncode) {
        releaseEncode = await encodeSlots.acquire(options.slotWaitMs, controller.signal);
        if (!releaseEncode) {
          throw new Failure(timedOut ? "render: timed out" : job.abandoned ? "render: abandoned" : "render: busy");
        }
      }
      if (options.encodeBudget && !releaseEncodeRam) {
        const ramBytes = transcodeRamBytes(source);
        releaseEncodeRam = options.encodeBudget.acquire
          ? await options.encodeBudget.acquire(ramBytes, options.slotWaitMs, controller.signal)
          : options.encodeBudget.tryReserve(ramBytes);
        if (!releaseEncodeRam) {
          throw new Failure(timedOut ? "render: timed out" : job.abandoned ? "render: abandoned" : "render: busy");
        }
      }
    };

    const reserveStageBytes = async (estimatedBytes?: number) => {
      if (!options.stageBudget || releaseStage) return;
      const reserve =
        estimatedBytes !== undefined && estimatedBytes > 0
          ? Math.min(maxVideoBytes, Math.ceil(estimatedBytes * 1.05) + 256 * 1024)
          : Math.min(maxVideoBytes, 16 << 20);
      releaseStage = options.stageBudget.acquire
        ? await options.stageBudget.acquire(reserve, options.slotWaitMs, controller.signal)
        : options.stageBudget.tryReserve(reserve);
      if (!releaseStage) {
        throw new Failure(timedOut ? "render: timed out" : job.abandoned ? "render: abandoned" : "render: busy");
      }
    };

    if (staged) {
      releaseFetch = await options.fetchSlots!.acquire(options.slotWaitMs, controller.signal);
      if (!releaseFetch) return { ok: false, reason: job.abandoned ? "render: abandoned" : "render: busy" };
    } else {
      releaseEncode = await encodeSlots.acquire(options.slotWaitMs, controller.signal);
      if (!releaseEncode) return { ok: false, reason: job.abandoned ? "render: abandoned" : "render: busy" };
    }

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, options.maxMs);
    try {
      if (job.abandoned) throw new Failure("render: abandoned");

      // Acquire RAM encode budget before opening piped CDN connections so queued
      // jobs never hold idle HTTP streams open while waiting for RAM headroom.
      if (tryPipeFirst) {
        await acquireEncodeSlotAndRam();
        if (timedOut) throw new Failure("render: timed out");
        if (job.abandoned) throw new Failure("render: abandoned");

        const openCdnTrack = async (
          url: string,
          kind: "video" | "audio",
          max: number,
          cdn: SupportedNetwork,
          headers?: Record<string, string>,
        ): Promise<OpenedPipeTrack> => {
          const response = await openCdnFile(url, controller.signal, doFetch, cdn, headers);
          if (typeof response === "string") throw new Failure(`render: ${kind} ${response.replace("relay: ", "")}`);
          const type = response.headers.get("content-type") ?? "";
          const declared = declaredLengthOf(response);
          if ((declared ?? Number(response.headers.get("content-length"))) > max) {
            response.body?.cancel().catch(() => {});
            throw new Failure(`render: ${kind} too large`);
          }
          const reader = (response.body as ReadableStream<Uint8Array>).getReader();
          const stop = () => {
            reader.cancel().catch(() => {});
          };
          const first = await reader.read();
          if (first.done || !first.value?.byteLength) {
            stop();
            throw new Failure(`render: ${kind} empty`);
          }
          if (/^text\//i.test(type) || looksLikeHtml(first.value)) {
            stop();
            throw new Failure(kind === "audio" ? "render: not audio" : "render: not video");
          }
          const { head } = await readAtLeast(first.value, reader, 64, max);
          if (head.byteLength > max || (declared !== undefined && head.byteLength > declared)) {
            stop();
            throw new Failure(`render: ${kind} too large`);
          }
          return { head, reader, declared, stop };
        };

        const openDownloadTrack = async (
          dl: Download,
          kind: "video" | "audio",
          max: number,
        ): Promise<OpenedPipeTrack> => {
          const stopDl = () => dl.kill();
          if (controller.signal.aborted) {
            stopDl();
            throw new Failure(timedOut ? "render: timed out" : "render: abandoned");
          }
          controller.signal.addEventListener("abort", stopDl, { once: true });
          const reader = dl.stdout.getReader();
          let declared: number | undefined;
          dl.size?.then(
            (bytes) => {
              if (typeof bytes === "number" && Number.isSafeInteger(bytes) && bytes > 0) declared = bytes;
            },
            () => {},
          );
          const stop = () => {
            controller.signal.removeEventListener("abort", stopDl);
            dl.kill();
            reader.cancel().catch(() => {});
          };
          try {
            const first = await reader.read();
            if (first.done || !first.value?.byteLength) {
              const code = await dl.exited;
              stop();
              if (controller.signal.aborted) throw new Failure(timedOut ? "render: timed out" : "render: abandoned");
              throw new Failure(code !== 0 ? `render: ${kind} failed` : `render: ${kind} empty`);
            }
            if (looksLikeHtml(first.value)) {
              stop();
              throw new Failure(kind === "audio" ? "render: not audio" : "render: not video");
            }
            const { head } = await readAtLeast(first.value, reader, 64, max);
            if (head.byteLength > max) {
              stop();
              throw new Failure(`render: ${kind} too large`);
            }
            return {
              head,
              reader,
              declared,
              stop,
              exited: dl.exited.finally(() => controller.signal.removeEventListener("abort", stopDl)),
            };
          } catch (error) {
            stop();
            throw error;
          }
        };

        const openedTracks: OpenedPipeTrack[] = [];
        const trackOpen = async (p: Promise<OpenedPipeTrack>): Promise<OpenedPipeTrack> => {
          const track = await p;
          openedTracks.push(track);
          return track;
        };
        let videoTrack: OpenedPipeTrack;
        let audioTrack: OpenedPipeTrack;
        try {
          if (source.kind === "download") {
            [videoTrack, audioTrack] = await Promise.all([
              trackOpen(openDownloadTrack(source.download(), "video", maxVideoBytes)),
              trackOpen(openDownloadTrack(source.audioDownload!(), "audio", options.maxAudioBytes)),
            ]);
          } else {
            const cdn = source.cdn ?? "facebook";
            [videoTrack, audioTrack] = await Promise.all([
              trackOpen(openCdnTrack(source.videoUrl, "video", maxVideoBytes, cdn, source.headers)),
              trackOpen(openCdnTrack(source.audioUrl!, "audio", options.maxAudioBytes, cdn, source.headers)),
            ]);
          }
        } catch (error) {
          for (const track of openedTracks) track.stop();
          throw error;
        }

        if (timedOut || job.abandoned) {
          videoTrack.stop();
          audioTrack.stop();
          throw new Failure(timedOut ? "render: timed out" : "render: abandoned");
        }

        const seconds = source.duration!;
        job.dir = await mkdtemp(join(options.tmpDir, "transcode-"));
        const dir = job.dir;
        const output = join(dir, "video.mp4");

        if (isPipeStreamableMp4(videoTrack.head) && isPipeStreamableMp4(audioTrack.head)) {
          // Zero-staging direct pipe transcode: video -> pipe:0, audio -> pipe:3, progress -> pipe:1.
          const args = transcodeArgs(
            { video: "pipe:0", audio: "pipe:3", output },
            {
              threads: threadsForEncode(),
              copyAudio: source.copyAudio,
              evenDimensions: source.evenDimensions,
              duration: seconds,
              vcodec: source.vcodec,
              inputProtocol: "pipe",
            },
          );
          let proc: ChildProcess;
          try {
            const command = options.nice ?? options.ffmpeg;
            const spawnArgs = options.nice ? ["-n", "19", options.ffmpeg, ...args] : args;
            proc = spawn(command, spawnArgs, { stdio: ["pipe", "pipe", "ignore", "pipe"] });
          } catch {
            videoTrack.stop();
            audioTrack.stop();
            throw new Failure("render: ffmpeg failed");
          }

          const stdin = proc.stdin;
          const progressOut = proc.stdout;
          const audioPipe = proc.stdio[3] as Writable | null;
          if (!stdin || !progressOut || !audioPipe) {
            videoTrack.stop();
            audioTrack.stop();
            try {
              proc.kill("SIGKILL");
            } catch {
              // already gone
            }
            throw new Failure("render: ffmpeg failed");
          }
          stdin.on("error", () => {});
          audioPipe.on("error", () => {});
          progressOut.on("error", () => {});

          let pumpReason: string | undefined;
          const stopAll = (why?: string) => {
            if (why && !pumpReason) pumpReason = why;
            videoTrack.stop();
            audioTrack.stop();
            try {
              stdin.destroy();
              audioPipe.destroy();
              progressOut.destroy();
              proc.kill("SIGKILL");
            } catch {
              // already gone
            }
          };
          const onAbort = () => stopAll();
          if (controller.signal.aborted) onAbort();
          else controller.signal.addEventListener("abort", onAbort, { once: true });

          let pendingProgress = "";
          progressOut.setEncoding("utf8");
          progressOut.on("data", (chunk: string) => {
            pendingProgress += chunk;
            const lines = pendingProgress.split("\n");
            pendingProgress = lines.pop() ?? "";
            for (const line of lines) {
              const outTimeUs = /^out_time_us=(\d+)/.exec(line.trim());
              if (outTimeUs) {
                const outSeconds = Number(outTimeUs[1]) / 1_000_000;
                job.progress = Math.max(job.progress, 0.05 + 0.94 * Math.min(1, outSeconds / seconds));
              }
            }
          });

          let procExited = false;
          const procClosed = new Promise<number | null>((resolve) => {
            proc.once("close", (code) => {
              procExited = true;
              videoTrack.stop();
              audioTrack.stop();
              resolve(code);
            });
            proc.once("error", () => {
              procExited = true;
              videoTrack.stop();
              audioTrack.stop();
              resolve(null);
            });
          });

          job.progress = Math.max(job.progress, 0.05);
          const pumpPipe = async (track: OpenedPipeTrack, sink: Writable, kind: "video" | "audio", max: number): Promise<boolean> => {
            let trackBytes = track.head.byteLength;
            if (trackBytes > max) {
              stopAll(`render: ${kind} too large`);
              return false;
            }
            if (sink.destroyed || sink.writableEnded) return false;
            if (!sink.write(track.head) && !(await waitForDrain(sink))) return false;
            try {
              for (;;) {
                const next = await track.reader.read();
                if (next.done) {
                  if (track.declared !== undefined && trackBytes !== track.declared) {
                    stopAll(`render: ${kind} truncated`);
                    return false;
                  }
                  if (track.exited) {
                    const code = await track.exited;
                    if (code !== 0) {
                      stopAll(`render: ${kind} failed`);
                      return false;
                    }
                  }
                  if (!sink.destroyed && !sink.writableEnded) sink.end();
                  return true;
                }
                trackBytes += next.value.byteLength;
                if (trackBytes > max || (track.declared !== undefined && trackBytes > track.declared)) {
                  stopAll(`render: ${kind} too large`);
                  return false;
                }
                if (sink.destroyed || sink.writableEnded) return false;
                if (!sink.write(next.value) && !(await waitForDrain(sink))) return false;
              }
            } catch {
              if (!procExited) stopAll(`render: ${kind} failed`);
              return false;
            }
          };

          const [exitCode, [videoOk, audioOk]] = await Promise.all([
            procClosed,
            Promise.all([
              pumpPipe(videoTrack, stdin, "video", maxVideoBytes),
              pumpPipe(audioTrack, audioPipe, "audio", options.maxAudioBytes),
            ]),
          ]);
          controller.signal.removeEventListener("abort", onAbort);

          if (timedOut) throw new Failure("render: timed out");
          if (job.abandoned) throw new Failure("render: abandoned");
          if (pumpReason) throw new Failure(pumpReason);
          if (exitCode !== 0 || !videoOk || !audioOk) throw new Failure("render: ffmpeg failed");

          const { size } = await stat(output);
          if (!(size > 0)) throw new Failure("render: ffmpeg failed");
          job.progress = 1;
          return { ok: true, path: output, size };
        }

        // Non-faststart MP4 (`mdat` before `moov`): fall back to staged local files using the already-open streams.
        const videoPath = join(dir, "source.mp4");
        const audioPath = join(dir, "audio.m4a");
        const estBytes =
          videoTrack.declared !== undefined || audioTrack.declared !== undefined
            ? (videoTrack.declared ?? 0) + (audioTrack.declared ?? 0)
            : undefined;
        try {
          await reserveStageBytes(estBytes);
        } catch (error) {
          videoTrack.stop();
          audioTrack.stop();
          throw error;
        }
        await Promise.all([
          writeOpenedTrackTo(videoTrack, videoPath, "video", maxVideoBytes, controller.signal),
          writeOpenedTrackTo(audioTrack, audioPath, "audio", options.maxAudioBytes, controller.signal),
        ]);
        job.progress = Math.max(job.progress, 0.1);
        const args = transcodeArgs(
          { video: videoPath, audio: audioPath, output },
          {
            threads: threadsForEncode(),
            copyAudio: source.copyAudio,
            evenDimensions: source.evenDimensions,
            duration: seconds,
            vcodec: source.vcodec,
          },
        );
        await runFfmpeg(args, controller, () => timedOut, () => job.abandoned, (line) => {
          const outTimeUs = /^out_time_us=(\d+)/.exec(line);
          if (outTimeUs) {
            const outSeconds = Number(outTimeUs[1]) / 1_000_000;
            job.progress = Math.max(job.progress, 0.1 + 0.89 * Math.min(1, outSeconds / seconds));
          }
        });
        await Promise.all([videoPath, audioPath].map((path) => rm(path, { force: true })));
        freeStage();
        const { size } = await stat(output);
        if (!(size > 0)) throw new Failure("render: ffmpeg failed");
        job.progress = 1;
        return { ok: true, path: output, size };
      }

      // Staged transcode path (progressive single-track video or unknown duration needing ffprobe).
      job.dir = await mkdtemp(join(options.tmpDir, "transcode-"));
      const dir = job.dir;
      const videoPath = join(dir, "source.mp4");
      let audioPath: string | undefined;
      if (source.kind === "download") {
        await reserveStageBytes();
        audioPath = source.audioDownload ? join(dir, "audio.m4a") : undefined;
        const tasks = [
          () =>
            fetchDownloadTo(source.download(), videoPath, "video", maxVideoBytes, controller.signal, (bytes, total) => {
              if (total && total > 0) job.progress = Math.max(job.progress, 0.09 * Math.min(1, bytes / total));
            }),
          ...(source.audioDownload && audioPath
            ? [() => fetchDownloadTo(source.audioDownload!(), audioPath as string, "audio", options.maxAudioBytes, controller.signal)]
            : []),
        ];
        let fetched = 0;
        let failure: unknown;
        await Promise.all(
          tasks.map(async (task) => {
            try {
              await task();
            } catch (error) {
              failure ??= error;
              controller.abort();
              return;
            }
            fetched += 1;
            job.progress = Math.max(job.progress, 0.1 * (fetched / tasks.length));
          }),
        );
        if (failure !== undefined) throw failure;
      } else {
        const cdn = source.cdn ?? "facebook";
        audioPath = source.audioUrl ? join(dir, "audio.m4a") : undefined;
        // Open CDN stream(s) first so stageBudget reserves actual declared bytes instead of a flat 48 MiB.
        const openForStage = async (url: string, kind: "video" | "audio", max: number): Promise<OpenedPipeTrack> => {
          const response = await openCdnFile(url, controller.signal, doFetch, cdn, source.headers);
          if (typeof response === "string") throw new Failure(`render: ${kind} ${response.replace("relay: ", "")}`);
          const type = response.headers.get("content-type") ?? "";
          const declared = declaredLengthOf(response);
          if ((declared ?? Number(response.headers.get("content-length"))) > max) {
            response.body?.cancel().catch(() => {});
            throw new Failure(`render: ${kind} too large`);
          }
          const reader = (response.body as ReadableStream<Uint8Array>).getReader();
          const stop = () => {
            reader.cancel().catch(() => {});
          };
          const first = await reader.read();
          if (first.done || !first.value?.byteLength) {
            stop();
            throw new Failure(`render: ${kind} empty`);
          }
          if (/^text\//i.test(type) || looksLikeHtml(first.value)) {
            stop();
            throw new Failure(kind === "audio" ? "render: not audio" : "render: not video");
          }
          if (first.value.byteLength > max || (declared !== undefined && first.value.byteLength > declared)) {
            stop();
            throw new Failure(`render: ${kind} too large`);
          }
          return { head: first.value, reader, declared, stop };
        };

        const openedTracks: OpenedPipeTrack[] = [];
        const trackOpen = async (p: Promise<OpenedPipeTrack>): Promise<OpenedPipeTrack> => {
          const track = await p;
          openedTracks.push(track);
          return track;
        };
        let videoTrack: OpenedPipeTrack;
        let audioTrack: OpenedPipeTrack | undefined;
        try {
          if (source.audioUrl && audioPath) {
            [videoTrack, audioTrack] = await Promise.all([
              trackOpen(openForStage(source.videoUrl, "video", maxVideoBytes)),
              trackOpen(openForStage(source.audioUrl, "audio", options.maxAudioBytes)),
            ]);
          } else {
            videoTrack = await trackOpen(openForStage(source.videoUrl, "video", maxVideoBytes));
          }
        } catch (error) {
          for (const track of openedTracks) track.stop();
          throw error;
        }
        const estBytes =
          videoTrack.declared !== undefined || audioTrack?.declared !== undefined
            ? (videoTrack.declared ?? 0) + (audioTrack?.declared ?? 0)
            : undefined;
        try {
          await reserveStageBytes(estBytes);
        } catch (error) {
          videoTrack.stop();
          audioTrack?.stop();
          throw error;
        }

        const tasks = [
          () =>
            writeOpenedTrackTo(videoTrack!, videoPath, "video", maxVideoBytes, controller.signal, (bytes, total) => {
              if (total && total > 0) job.progress = Math.max(job.progress, 0.09 * Math.min(1, bytes / total));
            }),
          ...(audioTrack && audioPath
            ? [() => writeOpenedTrackTo(audioTrack!, audioPath as string, "audio", options.maxAudioBytes, controller.signal)]
            : []),
        ];
        let fetched = 0;
        let failure: unknown;
        await Promise.all(
          tasks.map(async (task) => {
            try {
              await task();
            } catch (error) {
              failure ??= error;
              controller.abort();
              return;
            }
            fetched += 1;
            job.progress = Math.max(job.progress, 0.1 * (fetched / tasks.length));
          }),
        );
        if (failure !== undefined) throw failure;
      }

      // Skip ffprobe (~385 ms) when yt-dlp already reported the video's duration.
      const seconds =
        source.duration && source.duration > 0
          ? source.duration
          : await probeDuration(options.ffprobe, videoPath, controller.signal);
      // Downloads and probing are done: release fetch slot before waiting on CPU encode.
      freeFetch();

      if (timedOut) throw new Failure("render: timed out");
      if (job.abandoned) throw new Failure("render: abandoned");
      if (seconds === null) throw new Failure("render: video unreadable");
      if (seconds > MAX_TRANSCODE_SECONDS) throw new Failure("render: too long");

      await acquireEncodeSlotAndRam();
      if (timedOut) throw new Failure("render: timed out");
      if (job.abandoned) throw new Failure("render: abandoned");

      const output = join(dir, "video.mp4");
      const args = transcodeArgs(
        { video: videoPath, audio: audioPath, output },
        {
          threads: threadsForEncode(),
          copyAudio: source.copyAudio,
          evenDimensions: source.evenDimensions,
          duration: seconds,
          vcodec: source.vcodec,
        },
      );
      await runFfmpeg(args, controller, () => timedOut, () => job.abandoned, (line) => {
        const outTimeUs = /^out_time_us=(\d+)/.exec(line);
        if (outTimeUs) {
          const outSeconds = Number(outTimeUs[1]) / 1_000_000;
          job.progress = Math.max(job.progress, 0.1 + 0.89 * Math.min(1, outSeconds / seconds));
        }
      });

      await Promise.all([videoPath, ...(audioPath ? [audioPath] : [])].map((path) => rm(path, { force: true })));
      freeStage();
      const { size } = await stat(output);
      if (!(size > 0)) throw new Failure("render: ffmpeg failed");
      job.progress = 1;
      return { ok: true, path: output, size };
    } catch (error) {
      const reason = timedOut
        ? "render: timed out"
        : job.abandoned
          ? "render: abandoned"
          : error instanceof Failure
            ? error.message
            : "render: failed";
      return { ok: false, reason };
    } finally {
      clearTimeout(timer);
      freeFetch();
      freeStage();
      freeEncodeRam();
      freeEncode();
    }
  }

  async function mux(job: Job, source: MuxSource): Promise<RenderOutcome> {
    const controller = job.controller;
    const muxSlots = options.muxSlots ?? options.slots;
    const release = await muxSlots.acquire(options.slotWaitMs, controller.signal);
    if (!release) return { ok: false, reason: job.abandoned ? "render: abandoned" : "render: busy" };
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, options.maxMs);
    let releaseBudget: (() => void) | null = null;
    const freeBudget = () => {
      if (!releaseBudget) return;
      const done = releaseBudget;
      releaseBudget = null;
      done();
    };
    try {
      if (job.abandoned) throw new Failure("render: abandoned");
      const maxMuxBytes = options.maxMuxBytes ?? MAX_MUX_BYTES;
      const cdn = source.cdn ?? "tiktok";
      const connectMs = cdn === "tiktok" ? Math.min(10_000, options.maxMs) : undefined;

      const ensureDir = async () => {
        if (!job.dir) job.dir = await mkdtemp(join(options.tmpDir, "mux-"));
        return job.dir;
      };

      const runFallback = async (): Promise<RenderOutcome> => {
        if (!source.fallback) throw new Failure("render: video failed");
        freeBudget();
        const budgetLimit = options.muxBudget?.limit?.();
        const fallbackMax = budgetLimit !== undefined ? Math.min(maxMuxBytes, budgetLimit) : maxMuxBytes;
        if (options.muxBudget) {
          const reserve = Math.min(32 << 20, fallbackMax);
          releaseBudget = options.muxBudget.acquire
            ? await options.muxBudget.acquire(reserve, options.slotWaitMs, controller.signal)
            : options.muxBudget.tryReserve(reserve);
          if (!releaseBudget) {
            throw new Failure(job.abandoned ? "render: abandoned" : timedOut ? "render: timed out" : "render: busy");
          }
        }
        const dir = await ensureDir();
        const output = join(dir, "video.mp4");
        await rm(output, { force: true });
        await fetchDownloadTo(source.fallback(), output, "video", fallbackMax, controller.signal, (bytes, total) => {
          if (total && total > 0) {
            job.progress = Math.max(job.progress, Math.min(0.98, 0.02 + 0.96 * (bytes / total)));
          } else {
            job.progress = Math.max(job.progress, Math.min(0.9, 0.05 + 0.85 * (1 - Math.exp(-bytes / (10 << 20)))));
          }
        });
        if (timedOut) throw new Failure("render: timed out");
        if (job.abandoned) throw new Failure("render: abandoned");
        const { size } = await stat(output);
        if (!(size > 0)) throw new Failure("render: video empty");
        job.progress = 1;
        return { ok: true, path: output, size };
      };

      const dashAbort = new AbortController();
      const forwardAbort = () => dashAbort.abort();
      if (controller.signal.aborted) {
        dashAbort.abort();
      } else {
        controller.signal.addEventListener("abort", forwardAbort, { once: true });
      }
      let firstFailReason: string | undefined;
      const openTrack = (urls: readonly string[]) =>
        raceVideoMirrors({
          urls,
          cdn,
          headers: source.headers,
          cookie: source.cookie,
          maxBytes: maxMuxBytes,
          connectMs,
          signal: dashAbort.signal,
          fetch: doFetch,
        }).then((outcome) => {
          if (!outcome.ok && firstFailReason === undefined) {
            firstFailReason = outcome.reason;
            dashAbort.abort();
          }
          return outcome;
        });

      const [videoOutcome, audioOutcome] = await Promise.all([
        openTrack(source.videoUrls),
        openTrack(source.audioUrls),
      ]);
      controller.signal.removeEventListener("abort", forwardAbort);

      if (timedOut) {
        if (videoOutcome.ok) videoOutcome.mirror.reader.cancel().catch(() => {});
        if (audioOutcome.ok) audioOutcome.mirror.reader.cancel().catch(() => {});
        throw new Failure("render: timed out");
      }
      if (job.abandoned) {
        if (videoOutcome.ok) videoOutcome.mirror.reader.cancel().catch(() => {});
        if (audioOutcome.ok) audioOutcome.mirror.reader.cancel().catch(() => {});
        throw new Failure("render: abandoned");
      }
      if (!videoOutcome.ok || !audioOutcome.ok) {
        if (videoOutcome.ok) videoOutcome.mirror.reader.cancel().catch(() => {});
        if (audioOutcome.ok) audioOutcome.mirror.reader.cancel().catch(() => {});
        if (source.fallback) return await runFallback();
        const raw =
          firstFailReason ?? (!videoOutcome.ok ? videoOutcome.reason : (audioOutcome as { ok: false; reason: string }).reason);
        const mapped = raw === "relay: not video" ? "render: not video" : `render: video ${raw.replace(/^relay:\s*/, "")}`;
        throw new Failure(mapped);
      }

      const video = videoOutcome.mirror;
      const audio = audioOutcome.mirror;
      const cancelTracks = () => {
        dashAbort.abort();
        video.reader.cancel().catch(() => {});
        audio.reader.cancel().catch(() => {});
      };

      const estimated =
        video.declared !== undefined && audio.declared !== undefined ? video.declared + audio.declared : undefined;
      if (
        (video.declared !== undefined && video.declared > maxMuxBytes) ||
        (audio.declared !== undefined && audio.declared > maxMuxBytes) ||
        (estimated !== undefined && estimated > maxMuxBytes)
      ) {
        cancelTracks();
        if (source.fallback) return await runFallback();
        throw new Failure("render: video too large");
      }

      if (options.muxBudget) {
        const reserveBytes =
          estimated !== undefined
            ? Math.min(maxMuxBytes, Math.ceil(estimated * 1.05) + 256 * 1024)
            : Math.min(32 << 20, maxMuxBytes);
        releaseBudget = options.muxBudget.acquire
          ? await options.muxBudget.acquire(reserveBytes, options.slotWaitMs, controller.signal)
          : options.muxBudget.tryReserve(reserveBytes);
        if (!releaseBudget) {
          cancelTracks();
          if (job.abandoned) throw new Failure("render: abandoned");
          if (timedOut) throw new Failure("render: timed out");
          // If the stream exceeded the mux budget cap (e.g. unknown size at resolve time), fall back to progressive.
          if (source.fallback) return await runFallback();
          throw new Failure("render: busy");
        }
      }

      const dir = await ensureDir();
      const output = join(dir, "video.mp4");
      let proc: ChildProcess;
      try {
        const command = options.nice ?? options.ffmpeg;
        const args = options.nice ? ["-n", "10", options.ffmpeg, ...muxFileArgs(output)] : muxFileArgs(output);
        proc = spawn(command, args, { stdio: ["pipe", "ignore", "ignore", "pipe"] });
      } catch {
        cancelTracks();
        throw new Failure("render: ffmpeg failed");
      }

      const stdin = proc.stdin;
      const audioPipe = proc.stdio[3] as Writable | null;
      if (!stdin || !audioPipe) {
        cancelTracks();
        try {
          proc.kill("SIGKILL");
        } catch {
          // already gone
        }
        throw new Failure("render: ffmpeg failed");
      }
      stdin.on("error", () => {});
      audioPipe.on("error", () => {});

      let pumpReason: string | undefined;
      const stopMux = (why?: string) => {
        if (why && !pumpReason) pumpReason = why;
        cancelTracks();
        try {
          stdin.destroy();
          audioPipe.destroy();
          proc.kill("SIGKILL");
        } catch {
          // already gone
        }
      };
      const onAbort = () => stopMux();
      if (controller.signal.aborted) {
        onAbort();
      } else {
        controller.signal.addEventListener("abort", onAbort, { once: true });
      }

      let procExited = false;
      const procClosed = new Promise<number | null>((resolve) => {
        proc.once("close", (code) => {
          procExited = true;
          cancelTracks();
          resolve(code);
        });
        proc.once("error", () => {
          procExited = true;
          cancelTracks();
          resolve(null);
        });
      });

      job.progress = Math.max(job.progress, 0.02);
      let totalBytes = 0;
      const updateProgress = () => {
        if (estimated && estimated > 0) {
          job.progress = Math.max(job.progress, Math.min(0.95, 0.02 + 0.93 * (totalBytes / estimated)));
        } else {
          job.progress = Math.max(job.progress, Math.min(0.9, 0.05 + 0.85 * (1 - Math.exp(-totalBytes / (10 << 20)))));
        }
      };

      const pump = async (
        track: { head: Uint8Array; reader: ReadableStreamDefaultReader<Uint8Array>; declared: number | undefined },
        sink: Writable,
      ): Promise<boolean> => {
        let trackBytes = track.head.byteLength;
        totalBytes += trackBytes;
        if (totalBytes > maxMuxBytes) {
          stopMux("render: video too large");
          return false;
        }
        updateProgress();
        if (sink.destroyed || sink.writableEnded) return false;
        if (!sink.write(track.head) && !(await waitForDrain(sink))) return false;
        try {
          for (;;) {
            const next = await track.reader.read();
            if (next.done) {
              if (track.declared !== undefined && trackBytes !== track.declared) {
                stopMux("render: video truncated");
                return false;
              }
              if (!sink.destroyed && !sink.writableEnded) sink.end();
              return true;
            }
            trackBytes += next.value.byteLength;
            totalBytes += next.value.byteLength;
            if (totalBytes > maxMuxBytes || (track.declared !== undefined && trackBytes > track.declared)) {
              stopMux("render: video too large");
              return false;
            }
            updateProgress();
            if (sink.destroyed || sink.writableEnded) return false;
            if (!sink.write(next.value) && !(await waitForDrain(sink))) return false;
          }
        } catch {
          if (!procExited) stopMux("render: video failed");
          return false;
        }
      };

      const [exitCode, [videoOk, audioOk]] = await Promise.all([
        procClosed,
        Promise.all([pump(video, stdin), pump(audio, audioPipe)]),
      ]);
      controller.signal.removeEventListener("abort", onAbort);

      if (timedOut) throw new Failure("render: timed out");
      if (job.abandoned) throw new Failure("render: abandoned");
      if (pumpReason) {
        if (pumpReason === "render: video too large" && source.fallback) return await runFallback();
        throw new Failure(pumpReason);
      }
      if (exitCode !== 0 || !videoOk || !audioOk) {
        if (source.fallback) return await runFallback();
        throw new Failure("render: ffmpeg failed");
      }

      const { size } = await stat(output);
      if (!(size > 0)) throw new Failure("render: ffmpeg failed");
      job.progress = 1;
      return { ok: true, path: output, size };
    } catch (error) {
      const reason = timedOut
        ? "render: timed out"
        : job.abandoned
          ? "render: abandoned"
          : error instanceof Failure
            ? error.message
            : "render: failed";
      return { ok: false, reason };
    } finally {
      clearTimeout(timer);
      freeBudget();
      release();
    }
  }

  function launch(key: string, work: (job: Job) => Promise<RenderOutcome>): RenderJob {
    const existing = jobs.get(key);
    if (existing && !existing.abandoned) return existing;
    const job: Job = {
      progress: 0,
      finished: false,
      abandoned: false,
      watchers: 0,
      explicitWatched: false,
      controller: new AbortController(),
      done: Promise.resolve({ ok: false, reason: "render: failed" }),
    };
    jobs.set(key, job);
    job.done = work(job).then((outcome) => {
      clearTimeout(job.abandonTimer);
      job.abandonTimer = undefined;
      if (!outcome.ok) {
        // An abandoned job (visitor left) is not an error; real failures are logged and cleared for retry.
        if (outcome.reason !== "render: abandoned") log(`ytdlp: video failed: ${outcome.reason}`);
        if (jobs.get(key) === job) {
          discard(key);
        } else {
          clearTimeout(job.expiry);
          removeDir(job.dir);
        }
        return outcome;
      }
      if (jobs.get(key) !== job || job.abandoned) {
        clearTimeout(job.expiry);
        removeDir(job.dir);
        return { ok: false, reason: "render: abandoned" };
      }
      job.finished = true;
      job.size = outcome.size;
      job.expiry = setTimeout(() => discard(key), options.keepMs);
      evict(key);
      return outcome;
    });
    return job;
  }

  return {
    /** The slideshow render for `key`, started on the first call; later calls share it until it is discarded. */
    start(key: string, source: SlideshowSource): RenderJob {
      return launch(key, (job) => render(job, source));
    },
    /** The Facebook H.264 transcode for `key`, started on the first call; later calls share it until it is discarded. */
    startTranscode(key: string, source: TranscodeSource): RenderJob {
      return launch(key, (job) => transcode(job, source));
    },
    /** The DASH `+faststart` remux for `key`, started on the first call; later calls share it until it is discarded. */
    startMux(key: string, source: MuxSource): RenderJob {
      return launch(key, (job) => mux(job, source));
    },
    /**
     * Tracks an active client request for `key`. When all watchers leave an
     * in-progress render and none reconnect within `abandonMs` (or shorter
     * `prewarmAbandonMs` when only speculative prewarms were attached), the
     * render is aborted so abandoned FFmpeg jobs never burn CPU or RAM.
     */
    watch(key: string, watchOptions: { prewarm?: boolean } = {}): () => void {
      const job = jobs.get(key);
      if (!job || job.abandoned) return () => {};
      job.watchers += 1;
      if (!watchOptions.prewarm) job.explicitWatched = true;
      clearTimeout(job.abandonTimer);
      job.abandonTimer = undefined;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        job.watchers = Math.max(0, job.watchers - 1);
        if (job.finished && job.watchers === 0) {
          evict();
          return;
        }
        const delay = job.explicitWatched ? abandonMs : prewarmAbandonMs;
        if (job.finished || job.abandoned || job.watchers > 0 || delay <= 0) return;
        job.abandonTimer = setTimeout(() => {
          job.abandonTimer = undefined;
          if (job.finished || job.abandoned || job.watchers > 0) return;
          job.abandoned = true;
          if (jobs.get(key) === job) jobs.delete(key);
          job.controller.abort();
        }, delay);
      };
    },
    /** True when a non-abandoned job (running or finished) already exists for `key`. */
    has(key: string): boolean {
      const job = jobs.get(key);
      return Boolean(job && !job.abandoned);
    },
    /** True when no slideshow or transcode CPU job is currently active or queued. */
    isEncodeIdle(): boolean {
      const slideActive = (options.slots.active?.() ?? 0) + (options.slots.waiting?.() ?? 0);
      const transcodeActive =
        options.transcodeSlots && options.transcodeSlots !== options.slots
          ? (options.transcodeSlots.active?.() ?? 0) + (options.transcodeSlots.waiting?.() ?? 0)
          : 0;
      return slideActive === 0 && transcodeActive === 0;
    },
    /** The video went out whole: its files go at once unless another client is still reading it. */
    delivered(key: string): void {
      const job = jobs.get(key);
      if (!job || job.watchers > 0) return;
      discard(key);
    },
    /** Renders that exist now, running or finished. */
    size(): number {
      return jobs.size;
    },
  };
}
