/** TikTok's hosts, the same list as the web's registry (a test keeps them in step). */
export const TIKTOK_HOSTS: readonly string[] = [
  "tiktok.com",
  "www.tiktok.com",
  "m.tiktok.com",
  "vm.tiktok.com",
  "vt.tiktok.com",
];

/**
 * Only https links on TikTok's own hosts, without credentials or a port.
 * yt-dlp downloads almost any URL, so everything else is refused before it runs.
 */
export function isTikTokUrl(input: string): boolean {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  return TIKTOK_HOSTS.includes(url.hostname.toLowerCase());
}
