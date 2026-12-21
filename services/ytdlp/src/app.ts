import { timingSafeEqual } from "node:crypto";
import { cookieHeader } from "./cookies";
import { errorCodeFor, failureClass, isTransient } from "./errors";
import { metaDirectDownloadUrl } from "./facebook";
import {
  estimatedDashBytes,
  isAac,
  isDirectTikTokCodec,
  isVideoOnly,
  metaDuration,
  mirrorUrlsFor,
  pickFormat,
  pickMetaAudio,
  pickMetaFormat,
  pickThumbnail,
  pickTikTokDashAudio,
} from "./formats";
import { isFacebookCdnUrl, isInstagramCdnUrl, networkOf } from "./hosts";
import { type PhotoPost, photoPostFrom } from "./posts";
import { MAX_MUX_BYTES, MAX_TRANSCODE_SECONDS, type RenderJob, type createRenderer } from "./render";
import { MAX_VIDEO_SECONDS } from "./slideshow";
import type { createSlots } from "./slots";
import type { TunnelEntry, createTunnelStore } from "./tunnels";
import type { Download, YtdlpInfo, YtdlpResult } from "./ytdlp";

/**
 * The whole resolve answers within this budget, below the web's 20 s timeout
 * (src/lib/engines/cobalt.ts), so a "busy" answer reaches visitors as busy.
 */
export const DEFAULT_RESOLVE_TIMEOUT_MS = 18_000;
/** How long a resolve waits for a free yt-dlp slot before answering 429. */
export const DEFAULT_SLOT_WAIT_MS = 8_000;
/** How long a download may take to send its first byte before answering 502. */
export const DEFAULT_FIRST_BYTE_MS = 30_000;
/** How long a tunnel waits after the first byte for an out-of-band exact size (yt-dlp's stderr line). */
export const DEFAULT_SIZE_WAIT_MS = 1_000;
/** Downloads of one tunnel at the same time: a retry or a second tab, never the whole pool. */
export const MAX_DOWNLOADS_PER_TUNNEL = 2;
/** How long a video's download waits for the video to be made (a render takes 10 minutes at most). */
export const DEFAULT_RENDER_WAIT_MS = 12 * 60_000;
/** The pause before trying once more when TikTok turns a request away for a moment. */
export const RETRY_PAUSE_MS = 1_500;
/** The time a second try needs: yt-dlp usually answers in 1 to 3 s, up to 6 s past TikTok's waiting page. */
export const RETRY_MIN_MS = 8_000;
/** How often a video being made reports its progress. */
export const PROGRESS_EVERY_MS = 500;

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
  /**
   * Runs yt-dlp within `timeoutMs`, killing it when the time is up. Every
   * TikTok link goes through it: videos, short links and, with this service's
   * plugin, photo posts.
   */
  resolve: (url: string, timeoutMs: number) => Promise<YtdlpResult>;
  store: ReturnType<typeof createTunnelStore>;
  /** yt-dlp processes resolving links. */
  slots: ReturnType<typeof createSlots>;
  /** Processes streaming files to visitors: yt-dlp for videos, ffmpeg for sounds. */
  downloads: ReturnType<typeof createSlots>;
  /** Photos relayed from TikTok's file servers. */
  relays: ReturnType<typeof createSlots>;
  /** Starts sending a tunnel's file (videos of photo posts go through `renders`). */
  download: (entry: TunnelEntry) => Download;
  /** Makes photo posts' videos, transcodes and DASH remuxes. */
  renders?: ReturnType<typeof createRenderer>;
  /** Enables CPU-heavy slideshows and transcodes (defaults to `Boolean(renders)`). */
  allowRenders?: boolean;
  /** Largest DASH remux buffered in tmpfs (`MAX_MUX_BYTES` by default). */
  maxMuxBytes?: number;
  /** How long a video's download waits for the video to be made. */
  renderWaitMs?: number;
  resolveTimeoutMs?: number;
  slotWaitMs?: number;
  firstByteMs?: number;
  sizeWaitMs?: number;
  /** How long a download waits for a free slot before answering 503. */
  downloadWaitMs?: number;
  /** The pause before the second try of a resolve TikTok turned away (tests shorten it). */
  retryPauseMs?: number;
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

/** The part of Bun's server that sets one request's idle timeout. */
export interface IdleTimeouts {
  timeout(request: Request, seconds: number): void;
}

/**
 * The service, with the same API as Cobalt: `POST /` resolves a TikTok link
 * into a tunnel (a video, or a lone photo) or a picker (a photo post's photos
 * and sound), saying in `story` whether the post is a story, and
 * `GET /ytdlp/tunnel?id=` (the public path, so development and production
 * share URLs) streams a file. Links and file URLs are never logged.
 */
export function createApp(deps: AppDeps) {
  const resolveTimeoutMs = deps.resolveTimeoutMs ?? DEFAULT_RESOLVE_TIMEOUT_MS;
  const slotWaitMs = Math.min(deps.slotWaitMs ?? DEFAULT_SLOT_WAIT_MS, resolveTimeoutMs);
  const firstByteMs = deps.firstByteMs ?? DEFAULT_FIRST_BYTE_MS;
  const sizeWaitMs = deps.sizeWaitMs ?? DEFAULT_SIZE_WAIT_MS;
  const downloadWaitMs = deps.downloadWaitMs ?? 10_000;
  const retryPauseMs = deps.retryPauseMs ?? RETRY_PAUSE_MS;
  const renderWaitMs = deps.renderWaitMs ?? DEFAULT_RENDER_WAIT_MS;
  const canRender = Boolean(deps.renders) && (deps.allowRenders ?? true);
  const canPrepareMux = Boolean(deps.renders?.startMux);
  const maxMuxBytes = deps.maxMuxBytes ?? MAX_MUX_BYTES;
  const log = deps.log ?? ((line: string) => console.error(line));
  const activeDownloads = new Map<string, number>();

  const tunnelUrl = (entry: TunnelEntry) => `${deps.publicUrl}ytdlp/tunnel?id=${deps.store.put(entry)}`;

  /** Counts a request on tunnel `id` and returns its release; null when the tunnel has its share already. */
  function enter(id: string): (() => void) | null {
    const active = activeDownloads.get(id) ?? 0;
    if (active >= MAX_DOWNLOADS_PER_TUNNEL) return null;
    activeDownloads.set(id, active + 1);
    let left = false;
    return () => {
      if (left) return;
      left = true;
      const remaining = (activeDownloads.get(id) ?? 1) - 1;
      if (remaining > 0) activeDownloads.set(id, remaining);
      else activeDownloads.delete(id);
    };
  }

  const tooMany = () => plain(429, "Too many downloads", { "Retry-After": "10" });

  /**
   * Whether the post is a story, so the site can point to its story tool
   * (this service's addition to Cobalt's answers); nothing when yt-dlp's
   * answer does not say.
   */
  const storyOf = (info: YtdlpInfo) => (info.story === undefined ? {} : { story: info.story });

  /**
   * A photo post's photos, sound and video, each behind its own tunnel, the
   * way Cobalt answers a picker (the video is this service's addition). A lone
   * photo without a sound (most photo stories) is one file instead, the way
   * Cobalt answers a single photo: there is nothing to choose from.
   */
  function photoAnswer(post: PhotoPost, extra: { story?: boolean }): Response {
    const base = `tiktok-${post.id.replace(/[^\w-]/g, "")}`;
    const extOf = (photo: PhotoPost["photos"][number]) => photo.ext.replace(/[^a-z0-9]/gi, "") || "jpg";
    if (post.photos.length === 1 && !post.audio) {
      const [photo] = post.photos;
      const ext = extOf(photo);
      const filename = `${base}.${ext}`;
      const url = tunnelUrl({ kind: "photo", url: photo.url, filename, ext });
      return Response.json({ status: "tunnel", url, filename, ...extra }, { headers: NO_STORE });
    }
    const picker = post.photos.map((photo, index) => {
      const ext = extOf(photo);
      return { type: "photo", url: tunnelUrl({ kind: "photo", url: photo.url, filename: `${base}-${index + 1}.${ext}`, ext }) };
    });
    const answer: Record<string, unknown> = { status: "picker", picker, ...extra };
    if (post.audio) {
      const audioFilename = `${base}-audio.mp3`;
      answer.audio = tunnelUrl({ kind: "audio", url: post.audio, filename: audioFilename, ext: "mp3" });
      answer.audioFilename = audioFilename;
    }
    // The post as one video: its photos over its whole sound. Not for a lone
    // silent photo (nothing to play) or a sound longer than any TikTok sound.
    if (canRender && (post.audio || post.photos.length > 1) && !((post.audioSeconds ?? 0) > MAX_VIDEO_SECONDS)) {
      const slideshowFilename = `${base}.mp4`;
      answer.slideshow = tunnelUrl({
        kind: "slideshow",
        photos: post.photos,
        audio: post.audio,
        filename: slideshowFilename,
        ext: "mp4",
      });
      answer.slideshowFilename = slideshowFilename;
    }
    return Response.json(answer, { headers: NO_STORE });
  }

  /**
   * How a video is coming along, as NDJSON lines every half second
   * ({"progress":0.42}), ending in {"ready":true,"size":…} or
   * {"error":"busy"|"failed"}. The lines also keep the connection alive.
   */
  function videoProgress(request: Request, job: RenderJob, leave: () => void): Response {
    if (request.signal.aborted) {
      leave();
      return plain(499, "Client closed request");
    }
    const encoder = new TextEncoder();
    let timer: ReturnType<typeof setInterval> | undefined;
    let closed = false;
    let onAbort: (() => void) | undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const stop = () => {
          if (closed) return;
          closed = true;
          clearInterval(timer);
          if (onAbort) request.signal.removeEventListener("abort", onAbort);
          leave();
          try {
            controller.close();
          } catch {
            // already closed
          }
        };
        const send = (line: Record<string, unknown>) => {
          if (!closed) controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
        };
        onAbort = stop;
        request.signal.addEventListener("abort", stop, { once: true });
        const progress = () => send({ progress: Math.round(job.progress * 100) / 100 });
        progress();
        timer = setInterval(progress, PROGRESS_EVERY_MS);
        job.done.then((outcome) => {
          clearInterval(timer);
          if (closed) return;
          send(outcome.ok ? { ready: true, size: outcome.size } : { error: outcome.reason === "render: busy" ? "busy" : "failed" });
          stop();
        });
      },
      cancel() {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        if (onAbort) request.signal.removeEventListener("abort", onAbort);
        leave();
      },
    });
    return new Response(body, {
      headers: { ...NO_STORE, "Content-Type": "application/x-ndjson", "Access-Control-Allow-Origin": "*" },
    });
  }

  /**
   * The finished video; it waits for the render when the page did not prepare
   * it first. It goes out as a stream of its own, like every tunnel here, so
   * the end of the download is known (and the video deleted), with its exact
   * Content-Length so browsers can show download progress (server.ts streams
   * through node:http so Bun does not drop Content-Length).
   */
  async function videoFile(
    request: Request,
    id: string,
    entry: Extract<TunnelEntry, { kind: "slideshow" | "fb_transcode" | "tiktok_transcode" | "fb_mux" | "tiktok_mux" }>,
    job: RenderJob,
    leave: () => void,
    server?: IdleTimeouts,
  ): Promise<Response> {
    if (request.signal.aborted) {
      leave();
      return plain(499, "Client closed request");
    }
    // A render can outlast the server's idle timeout: this request keeps its connection meanwhile.
    server?.timeout(request, Math.ceil(renderWaitMs / 1000) + 30);
    let onWaitAbort: (() => void) | undefined;
    const aborted = new Promise<"aborted">((resolve) => {
      onWaitAbort = () => resolve("aborted");
      request.signal.addEventListener("abort", onWaitAbort, { once: true });
    });
    const outcome = await within(Promise.race([job.done, aborted]), renderWaitMs);
    if (onWaitAbort) request.signal.removeEventListener("abort", onWaitAbort);
    if (outcome === "aborted" || request.signal.aborted) {
      leave();
      return plain(499, "Client closed request");
    }
    if (outcome === null) {
      leave();
      log("ytdlp: video not ready in time");
      return plain(504, "Gateway timeout");
    }
    if (!outcome.ok) {
      leave();
      return outcome.reason === "render: busy" ? plain(503, "Busy", { "Retry-After": "30" }) : plain(502, "Bad gateway");
    }
    const file = Bun.file(outcome.path);
    if (!(await file.exists())) {
      leave();
      return plain(502, "Bad gateway");
    }
    const contentLength = outcome.size > 0 && Number.isSafeInteger(outcome.size) ? outcome.size : undefined;
    const reader = file.stream().getReader();
    let over = false;
    let sent = 0;
    const finish = () => {
      if (over) return;
      over = true;
      request.signal.removeEventListener("abort", finish);
      leave();
      reader.cancel().catch(() => {});
    };
    if (request.signal.aborted) {
      finish();
      return plain(499, "Client closed request");
    }
    request.signal.addEventListener("abort", finish, { once: true });
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const next = await reader.read();
          if (!next.done) {
            if (contentLength !== undefined && sent + next.value.byteLength > contentLength) {
              finish();
              controller.error(new Error("video exceeded declared length"));
              return;
            }
            sent += next.value.byteLength;
            controller.enqueue(next.value);
            return;
          }
          finish();
          if (contentLength !== undefined && sent !== contentLength) {
            controller.error(new Error("video ended before declared length"));
            return;
          }
          // Sent whole: the video is not kept a moment longer.
          deps.renders?.delivered(id);
          controller.close();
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
        "Content-Type": "video/mp4",
        ...(contentLength !== undefined ? { "Content-Length": String(contentLength) } : {}),
        "Content-Disposition": `attachment; filename="${entry.filename}"`,
        "Access-Control-Allow-Origin": "*",
      },
    });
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
    const network = typeof input === "string" ? networkOf(input) : null;
    if (!network) {
      return error(400, "error.api.link.unsupported");
    }
    // yt-dlp gets the link as it was checked, never the pasted text, which
    // another URL parser could read differently (spaces, tabs, backslashes).
    const link = new URL(input as string).href;

    const started = Date.now();
    const release = await deps.slots.acquire(slotWaitMs, request.signal);
    if (!release) {
      if (request.signal.aborted) return plain(499, "Client closed request");
      return error(429, "error.api.rate_exceeded");
    }
    try {
      const remaining = resolveTimeoutMs - (Date.now() - started);
      if (remaining <= 0) return error(400, "error.api.fetch.fail");
      // yt-dlp gets only the time left and is killed when it runs out, so the
      // slot is never released while a process still runs.
      let result = await deps.resolve(link, remaining);
      // TikTok sometimes turns one request away (a 403 after several in a row)
      // and takes the same one seconds later: one more try, if there is time.
      if (!result.ok && isTransient(result.stderr)) {
        const left = resolveTimeoutMs - (Date.now() - started) - retryPauseMs;
        if (left >= RETRY_MIN_MS) {
          log(`ytdlp: resolve retried: ${failureClass(result.stderr)}`);
          await new Promise((done) => setTimeout(done, retryPauseMs));
          result = await deps.resolve(link, left);
        }
      }
      if (!result.ok) {
        const code = errorCodeFor(result.stderr);
        if (code !== "error.api.content.story.login_required") {
          log(`ytdlp: resolve failed: ${failureClass(result.stderr)}`);
        }
        return error(400, code);
      }

      if (network === "facebook" || network === "instagram") {
        const duration = result.info.duration ?? metaDuration(result.info.formats);
        const allowTranscode = canRender && !((duration ?? 0) > MAX_TRANSCODE_SECONDS);
        let picked = pickMetaFormat(result.info.formats, { network, allowTranscode });
        if (!picked) {
          log("ytdlp: resolve found no usable format");
          return error(400, "error.api.fetch.empty");
        }
        let fallbackUrl: string | undefined;
        if (picked.kind === "mux") {
          const progressiveFallback = pickMetaFormat(result.info.formats, {
            network,
            allowTranscode: false,
            allowMux: false,
          });
          const est = estimatedDashBytes(picked.video, picked.audio, duration);
          if (est !== undefined && est > maxMuxBytes && progressiveFallback?.kind === "progressive") {
            picked = progressiveFallback;
          } else if (progressiveFallback?.kind === "progressive") {
            fallbackUrl = progressiveFallback.video.url;
          }
        }
        const safeId = result.info.id.replace(/[^\w-]/g, "") || "video";
        const ext =
          picked.kind === "mux" || picked.kind === "transcode"
            ? "mp4"
            : (picked.video.ext ?? "mp4").replace(/[^a-z0-9]/gi, "") || "mp4";
        const filename = `${network}-${safeId}.${ext}`;
        const cdnOpt = network === "instagram" ? { cdn: "instagram" as const } : {};
        const rawHeaders = network === "instagram" ? (picked.video.http_headers ?? result.info.headers) : undefined;
        const headersOpt = rawHeaders && Object.keys(rawHeaders).length > 0 ? { headers: rawHeaders } : {};
        const copyAudio =
          picked.kind === "transcode"
            ? picked.audio
              ? isAac(picked.audio)
              : isAac(picked.video)
            : false;
        const evenDimensions =
          picked.kind === "transcode" &&
          Boolean(
            picked.video.width &&
              picked.video.height &&
              picked.video.width % 2 === 0 &&
              picked.video.height % 2 === 0,
          );
        const directMeta =
          picked.kind === "progressive" &&
          (network === "instagram" ? isInstagramCdnUrl(picked.video.url) : isFacebookCdnUrl(picked.video.url));
        const url = directMeta
          ? metaDirectDownloadUrl(picked.video.url)
          : picked.kind === "transcode"
            ? tunnelUrl({
                kind: "fb_transcode",
                videoUrl: picked.video.url,
                ...(picked.audio ? { audioUrl: picked.audio.url } : {}),
                ...cdnOpt,
                ...headersOpt,
                ...(picked.video.vcodec ? { vcodec: picked.video.vcodec } : {}),
                ...(picked.video.width ? { width: picked.video.width } : {}),
                ...(picked.video.height ? { height: picked.video.height } : {}),
                ...(copyAudio ? { copyAudio: true } : {}),
                ...(evenDimensions ? { evenDimensions: true } : {}),
                ...(duration ? { duration } : {}),
                filename,
                ext: "mp4",
              })
            : picked.kind === "mux"
              ? tunnelUrl({
                  kind: "fb_mux",
                  videoUrl: picked.video.url,
                  audioUrl: picked.audio.url,
                  ...(fallbackUrl ? { fallbackUrl } : {}),
                  ...cdnOpt,
                  ...headersOpt,
                  filename,
                  ext,
                })
              : tunnelUrl({
                  kind: "fb_video",
                  url: picked.video.url,
                  ...cdnOpt,
                  ...headersOpt,
                  filename,
                  ext,
                });
        const cover = pickThumbnail(result.info.thumbnails, network);
        const thumbHeaders = network === "instagram" && result.info.headers ? { headers: result.info.headers } : {};
        const thumb = cover
          ? tunnelUrl({
              kind: "photo",
              cdn: network,
              ...thumbHeaders,
              url: cover.url,
              filename: `${network}-${safeId}-thumb.${cover.ext}`,
              ext: cover.ext,
            })
          : undefined;
        const audioSource = pickMetaAudio(result.info.formats, picked, network);
        const audioFilename = audioSource ? `${network}-${safeId}-audio.mp3` : undefined;
        const audioRawHeaders =
          audioSource && network === "instagram" ? (audioSource.http_headers ?? result.info.headers) : undefined;
        const audioHeadersOpt =
          audioRawHeaders && Object.keys(audioRawHeaders).length > 0 ? { headers: audioRawHeaders } : {};
        const audioUrl =
          audioSource && audioFilename
            ? tunnelUrl({
                kind: "video_audio",
                cdn: network,
                urls: [audioSource.url],
                ...audioHeadersOpt,
                filename: audioFilename,
                ext: "mp3",
              })
            : undefined;
        const needsPrepare = picked.kind === "transcode" || (picked.kind === "mux" && canPrepareMux);
        return Response.json(
          {
            status: directMeta ? "redirect" : "tunnel",
            url,
            filename,
            ...(audioUrl && audioFilename ? { audio: audioUrl, audioFilename } : {}),
            ...(needsPrepare ? { prepare: true } : {}),
            ...(thumb ? { thumb } : {}),
          },
          { headers: NO_STORE },
        );
      }

      // A photo post (a /photo/ link, or a short link that leads to one): the plugin listed its photos.
      const photos = photoPostFrom(result.info);
      if (photos && !photos.ok) {
        log(`ytdlp: photos failed: ${photos.reason}`);
        return error(400, photos.code);
      }
      if (photos) return photoAnswer(photos.post, storyOf(result.info));

      const allowTranscode = canRender && !((result.info.duration ?? 0) > MAX_TRANSCODE_SECONDS);
      const hasDashAudio = Boolean(
        pickTikTokDashAudio({ mostsaver_audio_file_id: undefined }, result.info.dashAudios, result.info.formats),
      );
      const initialFormat = pickFormat(result.info.formats, { allowTranscode, hasDashAudio });
      if (!initialFormat) {
        log("ytdlp: resolve found no usable format");
        return error(400, "error.api.fetch.empty");
      }

      let format = initialFormat;
      let urls = mirrorUrlsFor(format, result.info.formats, result.info.playUrls);
      let dashAudio =
        isVideoOnly(format) && urls.length > 0
          ? pickTikTokDashAudio(format, result.info.dashAudios, result.info.formats)
          : null;
      let needsTranscode = allowTranscode && !isDirectTikTokCodec(format);
      let needsMux = !needsTranscode && Boolean(dashAudio);
      let fallbackFormat = needsMux
        ? pickFormat(
            result.info.formats.filter((f) => !isVideoOnly(f)),
            { allowTranscode: false },
          )
        : null;
      const dashEst = needsMux && dashAudio ? estimatedDashBytes(format, dashAudio, result.info.duration) : undefined;
      if (dashEst !== undefined && dashEst > maxMuxBytes && fallbackFormat) {
        format = fallbackFormat;
        urls = mirrorUrlsFor(format, result.info.formats, result.info.playUrls);
        dashAudio = null;
        needsTranscode = false;
        needsMux = false;
        fallbackFormat = null;
      }
      const ext =
        needsTranscode || needsMux ? "mp4" : (format.ext ?? "mp4").replace(/[^a-z0-9]/gi, "") || "mp4";
      const safeId = result.info.id.replace(/[^\w-]/g, "");
      const filename = `tiktok-${safeId}.${ext}`;
      const cookie = cookieHeader(format.cookies);
      const headers =
        format.http_headers && Object.keys(format.http_headers).length > 0
          ? format.http_headers
          : result.info.headers;
      const copyAudio = needsTranscode
        ? dashAudio
          ? isAac({ format_id: "dash_audio", url: "", acodec: dashAudio.acodec })
          : isAac(format)
        : false;
      const evenDimensions =
        needsTranscode &&
        Boolean(format.width && format.height && format.width % 2 === 0 && format.height % 2 === 0);
      const fallbackUrls = fallbackFormat
        ? mirrorUrlsFor(fallbackFormat, result.info.formats, result.info.playUrls)
        : [];
      const url = needsTranscode
        ? tunnelUrl({
            kind: "tiktok_transcode",
            source: link,
            formatId: format.format_id,
            ...(urls.length > 0 ? { urls } : {}),
            ...(dashAudio ? { audioUrls: dashAudio.urls } : {}),
            ...(urls.length > 0 && headers ? { headers } : {}),
            ...(urls.length > 0 && cookie ? { cookie } : {}),
            ...(format.vcodec ? { vcodec: format.vcodec } : {}),
            ...(format.width ? { width: format.width } : {}),
            ...(format.height ? { height: format.height } : {}),
            ...(copyAudio ? { copyAudio: true } : {}),
            ...(evenDimensions ? { evenDimensions: true } : {}),
            ...(result.info.duration ? { duration: result.info.duration } : {}),
            filename,
            ext: "mp4",
          })
        : needsMux && dashAudio
          ? tunnelUrl({
              kind: "tiktok_mux",
              source: link,
              videoUrls: urls,
              audioUrls: dashAudio.urls,
              ...(headers ? { headers } : {}),
              ...(cookie ? { cookie } : {}),
              ...(fallbackFormat ? { fallbackFormatId: fallbackFormat.format_id } : {}),
              ...(fallbackUrls.length > 0 ? { fallbackUrls } : {}),
              filename,
              ext: "mp4",
            })
          : tunnelUrl({
              kind: "video",
              source: link,
              formatId: format.format_id,
              ...(urls.length > 0 ? { urls } : {}),
              ...(urls.length > 0 && headers ? { headers } : {}),
              ...(urls.length > 0 && cookie ? { cookie } : {}),
              filename,
              ext,
            });
      const cover = pickThumbnail(result.info.thumbnails);
      const thumb = cover
        ? tunnelUrl({ kind: "photo", url: cover.url, filename: `tiktok-${safeId}-thumb.${cover.ext}`, ext: cover.ext })
        : undefined;
      const videoAudioDash = dashAudio ?? pickTikTokDashAudio(format, result.info.dashAudios, result.info.formats);
      const hasVideoAudio = Boolean(videoAudioDash) || !isVideoOnly(format);
      const audioFilename = hasVideoAudio ? `tiktok-${safeId}-audio.mp3` : undefined;
      const audioUrls = videoAudioDash ? videoAudioDash.urls : urls;
      const audioUrl =
        hasVideoAudio && audioFilename
          ? tunnelUrl({
              kind: "video_audio",
              cdn: "tiktok",
              ...(audioUrls.length > 0 ? { urls: audioUrls } : {}),
              ...(audioUrls.length > 0 && headers ? { headers } : {}),
              ...(audioUrls.length > 0 && cookie ? { cookie } : {}),
              ...(!isVideoOnly(format) ? { source: link, formatId: format.format_id } : {}),
              filename: audioFilename,
              ext: "mp3",
            })
          : undefined;
      const needsPrepare = needsTranscode || (needsMux && canPrepareMux);
      return Response.json(
        {
          status: "tunnel",
          url,
          filename,
          ...(audioUrl && audioFilename ? { audio: audioUrl, audioFilename } : {}),
          ...(needsPrepare ? { prepare: true } : {}),
          ...(thumb ? { thumb } : {}),
          ...storyOf(result.info),
        },
        { headers: NO_STORE },
      );
    } finally {
      release();
    }
  }

  async function tunnel(
    request: Request,
    id: string | null,
    prepare: boolean,
    prewarm: boolean,
    server?: IdleTimeouts,
  ): Promise<Response> {
    const entry = id ? deps.store.get(id) : undefined;
    if (!id || !entry) return plain(404, "Not found");

    const isRenderEntry =
      entry.kind === "slideshow" || entry.kind === "fb_transcode" || entry.kind === "tiktok_transcode";
    const isPreparedMux = (entry.kind === "fb_mux" || entry.kind === "tiktok_mux") && canPrepareMux;
    if (isRenderEntry || isPreparedMux) {
      if ((isRenderEntry && !canRender) || !deps.renders) return plain(404, "Not found");
      // Speculative background prewarms for CPU-heavy transcodes only run when no other user is
      // actively encoding, so preview cards never steal CPU/RAM from users who clicked Download.
      if (
        prepare &&
        prewarm &&
        (entry.kind === "fb_transcode" || entry.kind === "tiktok_transcode") &&
        !deps.renders.has?.(id) &&
        deps.renders.isEncodeIdle &&
        !deps.renders.isEncodeIdle()
      ) {
        return new Response('{"deferred":true}\n', {
          headers: { ...NO_STORE, "Content-Type": "application/x-ndjson", "Access-Control-Allow-Origin": "*" },
        });
      }
      const leave = enter(id);
      if (!leave) return tooMany();
      const job =
        entry.kind === "slideshow"
          ? deps.renders.start(id, { photos: entry.photos, audio: entry.audio })
          : entry.kind === "tiktok_mux"
            ? deps.renders.startMux!(id, {
                videoUrls: entry.videoUrls,
                audioUrls: entry.audioUrls,
                cdn: "tiktok",
                ...(entry.headers ? { headers: entry.headers } : {}),
                ...(entry.cookie ? { cookie: entry.cookie } : {}),
                ...(entry.fallbackFormatId
                  ? {
                      fallback: () =>
                        deps.download({
                          kind: "video",
                          source: entry.source,
                          formatId: entry.fallbackFormatId!,
                          urls: entry.fallbackUrls,
                          headers: entry.headers,
                          cookie: entry.cookie,
                          filename: entry.filename,
                          ext: "mp4",
                        }),
                    }
                  : {}),
              })
            : entry.kind === "fb_mux"
              ? deps.renders.startMux!(id, {
                  videoUrls: [entry.videoUrl],
                  audioUrls: [entry.audioUrl],
                  cdn: entry.cdn ?? "facebook",
                  ...(entry.headers ? { headers: entry.headers } : {}),
                  ...(entry.fallbackUrl
                    ? {
                        fallback: () =>
                          deps.download({
                            kind: "fb_video",
                            url: entry.fallbackUrl!,
                            ...(entry.cdn ? { cdn: entry.cdn } : {}),
                            ...(entry.headers ? { headers: entry.headers } : {}),
                            filename: entry.filename,
                            ext: "mp4",
                          }),
                      }
                    : {}),
                })
              : entry.kind === "tiktok_transcode"
                ? deps.renders.startTranscode(id, {
                    kind: "download",
                    download: () =>
                      deps.download({
                        kind: "video",
                        source: entry.source,
                        formatId: entry.formatId,
                        urls: entry.urls,
                        headers: entry.headers,
                        cookie: entry.cookie,
                        filename: entry.filename,
                        ext: entry.ext,
                      }),
                    ...(entry.audioUrls && entry.audioUrls.length > 0
                      ? {
                          audioDownload: () =>
                            deps.download({
                              kind: "tiktok_dash_audio",
                              urls: entry.audioUrls!,
                              headers: entry.headers,
                              cookie: entry.cookie,
                              filename: `${entry.filename}.m4a`,
                              ext: "m4a",
                            }),
                        }
                      : {}),
                    ...(entry.vcodec ? { vcodec: entry.vcodec } : {}),
                    ...(entry.width ? { width: entry.width } : {}),
                    ...(entry.height ? { height: entry.height } : {}),
                    copyAudio: entry.copyAudio,
                    evenDimensions: entry.evenDimensions,
                    duration: entry.duration,
                  })
                : deps.renders.startTranscode(id, {
                    videoUrl: entry.videoUrl,
                    audioUrl: entry.audioUrl,
                    ...(entry.cdn ? { cdn: entry.cdn } : {}),
                    ...(entry.headers ? { headers: entry.headers } : {}),
                    ...(entry.vcodec ? { vcodec: entry.vcodec } : {}),
                    ...(entry.width ? { width: entry.width } : {}),
                    ...(entry.height ? { height: entry.height } : {}),
                    copyAudio: entry.copyAudio,
                    evenDimensions: entry.evenDimensions,
                    duration: entry.duration,
                  });
      const unwatch = deps.renders.watch?.(id, prewarm ? { prewarm: true } : undefined) ?? (() => {});
      const release = () => {
        leave();
        unwatch();
      };
      return prepare ? videoProgress(request, job, release) : videoFile(request, id, entry, job, release, server);
    }

    const leave = enter(id);
    if (!leave) return tooMany();

    // Photos are light relays; videos and sounds run a process (yt-dlp, ffmpeg).
    const pool = entry.kind === "photo" ? deps.relays : deps.downloads;
    const release = await pool.acquire(downloadWaitMs, request.signal);
    if (!release) {
      leave();
      if (request.signal.aborted) return plain(499, "Client closed request");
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
    // Wait briefly for the exact byte count when it arrives out of band
    // (yt-dlp writes it on stderr around the first stdout chunk; CDN relays
    // already resolved it before returning the first chunk).
    const knownSize = download.size ? await within(download.size, sizeWaitMs) : undefined;
    if (over) return plain(499, "Client closed request");
    const contentLength =
      typeof knownSize === "number" && Number.isSafeInteger(knownSize) && knownSize >= firstChunk.byteLength
        ? knownSize
        : undefined;

    let sent = firstChunk.byteLength;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(firstChunk);
      },
      async pull(controller) {
        try {
          const next = await reader.read();
          if (!next.done) {
            if (contentLength !== undefined && sent + next.value.byteLength > contentLength) {
              finish();
              log("ytdlp: download exceeded declared length");
              controller.error(new Error("download exceeded declared length"));
              return;
            }
            sent += next.value.byteLength;
            controller.enqueue(next.value);
            return;
          }
          // The end of the bytes is not the end of the file: a download that
          // failed midway must break, not finish as complete.
          const code = await download.exited;
          const left = over; // the visitor had already gone: not a failure
          finish();
          if (code === 0 && (contentLength === undefined || sent === contentLength)) {
            controller.close();
            return;
          }
          if (!left) {
            if (code !== 0) log(`ytdlp: download failed: exit ${code}, ${failureClass(await stderrOf(download))}`);
            else log("ytdlp: download ended before declared length");
          }
          controller.error(new Error(code !== 0 ? `download exited with ${code}` : "download ended before declared length"));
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
        ...(contentLength !== undefined ? { "Content-Length": String(contentLength) } : {}),
        "Content-Disposition": `attachment; filename="${entry.filename}"`,
        // The site's preview reads the file from its own origin, as it does Cobalt's.
        "Access-Control-Allow-Origin": "*",
      },
    });
  }

  return {
    /** Bun passes its server second: a video's download uses it to outlast the idle timeout. */
    async fetch(request: Request, server?: IdleTimeouts): Promise<Response> {
      const url = new URL(request.url);
      if (request.method === "POST" && url.pathname === "/") return resolve(request);
      if (request.method === "GET" && url.pathname === "/ytdlp/tunnel") {
        return tunnel(
          request,
          url.searchParams.get("id"),
          url.searchParams.has("prepare"),
          url.searchParams.has("prewarm"),
          server,
        );
      }
      if (request.method === "GET" && url.pathname === "/health") return new Response("ok");
      return new Response("Not found", { status: 404 });
    },
  };
}
