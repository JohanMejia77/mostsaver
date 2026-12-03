/**
 * Instagram's own pages at the top of the site. No username can take these
 * words, so a link or a page there is never a profile.
 */
export const INSTAGRAM_RESERVED_PATHS = [
  "about",
  "accounts",
  "ads",
  "ajax",
  "api",
  "ar",
  "challenge",
  "create",
  "data",
  "developer",
  "direct",
  "directory",
  "emails",
  "explore",
  "graphql",
  "legal",
  "lite",
  "locations",
  "nametag",
  "notifications",
  "oauth",
  "p",
  "popular",
  "press",
  "privacy",
  "qr",
  "reel",
  "reels",
  "session",
  "settings",
  "static",
  "stories",
  "terms",
  "threads",
  "topics",
  "tv",
  "web",
  "your_activity",
] as const;

/** A profile's tabs, which keep its header (and its picture) on screen. */
export const INSTAGRAM_PROFILE_TABS = ["reels", "tagged", "saved", "followers", "following"] as const;

/**
 * A profile's address: `/<username>/`, or one of its tabs. A username has up
 * to 30 letters, digits, periods and underscores. The MostSaver button runs
 * this same expression on instagram.com (its `source`), so it stays one
 * regular expression with no lookbehind.
 */
export const INSTAGRAM_PROFILE_PATH = new RegExp(
  `^/(?!(?:${INSTAGRAM_RESERVED_PATHS.join("|")})(?:/|$))([\\w.]{1,30})(?:/(?:${INSTAGRAM_PROFILE_TABS.join("|")}))?/?$`,
  "i",
);

/** The username a profile's address names, or null when the address is not a profile's. */
export function instagramProfileName(pathname: string): string | null {
  return INSTAGRAM_PROFILE_PATH.exec(pathname)?.[1] ?? null;
}
