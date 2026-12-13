import type { YtdlpFormat } from "./formats";

/**
 * This service's yt-dlp plugin (plugins/mostsaver): TikTok's own extractor for
 * /video/ links (videos, photo posts and stories), with each post's photos and
 * whether it is a story added to its answer…
 */
export const POST_EXTRACTOR = "MostSaverTikTok";
/** …and the same for /photo/ links, which no built-in extractor takes. */
export const PHOTO_EXTRACTOR = "MostSaverTikTokPhoto";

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

/** Prefix of yt-dlp's single progress line, used to learn the exact Content-Length from TikTok. */
export const SIZE_PREFIX = "mostsaver-size:";

/**
 * A download with yt-dlp's own client, written to stdout. TikTok refuses the
 * format URL when another client replays yt-dlp's headers and cookies, so the
 * service relays this output instead of fetching the URL itself. One progress
 * line on stderr (`--progress-delta 3600` prints the first chunk's status and
 * stays quiet until the end) carries the exact `Content-Length` from TikTok.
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
  /** Only for photo posts (the plugin), in the post's order. */
  photos?: YtdlpPhoto[];
  /** Seconds: a video's length, or a photo post's sound. */
  duration?: number;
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

/** Runs yt-dlp on one link; the link goes after `--` so it can never be read as an option. */
export async function runYtdlp(
  url: string,
  options: { bin: string; timeoutMs: number; pluginDir: string },
): Promise<YtdlpResult> {
  const proc = Bun.spawn([options.bin, ...resolveArgs(options.pluginDir), "--", url], {
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill("SIGKILL");
  }, options.timeoutMs);

  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  clearTimeout(timer);

  if (timedOut) return { ok: false, stderr: "ERROR: yt-dlp timed out" };
  if (code !== 0) return { ok: false, stderr };
  try {
    const info = JSON.parse(stdout) as {
      id?: unknown;
      formats?: unknown;
      mostsaver_photos?: unknown;
      mostsaver_story?: unknown;
      duration?: unknown;
    } | null;
    const photos = photosOf(info?.mostsaver_photos);
    // yt-dlp can print "null" and exit 0 when no extractor takes the link; its reason is on stderr
    if (!info || (!Array.isArray(info.formats) && !photos)) return { ok: false, stderr: stderr || "ERROR: no formats" };
    return {
      ok: true,
      info: {
        id: String(info.id ?? "video"),
        formats: Array.isArray(info.formats) ? (info.formats as YtdlpFormat[]) : [],
        ...(photos ? { photos } : {}),
        ...(typeof info.duration === "number" && info.duration > 0 ? { duration: info.duration } : {}),
        ...(typeof info.mostsaver_story === "boolean" ? { story: info.mostsaver_story } : {}),
      },
    };
  } catch {
    return { ok: false, stderr: "ERROR: unreadable yt-dlp output" };
  }
}
