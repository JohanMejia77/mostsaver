/** TikTok's hosts, the same list as the web's registry (a test keeps them in step). */
export const TIKTOK_HOSTS: readonly string[] = [
  "tiktok.com",
  "www.tiktok.com",
  "m.tiktok.com",
  "vm.tiktok.com",
  "vt.tiktok.com",
];

/**
 * The domains of TikTok's file servers. Photos and sounds are fetched only
 * from their subdomains (p16-common-sign.tiktokcdn.com, v77.tiktokcdn.com…).
 */
export const TIKTOK_CDN_DOMAINS: readonly string[] = ["tiktokcdn.com", "tiktokcdn-us.com", "tiktokcdn-eu.com"];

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

/** A short link (vm.tiktok.com/…, vt.tiktok.com/…, tiktok.com/t/…): it hides whether it leads to a video or to photos. */
export function isShortLink(input: string): boolean {
  const url = parse(input);
  if (!url || !TIKTOK_HOSTS.includes(url.hostname.toLowerCase())) return false;
  const host = url.hostname.toLowerCase();
  return host === "vm.tiktok.com" || host === "vt.tiktok.com" || /^\/t\/\w+\/?$/.test(url.pathname);
}

/** An https URL on a subdomain of TikTok's file servers, without credentials or a port. */
export function isTikTokCdnUrl(input: string): boolean {
  const url = parse(input);
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  return TIKTOK_CDN_DOMAINS.some((domain) => host.endsWith(`.${domain}`));
}
