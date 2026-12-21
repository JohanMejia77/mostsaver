import { extractUrl } from "@/lib/url/extract";

/**
 * Query parameter names declared in `manifest.share_target.params`.
 * Prefixed so normal page links never collide with OS share launches.
 */
export const SHARE_QUERY_KEYS = {
  url: "share_url",
  text: "share_text",
  title: "share_title",
} as const;

/** Fragment prefix written locally by the service worker when intercepting a share. */
export const SHARE_HASH_PREFIX = "#share=";

/** Cap shared text so malformed or huge payloads cannot blow up URL/UI state. */
export const MAX_SHARE_LENGTH = 2048;

export interface SharedPayload {
  url?: string | null;
  text?: string | null;
  title?: string | null;
}

/**
 * Extracts the best candidate string from a Web Share Target payload.
 * Social apps (TikTok, Instagram, X, Facebook) commonly put the link inside
 * `text` alongside a caption rather than in `url`, so we prefer whichever field
 * yields a valid URL and otherwise fall back to the first non-empty text so
 * the form can still display a clear validation message.
 */
export function extractSharedInput(payload: SharedPayload): string | null {
  const candidates = [payload.url, payload.text, payload.title]
    .map((value) => (typeof value === "string" ? value.trim().slice(0, MAX_SHARE_LENGTH) : ""))
    .filter(Boolean);

  if (candidates.length === 0) return null;

  for (const candidate of candidates) {
    const found = extractUrl(candidate);
    if (found) return found;
  }

  return candidates[0] ?? null;
}

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/**
 * Reads an incoming share hand-over from either:
 * 1. `#share=...` written locally by `sw.js` (so the shared link never hits the server), or
 * 2. `?share_url=...&share_text=...&share_title=...` fallback when the service worker
 *    was not yet controlling the launch.
 *
 * Returns `null` when the location does not carry a share payload.
 */
export function parseShareFromLocation(
  hash: string,
  search: string,
): { input: string; hasShareParams: boolean } | null {
  if (hash.startsWith(SHARE_HASH_PREFIX)) {
    const decoded = safeDecode(hash.slice(SHARE_HASH_PREFIX.length));
    const input = decoded ? extractSharedInput({ text: decoded }) : null;
    return { input: input ?? "", hasShareParams: true };
  }

  if (!search) return null;

  const params = new URLSearchParams(search);
  const hasShareParams =
    params.has(SHARE_QUERY_KEYS.url) ||
    params.has(SHARE_QUERY_KEYS.text) ||
    params.has(SHARE_QUERY_KEYS.title);

  if (!hasShareParams) return null;

  const input = extractSharedInput({
    url: params.get(SHARE_QUERY_KEYS.url),
    text: params.get(SHARE_QUERY_KEYS.text),
    title: params.get(SHARE_QUERY_KEYS.title),
  });

  return { input: input ?? "", hasShareParams: true };
}
