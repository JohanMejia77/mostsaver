const COOKIE_ATTRIBUTES = new Set([
  "domain",
  "path",
  "expires",
  "max-age",
  "secure",
  "httponly",
  "samesite",
  "priority",
  "version",
]);

/**
 * Unquotes a value encoded by Python's `http.cookies.SimpleCookie.value_encode`
 * (which yt-dlp uses when serializing `format.cookies` in `--dump-single-json`).
 * Values with characters such as `=` (for example base64 `tt_chain_token`) are
 * wrapped in double quotes with `\"`, `\\` and `\ooo` octal escapes; HTTP
 * `Cookie` request headers must send the raw unquoted value.
 */
function unquoteCookieValue(value: string): string {
  if (value.length < 2 || !value.startsWith('"') || !value.endsWith('"')) return value;
  return value.slice(1, -1).replace(/\\([0-3][0-7]{2}|.)/g, (_match, seq: string) => {
    if (seq.length === 3 && /^[0-3][0-7]{2}$/.test(seq)) {
      return String.fromCharCode(parseInt(seq, 8));
    }
    return seq;
  });
}

/**
 * Turns the cookie string yt-dlp attaches to a format
 * (`ttwid=…; Domain=.tiktok.com; Path=/; tt_chain_token="…=="; …`)
 * into a `Cookie` request header (`ttwid=…; tt_chain_token=…==`).
 */
export function cookieHeader(raw: string | undefined): string {
  if (!raw) return "";
  const pairs: string[] = [];
  for (const part of raw.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq).trim();
    if (!name || COOKIE_ATTRIBUTES.has(name.toLowerCase())) continue;
    const value = unquoteCookieValue(trimmed.slice(eq + 1).trim());
    if (/[\r\n]/.test(name) || /[\r\n]/.test(value)) continue;
    pairs.push(`${name}=${value}`);
  }
  return pairs.join("; ");
}
