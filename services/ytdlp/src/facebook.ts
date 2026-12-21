import { isFacebookUrl } from "./hosts";

/**
 * User-Agent yt-dlp's Facebook extractor uses on media downloads so fbcdn.net
 * does not apply browser-level throttling.
 */
export const FACEBOOK_MEDIA_UA = "facebookexternalhit/1.1";

/**
 * Appends `dl=1` as plain text (without re-encoding signed query parameters)
 * so Meta's CDN (`*.fbcdn.net` / `*.cdninstagram.com`) sends
 * `Content-Disposition: attachment` for direct browser downloads.
 */
export function metaDirectDownloadUrl(url: string): string {
  if (/[?&]dl=1(?:&|$)/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}dl=1`;
}

const REDIRECT_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.5",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
};

const MAX_HOPS = 5;

/**
 * Whether a Facebook link is a redirect wrapper (`fb.watch/…` or `/share/…`)
 * that yt-dlp's `facebook,facebook:reel` extractors do not match directly.
 * Expanding them here keeps `generic` disabled and prevents SSRF.
 */
export function needsFacebookRedirect(input: string): boolean {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  if (host === "fb.watch") return true;
  return /^\/share(?:\/|$)/i.test(url.pathname);
}

/** Normalizes `/reels/<digits>` (plural) to `/reel/<digits>/`, which yt-dlp's `facebook:reel` extractor matches. */
export function normalizeFacebookUrl(input: string): string {
  const url = new URL(input);
  const pluralReel = /^\/reels\/(\d+)(?:\/|$)/i.exec(url.pathname);
  if (pluralReel) {
    url.pathname = `/reel/${pluralReel[1]}/`;
  }
  return url.href;
}

function isLoginWall(input: string): boolean {
  try {
    const path = new URL(input).pathname;
    return /^\/(?:login|checkpoint)(?:[/.?]|$)/i.test(path);
  } catch {
    return false;
  }
}

/** Sentinel stderr emitted when a Facebook link points to a story (which requires a signed-in session). */
export const FACEBOOK_STORY_STDERR = "ERROR: [facebook] story requires login";

function isFacebookStory(input: string): boolean {
  try {
    const url = new URL(input);
    if (/^\/stories(?:\/|$)/i.test(url.pathname)) return true;
    if (isLoginWall(input)) {
      const next = url.searchParams.get("next");
      if (next && isFacebookUrl(next) && /^\/stories(?:\/|$)/i.test(new URL(next).pathname)) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

function linkHeaderTarget(header: string | null): string | null {
  if (!header) return null;
  const match = /<([^>]+)>/.exec(header);
  return match?.[1] ?? null;
}

export type ExpandFacebookResult = { ok: true; url: string } | { ok: false; stderr: string };

/**
 * Resolves `fb.watch` and `/share/` links to their final Facebook video/reel
 * URL while staying strictly on `FACEBOOK_HOSTS`. Non-redirect Facebook URLs
 * are normalized without any network request.
 */
export async function expandFacebookUrl(
  input: string,
  options: { timeoutMs: number; fetch?: typeof fetch },
): Promise<ExpandFacebookResult> {
  if (!isFacebookUrl(input)) return { ok: false, stderr: "ERROR: Unsupported URL" };
  if (isFacebookStory(input)) return { ok: false, stderr: FACEBOOK_STORY_STDERR };
  if (!needsFacebookRedirect(input)) return { ok: true, url: normalizeFacebookUrl(input) };

  const doFetch = options.fetch ?? fetch;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs);

  let current = input;
  try {
    for (let hop = 0; hop < MAX_HOPS; hop += 1) {
      if (!isFacebookUrl(current)) return { ok: false, stderr: "ERROR: Unsupported URL" };
      if (isFacebookStory(current)) return { ok: false, stderr: FACEBOOK_STORY_STDERR };
      if (isLoginWall(current)) return { ok: false, stderr: "ERROR: [facebook] login required" };

      let response: Response;
      try {
        response = await doFetch(current, {
          method: "GET",
          headers: REDIRECT_HEADERS,
          redirect: "manual",
          signal: controller.signal,
        });
      } catch {
        return {
          ok: false,
          stderr: timedOut ? "ERROR: yt-dlp timed out" : "ERROR: Unable to download webpage",
        };
      }
      response.body?.cancel().catch(() => {});

      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        let next: string;
        try {
          next = new URL(location, current).href;
        } catch {
          return { ok: false, stderr: "ERROR: Unsupported URL" };
        }
        if (!isFacebookUrl(next)) return { ok: false, stderr: "ERROR: Unsupported URL" };
        if (isFacebookStory(next)) return { ok: false, stderr: FACEBOOK_STORY_STDERR };
        if (isLoginWall(next)) return { ok: false, stderr: "ERROR: [facebook] login required" };
        current = next;
        if (!needsFacebookRedirect(current)) {
          return { ok: true, url: normalizeFacebookUrl(current) };
        }
        continue;
      }

      if (response.status === 404 || response.status === 410) {
        return { ok: false, stderr: "ERROR: [facebook] Video is not available" };
      }
      if (!response.ok) {
        return { ok: false, stderr: `ERROR: Unable to download webpage: HTTP Error ${response.status}` };
      }

      // Some short links (fb.watch) return 200 with a canonical Link header instead of 302.
      const linkTarget = linkHeaderTarget(response.headers.get("link"));
      if (linkTarget) {
        let next: string;
        try {
          next = new URL(linkTarget, current).href;
        } catch {
          return { ok: false, stderr: "ERROR: Unsupported URL" };
        }
        if (!isFacebookUrl(next)) return { ok: false, stderr: "ERROR: Unsupported URL" };
        if (isFacebookStory(next)) return { ok: false, stderr: FACEBOOK_STORY_STDERR };
        if (isLoginWall(next)) return { ok: false, stderr: "ERROR: [facebook] login required" };
        current = next;
        if (!needsFacebookRedirect(current)) {
          return { ok: true, url: normalizeFacebookUrl(current) };
        }
        continue;
      }

      // A 200 on /share/ or fb.watch with no redirect means Facebook served its "content unavailable" page.
      return { ok: false, stderr: "ERROR: [facebook] Video is not available" };
    }
    return { ok: false, stderr: "ERROR: [facebook] Too many redirects" };
  } finally {
    clearTimeout(timer);
  }
}
