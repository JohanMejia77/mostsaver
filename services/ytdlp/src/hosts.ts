/** TikTok's hosts, the same list as the web's registry (a test keeps them in step). */
export const TIKTOK_HOSTS: readonly string[] = [
  "tiktok.com",
  "www.tiktok.com",
  "m.tiktok.com",
  "vm.tiktok.com",
  "vt.tiktok.com",
];

/** Facebook's hosts, the same list as the web's registry (a test keeps them in step). */
export const FACEBOOK_HOSTS: readonly string[] = [
  "facebook.com",
  "www.facebook.com",
  "m.facebook.com",
  "web.facebook.com",
  "fb.watch",
];

/** Instagram's hosts, the same list as the web's registry (a test keeps them in step). */
export const INSTAGRAM_HOSTS: readonly string[] = [
  "instagram.com",
  "www.instagram.com",
];

/**
 * The domains of TikTok's file servers. Photos and sounds are fetched only
 * from their subdomains (p16-common-sign.tiktokcdn.com, v77.tiktokcdn.com…).
 */
export const TIKTOK_CDN_DOMAINS: readonly string[] = ["tiktokcdn.com", "tiktokcdn-us.com", "tiktokcdn-eu.com"];

/** The domain of Facebook's media and thumbnail file servers (video.*.fbcdn.net, scontent.*.fbcdn.net…). */
export const FACEBOOK_CDN_DOMAINS: readonly string[] = ["fbcdn.net"];

/** Meta's file servers used by Instagram videos and thumbnails (`*.cdninstagram.com` and `*.fbcdn.net`). */
export const INSTAGRAM_CDN_DOMAINS: readonly string[] = ["cdninstagram.com", "fbcdn.net"];

export type SupportedNetwork = "tiktok" | "facebook" | "instagram";

/** Domains whose media subdomains serve TikTok videos (v16-webapp-prime.tiktok.com…). */
const TIKTOK_VIDEO_DOMAINS: readonly string[] = ["tiktok.com", "tiktokv.com"];

/** Webpage and short-link hosts on tiktok.com / tiktokv.com: never direct video file servers. */
const TIKTOK_PAGE_HOSTS = new Set<string>([
  ...TIKTOK_HOSTS,
  "tiktokv.com",
  "www.tiktokv.com",
]);

function parse(input: string): URL | null {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  return url;
}

/**
 * Only https links on TikTok's own hosts, without credentials or a port.
 * yt-dlp downloads almost any URL, so everything else is refused before it runs.
 */
export function isTikTokUrl(input: string): boolean {
  const url = parse(input);
  return url !== null && TIKTOK_HOSTS.includes(url.hostname.toLowerCase());
}

/** An https URL on a subdomain of TikTok's file servers, without credentials or a port. */
export function isTikTokCdnUrl(input: string): boolean {
  const url = parse(input);
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  return TIKTOK_CDN_DOMAINS.some((domain) => host.endsWith(`.${domain}`));
}

/**
 * An https URL on TikTok's video servers: any TikTok CDN subdomain, or a media
 * subdomain of tiktok.com / tiktokv.com (such as v16-webapp-prime.tiktok.com),
 * never webpage or short-link hosts.
 */
export function isTikTokVideoUrl(input: string): boolean {
  const url = parse(input);
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  if (TIKTOK_CDN_DOMAINS.some((domain) => host.endsWith(`.${domain}`))) return true;
  if (TIKTOK_PAGE_HOSTS.has(host)) return false;
  return TIKTOK_VIDEO_DOMAINS.some((domain) => host.endsWith(`.${domain}`));
}

/** Whether `input` is on a `.tiktok.com` subdomain (matching yt-dlp's `.tiktok.com` cookies). */
export function isTikTokCookieHost(input: string): boolean {
  const url = parse(input);
  if (!url) return false;
  return url.hostname.toLowerCase().endsWith(".tiktok.com");
}

/** Only https links on Facebook's own hosts, without credentials or a port. */
export function isFacebookUrl(input: string): boolean {
  const url = parse(input);
  return url !== null && FACEBOOK_HOSTS.includes(url.hostname.toLowerCase());
}

/** An https URL on a subdomain of Facebook's file servers (`*.fbcdn.net`), without credentials or a port. */
export function isFacebookCdnUrl(input: string): boolean {
  const url = parse(input);
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  return FACEBOOK_CDN_DOMAINS.some((domain) => host.endsWith(`.${domain}`));
}

/** Only https links on Instagram's own hosts, without credentials or a port. */
export function isInstagramUrl(input: string): boolean {
  const url = parse(input);
  return url !== null && INSTAGRAM_HOSTS.includes(url.hostname.toLowerCase());
}

/** An https URL on a subdomain of Instagram's file servers (`*.cdninstagram.com` or `*.fbcdn.net`), without credentials or a port. */
export function isInstagramCdnUrl(input: string): boolean {
  const url = parse(input);
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  return INSTAGRAM_CDN_DOMAINS.some((domain) => host.endsWith(`.${domain}`));
}

/** Which supported network an https link belongs to, or null when unsupported. */
export function networkOf(input: string): SupportedNetwork | null {
  if (isTikTokUrl(input)) return "tiktok";
  if (isFacebookUrl(input)) return "facebook";
  if (isInstagramUrl(input)) return "instagram";
  return null;
}
