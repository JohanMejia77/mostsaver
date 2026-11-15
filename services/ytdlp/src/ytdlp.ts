import type { YtdlpFormat } from "./formats";

/**
 * Metadata only, TikTok's extractors only, no user config or cache. Never
 * `--impersonate` or anything else that works around TikTok's protections.
 */
export const YTDLP_ARGS = [
  "--ignore-config",
  "--no-playlist",
  "--no-cache-dir",
  "--no-warnings",
  "--use-extractors",
  "TikTok,vm.tiktok",
  "--dump-single-json",
  "--no-download",
] as const;

/**
 * A download with yt-dlp's own client, written to stdout. TikTok refuses the
 * format URL when another client replays yt-dlp's headers and cookies, so the
 * service relays this output instead of fetching the URL itself.
 */
export const DOWNLOAD_ARGS = [
  "--ignore-config",
  "--no-playlist",
  "--no-cache-dir",
  "--no-warnings",
  "--quiet",
  "--no-progress",
  "--no-part",
  "--use-extractors",
  "TikTok,vm.tiktok",
] as const;

export interface Download {
  stdout: ReadableStream<Uint8Array>;
  kill(): void;
  exited: Promise<number>;
  /** What yt-dlp wrote to stderr (its last 4 KB), once it exits. */
  stderr?: Promise<string>;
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
  // Read as it comes, so yt-dlp never blocks on a full pipe; only the tail is kept.
  const stderr = new Response(proc.stderr).text().then(
    (text) => text.slice(-4096),
    () => "",
  );
  const timer = setTimeout(() => proc.kill("SIGKILL"), options.maxMs);
  const exited = proc.exited.finally(() => clearTimeout(timer));
  return { stdout: proc.stdout, kill: () => proc.kill("SIGKILL"), exited, stderr };
}

export type YtdlpResult =
  | { ok: true; info: { id: string; formats: YtdlpFormat[] } }
  | { ok: false; stderr: string };

/** Runs yt-dlp on one link; the link goes after `--` so it can never be read as an option. */
export async function runYtdlp(
  url: string,
  options: { bin: string; timeoutMs: number },
): Promise<YtdlpResult> {
  const proc = Bun.spawn([options.bin, ...YTDLP_ARGS, "--", url], {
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
    const info = JSON.parse(stdout) as { id?: unknown; formats?: unknown } | null;
    // yt-dlp can print "null" and exit 0 when no extractor takes the link; its reason is on stderr
    if (!info || !Array.isArray(info.formats)) return { ok: false, stderr: stderr || "ERROR: no formats" };
    return { ok: true, info: { id: String(info.id ?? "video"), formats: info.formats as YtdlpFormat[] } };
  } catch {
    return { ok: false, stderr: "ERROR: unreadable yt-dlp output" };
  }
}
