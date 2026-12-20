import { availableParallelism, tmpdir, totalmem } from "node:os";
import { fileURLToPath } from "node:url";
import { MAX_BODY_BYTES, createApp } from "./app";
import { createByteBudget, muxStreams } from "./mux";
import { downloadWithFallback, extractAudioToMp3, relayFile, relayVideo } from "./relay";
import { MAX_MUX_BYTES, createRenderer } from "./render";
import { createFailureReporter } from "./report";
import { serveApp } from "./server";
import { createSlots } from "./slots";
import { createTunnelStore } from "./tunnels";
import { runYtdlp, startDownload } from "./ytdlp";

const apiKey = process.env.YTDLP_API_KEY;
const publicUrl = process.env.PUBLIC_URL;
if (!apiKey || !publicUrl) {
  console.error("ytdlp: YTDLP_API_KEY and PUBLIC_URL are required");
  process.exit(1);
}

const bin = process.env.YTDLP_BIN ?? "yt-dlp";
// The service's own yt-dlp plugin (TikTok photo posts), next to src/.
const pluginDir = process.env.YTDLP_PLUGIN_DIR ?? fileURLToPath(new URL("../plugins", import.meta.url));
const ffmpeg = process.env.FFMPEG_BIN ?? "ffmpeg";
const ffprobe = process.env.FFPROBE_BIN ?? "ffprobe";
const port = Number(process.env.PORT ?? 9100);
const cpus = Math.max(1, availableParallelism());
const totalMemMiB = Math.floor(totalmem() / (1024 * 1024));
const lowMem = totalMemMiB <= 1536;
const midMem = !lowMem && totalMemMiB <= 3072;
// Concurrent slideshow renders: with H.264 P-skip expansion each carousel uses
// ~100 MB peak RSS (1 photo/pass) on <=1.5 GiB VPSs or ~130–160 MB on larger
// hosts. Scale concurrency and pass size by host RAM so concurrent jobs never
// push a 1 GiB server into swap thrashing. Set SLIDESHOW_RENDERS=0 to disable.
const rawRenders = process.env.SLIDESHOW_RENDERS?.trim();
const renders = rawRenders
  ? Math.max(0, Math.floor(Number(rawRenders)) || 0)
  : lowMem
    ? 2
    : Math.min(6, Math.max(3, cpus + 1));
// Separate pool for heavier AV1/VP9 → H.264 transcodes so long transcodes (or
// background prewarms) never block carousels, bounded by host RAM.
const transcodeRenders = rawRenders
  ? Math.max(0, Math.min(lowMem ? 2 : 4, renders))
  : lowMem
    ? 1
    : Math.min(4, Math.max(2, cpus));
// Total encoder thread budget shared dynamically across active encodes: on
// <=1.5 GiB hosts, 1 thread saves ~20–30 MB per ffmpeg and leaves CPU headroom
// for Caddy, web, dockerd, and concurrent users; larger hosts use 2–4 threads.
const rawThreads = process.env.RENDER_THREADS?.trim();
const renderThreads = rawThreads
  ? Math.max(1, Math.min(8, Math.floor(Number(rawThreads)) || 2))
  : lowMem
    ? 1
    : Math.max(2, Math.min(4, cpus));
// Fewer photos per ffmpeg pass on small-RAM hosts cuts peak RSS from ~177 MB
// (4 photos/pass) down to ~100 MB (1 photo/pass) with identical output quality.
const photosPerPass = lowMem ? 1 : midMem ? 2 : 4;
// A tmpfs in the container: slideshow renders, transcodes, DASH remuxes and MP3 buffers never touch disk.
const tmpDir = process.env.TMPDIR ?? tmpdir();
// Bounded tmpfs budgets inside `/tmp` (scaled down on <=1.5 GiB hosts so tmpfs
// never crowds physical RAM or swaps out system daemons).
const muxBudget = createByteBudget((lowMem ? 128 : 192) << 20);
const stageBudget = createByteBudget((lowMem ? 96 : 160) << 20);
const audioBudget = createByteBudget((lowMem ? 32 : 64) << 20);

// Failure lines also go to Sentry when SENTRY_DSN is set (report.ts).
const report = createFailureReporter({ dsn: process.env.SENTRY_DSN, release: process.env.SENTRY_RELEASE || undefined });

const app = createApp({
  apiKey,
  log: (line) => {
    console.error(line);
    report?.(line);
  },
  publicUrl: publicUrl.endsWith("/") ? publicUrl : `${publicUrl}/`,
  resolve: (url, timeoutMs) => runYtdlp(url, { bin, timeoutMs, pluginDir }),
  // Tunnels live 10 minutes, like Cobalt's; the site resolves again after 8.
  store: createTunnelStore({ ttlMs: 600_000 }),
  // Waits are short (8 s for a resolve, 10 s for a download) and the queues
  // are bounded, so a flood is refused at once instead of piling up.
  slots: createSlots(lowMem ? 3 : Math.min(6, Math.max(4, cpus)), { maxWaiting: 24 }),
  // Downloads run longer than resolves: their own pool, each capped at 15 minutes.
  downloads: createSlots(16, { maxWaiting: 48 }),
  // Photos are plain async relays, and concurrent carousels load many thumbnails at once.
  relays: createSlots(64, { maxWaiting: 128 }),
  download: (entry) => {
    if (entry.kind === "video") {
      const fallback = () => startDownload(entry.source, entry.formatId, { bin, maxMs: 15 * 60_000 });
      if (entry.urls && entry.urls.length > 0) {
        return downloadWithFallback(
          () =>
            relayVideo({
              urls: entry.urls!,
              headers: entry.headers,
              cookie: entry.cookie,
              maxBytes: 1024 * 1024 * 1024,
              maxMs: 15 * 60_000,
            }),
          fallback,
        );
      }
      return fallback();
    }
    if (entry.kind === "tiktok_mux") {
      const primary = () =>
        muxStreams({
          videoUrls: entry.videoUrls,
          audioUrls: entry.audioUrls,
          cdn: "tiktok",
          headers: entry.headers,
          cookie: entry.cookie,
          ffmpeg,
          maxBytes: 1024 * 1024 * 1024,
          maxMs: 15 * 60_000,
          tmpDir,
          // TikTok throttles single-stream CDN downloads to ~1–2 MB/s, so only small DASH videos
          // buffer into tmpfs for +faststart/Content-Length; larger ones stream live within firstByteMs.
          maxBufferedBytes: 10 << 20,
          budget: muxBudget,
        });
      if (entry.fallbackFormatId) {
        const ytdlpFallback = () => startDownload(entry.source, entry.fallbackFormatId!, { bin, maxMs: 15 * 60_000 });
        const fallback =
          entry.fallbackUrls && entry.fallbackUrls.length > 0
            ? () =>
                downloadWithFallback(
                  () =>
                    relayVideo({
                      urls: entry.fallbackUrls!,
                      headers: entry.headers,
                      cookie: entry.cookie,
                      maxBytes: 1024 * 1024 * 1024,
                      maxMs: 15 * 60_000,
                    }),
                  ytdlpFallback,
                )
            : ytdlpFallback;
        return downloadWithFallback(primary, fallback);
      }
      return primary();
    }
    if (entry.kind === "tiktok_dash_audio") {
      return relayVideo({
        urls: entry.urls,
        cdn: "tiktok",
        headers: entry.headers,
        cookie: entry.cookie,
        maxBytes: 64 << 20,
        maxMs: 5 * 60_000,
      });
    }
    if (entry.kind === "fb_video") {
      return relayVideo({
        urls: [entry.url],
        cdn: entry.cdn ?? "facebook",
        headers: entry.headers,
        maxBytes: 1024 * 1024 * 1024,
        maxMs: 15 * 60_000,
      });
    }
    if (entry.kind === "fb_mux") {
      return muxStreams({
        videoUrl: entry.videoUrl,
        audioUrl: entry.audioUrl,
        cdn: entry.cdn ?? "facebook",
        headers: entry.headers,
        ffmpeg,
        maxBytes: 1024 * 1024 * 1024,
        maxMs: 15 * 60_000,
        tmpDir,
        maxBufferedBytes: 48 << 20,
        budget: muxBudget,
      });
    }
    // Photos weigh well under 1 MB and sounds a few MB: the caps only stop what is not a post's file.
    if (entry.kind === "photo") {
      return relayFile(entry.url, {
        kind: "photo",
        cdn: entry.cdn,
        headers: entry.headers,
        maxBytes: 32 << 20,
        maxMs: 2 * 60_000,
        tmpDir,
        maxBufferedBytes: 16 << 20,
        budget: audioBudget,
      });
    }
    if (entry.kind === "audio") {
      return relayFile(entry.url, {
        kind: "audio",
        cdn: entry.cdn,
        headers: entry.headers,
        ffmpeg,
        maxBytes: 64 << 20,
        maxMs: 5 * 60_000,
        tmpDir,
        maxBufferedBytes: 32 << 20,
        budget: audioBudget,
      });
    }
    if (entry.kind === "video_audio") {
      const openSource = () => {
        if (entry.cdn === "tiktok") {
          const fallback =
            entry.source && entry.formatId
              ? () => startDownload(entry.source!, entry.formatId!, { bin, maxMs: 5 * 60_000 })
              : undefined;
          if (entry.urls && entry.urls.length > 0) {
            const primary = () =>
              relayVideo({
                urls: entry.urls!,
                cdn: "tiktok",
                headers: entry.headers,
                cookie: entry.cookie,
                maxBytes: 256 << 20,
                maxMs: 5 * 60_000,
              });
            return fallback ? downloadWithFallback(primary, fallback) : primary();
          }
          if (fallback) return fallback();
        }
        return relayVideo({
          urls: entry.urls ?? [],
          cdn: entry.cdn,
          headers: entry.headers,
          maxBytes: 256 << 20,
          maxMs: 5 * 60_000,
        });
      };
      return extractAudioToMp3(openSource, {
        ffmpeg,
        maxMs: 5 * 60_000,
        tmpDir,
        maxBufferedBytes: 32 << 20,
        budget: audioBudget,
      });
    }
    throw new Error("rendered videos go through the renderer");
  },
  allowRenders: renders > 0,
  maxMuxBytes: MAX_MUX_BYTES,
  renders: createRenderer({
    ffmpeg,
    ffprobe,
    // Below the site and the downloads: a render never slows a page down.
    nice: Bun.which("nice") ?? undefined,
    // A tmpfs in the container: photos, sound and video never touch a disk.
    tmpDir,
    slots: createSlots(Math.max(1, renders), { maxWaiting: Math.max(16, renders * 4) }),
    transcodeSlots: createSlots(Math.max(1, transcodeRenders), { maxWaiting: 16 }),
    // Network downloads overlap across users without holding CPU encode slots idle.
    fetchSlots: createSlots(8, { maxWaiting: 32 }),
    // DASH `-c copy` remuxes are I/O-bound (minimal CPU), so they never queue behind a libx264 encode.
    muxSlots: createSlots(6, { maxWaiting: 24 }),
    stageBudget,
    slotWaitMs: 2 * 60_000,
    maxMs: 10 * 60_000,
    keepMs: 3 * 60_000,
    maxKept: lowMem ? 6 : 12,
    maxKeptBytes: (lowMem ? 64 : 160) << 20,
    abandonMs: 10_000,
    maxPhotoBytes: 32 << 20,
    maxAudioBytes: 64 << 20,
    maxVideoBytes: 64 << 20,
    maxMuxBytes: MAX_MUX_BYTES,
    muxBudget,
    threads: renderThreads,
    photosPerPass,
  }),
});

// idleTimeout covers a stalled download; a flowing stream keeps it alive.
// The app refuses resolve bodies over 8 KB; the server answers 413 to larger
// ones before they reach it. node:http (server.ts) preserves Content-Length on
// streamed downloads, which Bun.serve drops in favour of chunked encoding.
const server = await serveApp({
  port,
  hostname: "0.0.0.0",
  idleTimeout: 60,
  maxRequestBodySize: 2 * MAX_BODY_BYTES,
  fetch: app.fetch,
});
console.log(`ytdlp: listening on ${server.port}`);
