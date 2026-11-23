import { rmSync } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { isImage, openCdnFile } from "./relay";
import {
  MAX_VIDEO_SECONDS,
  type PhotoSize,
  joinArgs,
  joinList,
  planLayout,
  planPasses,
  planSlideshow,
  slideshowArgs,
  videoSeconds,
} from "./slideshow";
import type { createSlots } from "./slots";

/** What a photo post's video is made of: its photos and its sound, on TikTok's file servers. */
export interface SlideshowSource {
  photos: { url: string; ext: string }[];
  audio?: string;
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
  /** Renders at once: each one keeps a CPU busy. */
  slots: ReturnType<typeof createSlots>;
  /** How long a render waits for its turn before giving up as busy. */
  slotWaitMs: number;
  /** The most one render may take, from its first download to ffmpeg's end. */
  maxMs: number;
  /** How long a finished video waits for its download before it is deleted. */
  keepMs: number;
  /** Finished videos kept at once; past it the oldest goes. */
  maxKept: number;
  maxPhotoBytes: number;
  maxAudioBytes: number;
  /** ffmpeg's encoder threads. */
  threads: number;
  /** Photos ffmpeg reads in one run (PHOTOS_PER_PASS by default); a post with more is made in several. */
  photosPerPass?: number;
  fetch?: typeof fetch;
  /** One line per failure, by reason (console.error by default). */
  log?: (line: string) => void;
}

const PARALLEL_DOWNLOADS = 4;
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
  /** The job's folder, once it exists. */
  dir?: string;
  finished: boolean;
  expiry?: ReturnType<typeof setTimeout>;
};

class Failure extends Error {}

/** Writes a file from TikTok's file servers to `path`, refusing what is not the expected kind or is too big. */
async function fetchTo(
  url: string,
  path: string,
  kind: "photo" | "audio",
  max: number,
  signal: AbortSignal,
  doFetch: typeof fetch,
): Promise<void> {
  const response = await openCdnFile(url, signal, doFetch);
  if (typeof response === "string") throw new Failure(`render: ${kind} ${response.replace("relay: ", "")}`);
  const type = response.headers.get("content-type") ?? "";
  if (Number(response.headers.get("content-length")) > max) {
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
        const wrong = kind === "photo" ? !isImage(type, chunk) : /^text\//i.test(type);
        if (wrong) throw new Failure(`render: ${kind === "photo" ? "not an image" : "not audio"}`);
      }
      size += chunk.byteLength;
      if (size > max) throw new Failure(`render: ${kind} too large`);
      writer.write(chunk);
    }
  } catch (error) {
    reader.cancel().catch(() => {});
    throw error;
  } finally {
    await writer.end();
  }
  if (size === 0) throw new Failure(`render: ${kind} empty`);
}

/**
 * The sound's length in seconds and whether it is AAC, read by ffprobe; null
 * when it cannot be read. The length is what decoding gives (every frame's
 * samples over the sample rate), not the file's stated duration: an MP3's
 * counts its encoder delay and padding in FFmpeg 7.1 and not in 8.0 (a 2 s
 * sound read 2.04 s, one frame too many), while decoding drops them in both.
 * A 10-minute MP3 decodes in under half a second.
 */
async function probeSound(ffprobe: string, path: string): Promise<{ seconds: number; aac: boolean } | null> {
  const proc = Bun.spawn(
    [ffprobe, "-v", "error", "-protocol_whitelist", "file", "-select_streams", "a:0",
      "-show_entries", "stream=codec_name,sample_rate:frame=nb_samples", "-of", "json", path],
    { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: PROBE_MS, killSignal: "SIGKILL" },
  );
  const [text, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  if (code !== 0) return null;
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
async function probePhoto(ffprobe: string, path: string): Promise<PhotoSize | null> {
  const proc = Bun.spawn(
    [ffprobe, "-v", "error", "-protocol_whitelist", "file", "-select_streams", "v:0",
      "-show_entries", "stream=width,height", "-of", "json", path],
    { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: PROBE_MS, killSignal: "SIGKILL" },
  );
  const [text, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  if (code !== 0) return null;
  try {
    const stream = (JSON.parse(text) as { streams?: { width?: number; height?: number }[] }).streams?.[0];
    return stream?.width && stream.height ? { width: stream.width, height: stream.height } : null;
  } catch {
    return null;
  }
}

/**
 * Photo posts' videos, made with ffmpeg on demand. One render per key (the
 * tunnel's id), shared by every request for it while it lasts. The photos,
 * the sound and the video live in the render's own folder: the inputs go as
 * soon as the video is made, and the video once it has been delivered whole,
 * or after `keepMs` if nobody downloads it.
 */
export function createRenderer(options: RendererOptions) {
  const doFetch = options.fetch ?? fetch;
  const log = options.log ?? ((line: string) => console.error(line));
  const jobs = new Map<string, Job>();

  function discard(key: string) {
    const job = jobs.get(key);
    if (!job) return;
    jobs.delete(key);
    clearTimeout(job.expiry);
    // At once, not later: a deleted video must be gone when this returns (a few files in memory).
    try {
      if (job.dir) rmSync(job.dir, { recursive: true, force: true });
    } catch {
      // nothing left to do: the folder is in a tmpfs that a restart empties
    }
  }

  /** Keeps at most `maxKept` finished videos: the oldest finished one goes first. */
  function evict() {
    const finished = [...jobs].filter(([, job]) => job.finished);
    for (const [key] of finished.slice(0, Math.max(0, finished.length - options.maxKept))) discard(key);
  }

  async function render(job: Job, source: SlideshowSource): Promise<RenderOutcome> {
    const release = await options.slots.acquire(options.slotWaitMs);
    if (!release) return { ok: false, reason: "render: busy" };
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, options.maxMs);
    try {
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

      const [sound, sizes] = await Promise.all([
        audio ? probeSound(options.ffprobe, audio) : Promise.resolve(null),
        inTurns(
          photos.map((photo) => () => probePhoto(options.ffprobe, photo)),
          audio ? PARALLEL_PROBES - 1 : PARALLEL_PROBES,
        ),
      ]);
      if (audio && !sound) throw new Failure("render: audio unreadable");
      if (sizes.some((size) => size === null)) throw new Failure("render: photo unreadable");
      const seconds = videoSeconds(sound?.seconds, photos.length);
      if (seconds > MAX_VIDEO_SECONDS) throw new Failure("render: too long");

      const plan = planSlideshow(seconds, photos.length);
      // The video takes the photos' own shape, up to 1080p: no black bars.
      const layout = planLayout(sizes as PhotoSize[]);
      const output = join(dir, "video.mp4");
      const soundFile = audio && sound ? { path: audio, aac: sound.aac } : undefined;

      /** Runs ffmpeg (below the site with `nice`) until the render's time runs out; "frame=N" lines go to `onFrame`. */
      const ffmpeg = async (args: string[], onFrame: (frame: number) => void = () => {}) => {
        if (controller.signal.aborted) throw new Failure("render: timed out");
        const command = options.nice ? [options.nice, "-n", "10", options.ffmpeg, ...args] : [options.ffmpeg, ...args];
        const proc = Bun.spawn(command, { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
        const stop = () => proc.kill("SIGKILL");
        controller.signal.addEventListener("abort", stop, { once: true });
        // ffmpeg's -progress lines: "frame=1234" says how far the video has got.
        let pending = "";
        const progress = (proc.stdout as ReadableStream<Uint8Array>).getReader();
        for (;;) {
          const { done, value: chunk } = await progress.read();
          if (done) break;
          pending += new TextDecoder().decode(chunk);
          const lines = pending.split("\n");
          pending = lines.pop() ?? "";
          for (const line of lines) {
            const frame = /^frame=(\d+)/.exec(line.trim());
            if (frame) onFrame(Number(frame[1]));
          }
        }
        const code = await proc.exited;
        controller.signal.removeEventListener("abort", stop);
        if (timedOut) throw new Failure("render: timed out");
        if (code !== 0) throw new Failure("render: ffmpeg failed");
      };
      const reached = (frames: number) => {
        job.progress = 0.1 + 0.9 * Math.min(1, frames / plan.frames);
      };

      const passes = planPasses(plan, options.photosPerPass ?? PHOTOS_PER_PASS);
      if (passes.length === 1) {
        await ffmpeg(slideshowArgs(plan, layout, { photos, audio: soundFile, output }, { threads: options.threads }), reached);
      } else {
        // A few photos per run, then the runs joined under the sound without encoding them again.
        const names: string[] = [];
        let made = 0;
        for (const pass of passes) {
          const name = `pass-${names.length + 1}.mp4`;
          const args = slideshowArgs(
            pass.plan,
            { ...layout, fit: pass.photos.map((photo) => layout.fit[photo]) },
            { photos: pass.photos.map((photo) => photos[photo]), output: join(dir, name) },
            { threads: options.threads },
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

      await Promise.all([...photos, ...(audio ? [audio] : [])].map((path) => rm(path, { force: true })));
      const { size } = await stat(output);
      job.progress = 1;
      return { ok: true, path: output, size };
    } catch (error) {
      const reason = timedOut ? "render: timed out" : error instanceof Failure ? error.message : "render: failed";
      return { ok: false, reason };
    } finally {
      clearTimeout(timer);
      release();
    }
  }

  return {
    /** The render for `key`, started on the first call; later calls share it until it is discarded. */
    start(key: string, source: SlideshowSource): RenderJob {
      const existing = jobs.get(key);
      if (existing) return existing;
      const job: Job = { progress: 0, finished: false, done: Promise.resolve({ ok: false, reason: "render: failed" }) };
      jobs.set(key, job);
      job.done = render(job, source).then((outcome) => {
        if (!outcome.ok) {
          // A failed render is forgotten at once: asking again starts afresh.
          log(`ytdlp: video failed: ${outcome.reason}`);
          discard(key);
          return outcome;
        }
        if (jobs.get(key) !== job) {
          rm(outcome.path, { force: true }).catch(() => {});
          return outcome;
        }
        job.finished = true;
        job.expiry = setTimeout(() => discard(key), options.keepMs);
        evict();
        return outcome;
      });
      return job;
    },
    /** The video went out whole: its files go at once. */
    delivered(key: string): void {
      discard(key);
    },
    /** Renders that exist now, running or finished. */
    size(): number {
      return jobs.size;
    },
  };
}
