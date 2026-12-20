/** Why a video could not be prepared: too many being made right now, or anything else. */
export type PrepareFailure = "busy" | "failed";

export class PrepareError extends Error {
  constructor(readonly reason: PrepareFailure) {
    super(`video ${reason}`);
  }
}

/** The tunnel's progress address: the same file, asked to report how it is coming along. */
export function prepareUrl(href: string, options: { prewarm?: boolean } = {}): string {
  const url = new URL(href);
  url.searchParams.set("prepare", "1");
  if (options.prewarm) url.searchParams.set("prewarm", "1");
  return url.href;
}

export type PrepareOutcome = "ready" | "deferred";

async function streamPrepare(
  href: string,
  options: { onProgress?: (fraction: number) => void; signal?: AbortSignal; fetch?: typeof fetch; prewarm?: boolean } = {},
): Promise<PrepareOutcome> {
  const doFetch = options.fetch ?? fetch;
  const response = await doFetch(prepareUrl(href, { prewarm: options.prewarm }), {
    signal: options.signal,
    cache: "no-store",
  });
  if (!response.ok || !response.body) {
    response.body?.cancel().catch(() => {});
    throw new PrepareError(response.status === 429 || response.status === 503 ? "busy" : "failed");
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += value;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        let message: { progress?: unknown; ready?: unknown; deferred?: unknown; error?: unknown };
        try {
          message = JSON.parse(line) as typeof message;
        } catch {
          continue;
        }
        if (message.ready === true) return "ready";
        if (message.deferred === true) return "deferred";
        if (typeof message.error === "string") throw new PrepareError(message.error === "busy" ? "busy" : "failed");
        if (typeof message.progress === "number") options.onProgress?.(Math.min(1, Math.max(0, message.progress)));
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  // The stream ended without saying the video is ready.
  throw new PrepareError("failed");
}

/**
 * Asks the media service to make a photo post's video or prepared video and follows it:
 * the service answers one JSON line every half second ({"progress":0.42}) and a
 * last one, {"ready":true} or {"error":"busy"|"failed"}. Resolves once the
 * video can be downloaded at once; throws a PrepareError otherwise (an abort
 * through `signal` rejects with the abort's own error).
 */
export async function prepareVideo(
  href: string,
  options: { onProgress?: (fraction: number) => void; signal?: AbortSignal; fetch?: typeof fetch } = {},
): Promise<void> {
  const outcome = await streamPrepare(href, options);
  if (outcome !== "ready") throw new PrepareError("failed");
}

/**
 * Speculatively warms a prepared video while the user views the preview card.
 * Returns `"ready"` when finished or `"deferred"` when the server is busy with
 * another active user (so the background preview never steals CPU/RAM slots).
 */
export function prewarmVideo(
  href: string,
  options: { onProgress?: (fraction: number) => void; signal?: AbortSignal; fetch?: typeof fetch } = {},
): Promise<PrepareOutcome> {
  return streamPrepare(href, { ...options, prewarm: true });
}
