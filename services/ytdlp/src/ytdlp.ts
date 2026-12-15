import { expandFacebookUrl } from "./facebook";
import type { YtdlpDashAudio, YtdlpFormat, YtdlpThumbnail } from "./formats";
import { networkOf } from "./hosts";

/**
 * This service's yt-dlp plugin (plugins/mostsaver): TikTok's own extractor for
 * /video/ links (videos, photo posts and stories), with each post's photos and
 * whether it is a story added to its answer…
 */
export const POST_EXTRACTOR = "MostSaverTikTok";
/** …and the same for /photo/ links, which no built-in extractor takes. */
export const PHOTO_EXTRACTOR = "MostSaverTikTokPhoto";
/** Built-in yt-dlp extractors for Facebook videos and reels (never `generic`). */
export const FACEBOOK_EXTRACTORS = "facebook,facebook:reel";
/** Built-in yt-dlp extractor for Instagram reels and video posts (never `generic`). */
export const INSTAGRAM_EXTRACTORS = "instagram";

/**
 * Metadata only, TikTok's extractors only (this service's plugin in place of
 * yt-dlp's TikTok extractor, and short links), no user config, cache or other
 * plugins. A photo post without a sound has no format at all, so a missing
 * format is no error here: the service decides. Never `--impersonate`.
 */
export function resolveArgs(pluginDir: string): string[] {
  return [
    "--ignore-config",
    "--no-playlist",
    "--no-cache-dir",
    "--no-warnings",
    "--no-plugin-dirs",
    "--plugin-dirs",
    pluginDir,
    // Listed first, the plugin's extractor takes /video/ links before anything else could.
    "--use-extractors",
    `${POST_EXTRACTOR},vm.tiktok,${PHOTO_EXTRACTOR}`,
    "--ignore-no-formats-error",
    "--dump-single-json",
    "--no-download",
  ];
}

/**
 * Metadata only for Facebook videos and reels: only yt-dlp's Facebook
 * extractors (short/share links are expanded safely in `facebook.ts` first so
 * `generic` is never enabled). Never `--impersonate`.
 */
export function facebookResolveArgs(): string[] {
  return [
    "--ignore-config",
    "--no-playlist",
    "--no-cache-dir",
    "--no-warnings",
    "--no-plugin-dirs",
    "--use-extractors",
    FACEBOOK_EXTRACTORS,
    "--dump-single-json",
    "--no-download",
  ];
}

/**
 * Metadata only for public Instagram reels and videos: only yt-dlp's built-in
 * Instagram extractor (never `generic`, never `--impersonate`).
 */
export function instagramResolveArgs(): string[] {
  return [
    "--ignore-config",
    "--no-playlist",
    "--no-cache-dir",
    "--no-warnings",
    "--no-plugin-dirs",
    "--use-extractors",
    INSTAGRAM_EXTRACTORS,
    "--dump-single-json",
    "--no-download",
  ];
}

/** Prefix of yt-dlp's single progress line, used to learn the exact Content-Length from TikTok. */
export const SIZE_PREFIX = "mostsaver-size:";

/**
 * Fallback download with yt-dlp's own client, written to stdout when direct CDN
 * replay is unavailable or rejected. Fixed 64 KB reads (`--buffer-size 64K
 * --no-resize-buffer`) avoid yt-dlp's dynamic block size growing to 4 MB and
 * stalling the pipe between TikTok and the visitor. One progress line on stderr
 * (`--progress-delta 3600` prints the first chunk's status and stays quiet
 * until the end) carries the exact `Content-Length` from TikTok.
 */
export const DOWNLOAD_ARGS = [
  "--ignore-config",
  "--no-playlist",
  "--no-cache-dir",
  "--no-warnings",
  "--quiet",
  "--progress",
  "--newline",
  "--progress-delta",
  "3600",
  "--progress-template",
  `download:${SIZE_PREFIX}%(progress.status)s:%(progress.total_bytes)s`,
  "--buffer-size",
  "64K",
  "--no-resize-buffer",
  "--no-part",
  "--use-extractors",
  "TikTok,vm.tiktok",
] as const;

export interface Download {
  stdout: ReadableStream<Uint8Array>;
  kill(): void;
  exited: Promise<number>;
  /** Exact file size in bytes once known (before or with the first bytes), or undefined when unknown. */
  size?: Promise<number | undefined>;
  /** What yt-dlp wrote to stderr (its last 4 KB), once it exits. */
  stderr?: Promise<string>;
}

function parseByteSize(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!/^[1-9]\d*$/.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : undefined;
}

export function startDownload(
  source: string,
  formatId: string,
  options: { bin: string; maxMs: number },
): Download {
  const proc = Bun.spawn([options.bin, ...DOWNLOAD_ARGS, "-f", formatId, "-o", "-", "--", source], {
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });
  let resolveSize!: (bytes: number | undefined) => void;
  let sizeSettled = false;
  const settleSize = (bytes: number | undefined) => {
    if (sizeSettled) return;
    sizeSettled = true;
    resolveSize(bytes);
  };
  const size = new Promise<number | undefined>((resolve) => {
    resolveSize = resolve;
  });

  // Read as it comes, so yt-dlp never blocks on a full pipe; progress lines
  // yield the exact size and stay out of the error tail kept for logs.
  const stderr = (async () => {
    const reader = proc.stderr.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    let tail = "";
    const handleLine = (line: string, withNewline: boolean) => {
      if (line.startsWith(SIZE_PREFIX)) {
        const rest = line.slice(SIZE_PREFIX.length);
        if (rest.startsWith("downloading:")) settleSize(parseByteSize(rest.slice("downloading:".length)));
        return;
      }
      tail += withNewline ? `${line}\n` : line;
      if (tail.length > 8192) tail = tail.slice(-4096);
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        const lines = pending.split(/\r?\n/);
        pending = lines.pop() ?? "";
        for (const line of lines) handleLine(line, true);
      }
      pending += decoder.decode();
      if (pending) handleLine(pending, false);
    } catch {
      // process killed or pipe closed
    } finally {
      settleSize(undefined);
    }
    return tail.slice(-4096);
  })();

  const timer = setTimeout(() => proc.kill("SIGKILL"), options.maxMs);
  const exited = proc.exited.finally(() => clearTimeout(timer));
  return { stdout: proc.stdout, kill: () => proc.kill("SIGKILL"), exited, size, stderr };
}

/** A photo of a photo post as the plugin lists it: TikTok's URLs for it, and its size. */
export interface YtdlpPhoto {
  urls: string[];
  width?: number;
  height?: number;
}

export interface YtdlpInfo {
  id: string;
  formats: YtdlpFormat[];
  /** Video cover thumbnails listed by yt-dlp. */
  thumbnails?: YtdlpThumbnail[];
  /** Additional CDN mirrors for `play` from `PlayAddrStruct.UrlList` (the plugin). */
  playUrls?: string[];
  /** Separate TikTok DASH audio tracks from `video.bitrateAudioInfo` (the plugin). */
  dashAudios?: YtdlpDashAudio[];
  /** Only for photo posts (the plugin), in the post's order. */
  photos?: YtdlpPhoto[];
  /** Seconds: a video's length, or a photo post's sound. */
  duration?: number;
  /** Top-level HTTP headers yt-dlp extracted for CDN requests (e.g. Instagram's Referer). */
  headers?: Record<string, string>;
  /** Whether the post is a story, as the plugin says; absent when it does not say. */
  story?: boolean;
}

export type YtdlpResult = { ok: true; info: YtdlpInfo } | { ok: false; stderr: string };

function photosOf(value: unknown): YtdlpPhoto[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map((photo) => {
    const { urls, width, height } = (photo ?? {}) as { urls?: unknown; width?: unknown; height?: unknown };
    return {
      urls: Array.isArray(urls) ? urls.filter((url): url is string => typeof url === "string") : [],
      ...(typeof width === "number" ? { width } : {}),
      ...(typeof height === "number" ? { height } : {}),
    };
  });
}

function thumbnailsOf(value: unknown, fallback?: unknown): YtdlpThumbnail[] | undefined {
  const list: YtdlpThumbnail[] = [];
  if (Array.isArray(value)) {
    for (const item of value) {
      const { id, url, preference } = (item ?? {}) as { id?: unknown; url?: unknown; preference?: unknown };
      if (typeof url !== "string") continue;
      list.push({
        url,
        ...(typeof id === "string" ? { id } : {}),
        ...(typeof preference === "number" ? { preference } : {}),
      });
    }
  }
  if (typeof fallback === "string" && !list.some((t) => t.url === fallback)) {
    list.push({ id: "thumbnail", url: fallback });
  }
  return list.length > 0 ? list : undefined;
}

function stringsOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list = value.filter((item): item is string => typeof item === "string");
  return list.length > 0 ? list : undefined;
}

function dashAudiosOf(value: unknown): YtdlpDashAudio[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list: YtdlpDashAudio[] = [];
  for (const item of value) {
    const { urls, acodec, bitrate, quality, file_id } = (item ?? {}) as {
      urls?: unknown;
      acodec?: unknown;
      bitrate?: unknown;
      quality?: unknown;
      file_id?: unknown;
    };
    const validUrls = Array.isArray(urls) ? urls.filter((u): u is string => typeof u === "string") : [];
    if (validUrls.length === 0) continue;
    list.push({
      urls: validUrls,
      ...(typeof acodec === "string" && acodec ? { acodec } : {}),
      ...(typeof bitrate === "number" && Number.isFinite(bitrate) && bitrate > 0 ? { bitrate } : {}),
      ...(typeof quality === "number" && Number.isFinite(quality) ? { quality } : {}),
      ...(typeof file_id === "string" && file_id ? { fileId: file_id } : {}),
    });
  }
  return list.length > 0 ? list : undefined;
}

function headersOf(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === "string" && !/[\r\n]/.test(k) && !/[\r\n]/.test(v)) out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

type RawYtdlpJson = {
  id?: unknown;
  formats?: unknown;
  entries?: unknown;
  thumbnail?: unknown;
  thumbnails?: unknown;
  http_headers?: unknown;
  mostsaver_play_urls?: unknown;
  mostsaver_dash_audios?: unknown;
  mostsaver_photos?: unknown;
  mostsaver_story?: unknown;
  duration?: unknown;
};

/** Runs yt-dlp on one link; the link goes after `--` so it can never be read as an option. */
export async function runYtdlp(
  url: string,
  options: { bin: string; timeoutMs: number; pluginDir: string; fetch?: typeof fetch },
): Promise<YtdlpResult> {
  const network = networkOf(url);
  let targetUrl = url;
  let remainingMs = options.timeoutMs;
  if (network === "facebook") {
    const started = Date.now();
    const expanded = await expandFacebookUrl(url, { timeoutMs: options.timeoutMs, fetch: options.fetch });
    if (!expanded.ok) return expanded;
    targetUrl = expanded.url;
    remainingMs = options.timeoutMs - (Date.now() - started);
    if (remainingMs <= 0) return { ok: false, stderr: "ERROR: yt-dlp timed out" };
  }

  const args =
    network === "facebook"
      ? facebookResolveArgs()
      : network === "instagram"
        ? instagramResolveArgs()
        : resolveArgs(options.pluginDir);
  const proc = Bun.spawn([options.bin, ...args, "--", targetUrl], {
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill("SIGKILL");
  }, remainingMs);

  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  clearTimeout(timer);

  if (timedOut) return { ok: false, stderr: "ERROR: yt-dlp timed out" };
  if (code !== 0) return { ok: false, stderr };
  try {
    const parsed = JSON.parse(stdout) as RawYtdlpJson | null;
    const firstEntry =
      parsed && !Array.isArray(parsed.formats) && Array.isArray(parsed.entries)
        ? (parsed.entries.find(
            (entry): entry is RawYtdlpJson =>
              Boolean(entry) && typeof entry === "object" && Array.isArray((entry as RawYtdlpJson).formats),
          ) ?? null)
        : null;
    const info = firstEntry ?? parsed;
    const photos = photosOf(info?.mostsaver_photos);
    const thumbnails = thumbnailsOf(info?.thumbnails, info?.thumbnail);
    const playUrls = stringsOf(info?.mostsaver_play_urls);
    const dashAudios = dashAudiosOf(info?.mostsaver_dash_audios);
    const headers = headersOf(info?.http_headers);
    // yt-dlp can print "null" and exit 0 when no extractor takes the link; its reason is on stderr
    if (!info || (!Array.isArray(info.formats) && !photos)) return { ok: false, stderr: stderr || "ERROR: no formats" };
    return {
      ok: true,
      info: {
        id: String(info.id ?? "video"),
        formats: Array.isArray(info.formats) ? (info.formats as YtdlpFormat[]) : [],
        ...(thumbnails ? { thumbnails } : {}),
        ...(playUrls ? { playUrls } : {}),
        ...(dashAudios ? { dashAudios } : {}),
        ...(photos ? { photos } : {}),
        ...(headers ? { headers } : {}),
        ...(typeof info.duration === "number" && info.duration > 0 ? { duration: info.duration } : {}),
        ...(typeof info.mostsaver_story === "boolean" ? { story: info.mostsaver_story } : {}),
      },
    };
  } catch {
    return { ok: false, stderr: "ERROR: unreadable yt-dlp output" };
  }
}
