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
    if (!info || !Array.isArray(info.formats)) return { ok: false, stderr: "ERROR: no formats" };
    return { ok: true, info: { id: String(info.id ?? "video"), formats: info.formats as YtdlpFormat[] } };
  } catch {
    return { ok: false, stderr: "ERROR: unreadable yt-dlp output" };
  }
}
