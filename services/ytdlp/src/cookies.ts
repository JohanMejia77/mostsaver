const ATTRIBUTES = new Set(["domain", "path", "expires", "max-age", "secure", "httponly", "samesite", "priority"]);

/**
 * Turns the cookie string yt-dlp attaches to a format
 * ("ttwid=a; Domain=.tiktok.com; Path=/; …") into a Cookie header ("ttwid=a; …").
 */
export function cookieHeader(raw: string | undefined): string {
  if (!raw) return "";
  return raw
    .split(";")
    .map((part) => part.trim())
    .filter((part) => {
      const eq = part.indexOf("=");
      const name = (eq === -1 ? part : part.slice(0, eq)).trim().toLowerCase();
      return eq > 0 && !ATTRIBUTES.has(name);
    })
    .join("; ");
}
