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
const nice = Bun.which("nice") ?? undefined;
// Concurrent slideshow renders: with H.264 P-skip expansion each carousel uses
// ~90 MB peak RSS (1 photo/pass) on <=1.5 GiB VPSs or ~130–160 MB on larger
// hosts. `encodeBudget` governs combined slideshow + transcode RAM safely.
// Set SLIDESHOW_RENDERS=0 to disable CPU renders/transcodes.
const rawRenders = process.env.SLIDESHOW_RENDERS?.trim();
const renders = rawRenders
  ? Math.max(0, Math.floor(Number(rawRenders)) || 0)
  : lowMem
    ? 3
    : Math.min(6, Math.max(3, cpus + 1));
// Separate pool for AV1/VP9 → H.264 transcodes (Facebook, Instagram, TikTok):
// with zero-lookahead x264 + direct DASH pipe streaming, each 1080p/2K transcode
// uses ~123–148 MB peak RSS and 0 input tmpfs bytes, allowing 3 simultaneous users
// even on a 1 GiB VPS without swap thrashing.
const transcodeRenders = rawRenders
  ? Math.max(0, Math.min(lowMem ? 3 : 4, renders))
  : lowMem
    ? 3
    : Math.min(4, Math.max(2, cpus));
// Total encoder thread budget shared dynamically across active encodes: on
// <=1.5 GiB hosts, 1 thread per encode leaves a full core responsive for Caddy,
// web, dockerd DNS and concurrent yt-dlp resolves while 2–3 encodes run in parallel;
// larger hosts share 2–4 threads with sliced-threads=1.
const rawThreads = process.env.RENDER_THREADS?.trim();
const renderThreads = rawThreads
  ? Math.max(1, Math.min(8, Math.floor(Number(rawThreads)) || 2))
  : lowMem
    ? 1
    : Math.max(2, Math.min(4, cpus));
// Fewer photos per ffmpeg pass on small-RAM hosts cuts peak RSS from ~177 MB
// (4 photos/pass) down to ~90–100 MB (1 photo/pass) with identical output quality.
const photosPerPass = lowMem ? 1 : midMem ? 2 : 4;
// A tmpfs in the container: slideshow renders, transcodes, DASH remuxes and MP3 buffers never touch disk.
const tmpDir = process.env.TMPDIR ?? tmpdir();
// Keep maxMuxBytes strictly below muxBudget so a single valid DASH video can never
// exceed the shared byte budget and fail with `busy` on an idle server.
const maxMuxBytes = lowMem ? 112 << 20 : MAX_MUX_BYTES;
// Shared RAM-aware concurrency governor across active slideshows (~90 MiB each)
// and transcodes (~80 MiB ≤720p / ~135 MiB 1080p+): permits 3 concurrent 1080p
// Facebook transcodes, or 3 TikTok carousels, or 2 transcodes + 1 carousel,
// while queueing excess mixed bursts before the host can swap thrash.
const encodeBudget = createByteBudget((lowMem ? 420 : midMem ? 840 : 1536) << 20, { maxWaiting: 32 });
// Bounded tmpfs budgets inside `/tmp` (scaled down on <=1.5 GiB hosts so tmpfs
// never crowds physical RAM or swaps out system daemons). `stageBudget` uses
// actual declared Content-Length bytes: 72 MiB fits 3 typical 3–20 MiB videos
// or 2 large 30 MiB videos while queueing a 3rd large video safely.
const muxBudget = createByteBudget((lowMem ? 128 : 192) << 20, { maxWaiting: 24 });
const stageBudget = createByteBudget((lowMem ? 72 : 160) << 20, { maxWaiting: 24 });
const audioBudget = createByteBudget((lowMem ? 48 : 64) << 20, { maxWaiting: 32 });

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
  slots: createSlots(lowMem ? 4 : Math.min(8, Math.max(4, cpus * 2)), { maxWaiting: 32 }),
  // Downloads run longer than resolves: their own pool, each capped at 15 minutes.
  downloads: createSlots(24, { maxWaiting: 64 }),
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
        nice,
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
        nice,
        maxMs: 5 * 60_000,
        tmpDir,
        maxBufferedBytes: 32 << 20,
        budget: audioBudget,
      });
    }
    throw new Error("rendered videos go through the renderer");
  },
  allowRenders: renders > 0,
  maxMuxBytes,
  renders: createRenderer({
    ffmpeg,
    ffprobe,
    // Below the site and the downloads: a render never slows a page down.
    nice,
    // A tmpfs in the container: photos, sound and video never touch a disk.
    tmpDir,
    slots: createSlots(Math.max(1, renders), { maxWaiting: Math.max(16, renders * 6) }),
    transcodeSlots: createSlots(Math.max(1, transcodeRenders), { maxWaiting: 24 }),
    // Network downloads overlap across users without holding CPU encode slots idle.
    fetchSlots: createSlots(8, { maxWaiting: 32 }),
    // DASH `-c copy` remuxes are I/O-bound (minimal CPU), so they never queue behind a libx264 encode.
    muxSlots: createSlots(8, { maxWaiting: 32 }),
    stageBudget,
    encodeBudget,
    slotWaitMs: 3 * 60_000,
    maxMs: 10 * 60_000,
    keepMs: 3 * 60_000,
    maxKept: lowMem ? 6 : 12,
    maxKeptBytes: (lowMem ? 64 : 160) << 20,
    abandonMs: 10_000,
    prewarmAbandonMs: 2_000,
    maxPhotoBytes: 32 << 20,
    maxAudioBytes: 64 << 20,
    maxVideoBytes: 64 << 20,
    maxMuxBytes,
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
