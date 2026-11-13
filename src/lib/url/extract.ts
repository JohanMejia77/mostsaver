import { NETWORKS } from "@/lib/tools/registry";

/** URL characters only (RFC 3986), so emojis and quotes end the match. */
const HTTP_URL = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/i;
const TRAILING_PUNCTUATION = /[.,;:!?)'\]]+$/;

const KNOWN_HOSTS = new Set(NETWORKS.flatMap((n) => n.hosts));

function trimTrailing(candidate: string): string {
  return candidate.replace(TRAILING_PUNCTUATION, "");
}

/**
 * Pulls the first link out of whatever the person pasted: a bare link, the
 * text an app's "share" button produces, or a link missing its `https://`
 * when it starts with a known network host. Returns null when there is none.
 */
export function extractUrl(text: string): string | null {
  const match = text.match(HTTP_URL);
  if (match) return trimTrailing(match[0]);

  for (const token of text.trim().split(/\s+/)) {
    const candidate = trimTrailing(token);
    const host = candidate.split("/")[0]?.toLowerCase();
    if (host && KNOWN_HOSTS.has(host)) return `https://${candidate}`;
  }
  return null;
}
