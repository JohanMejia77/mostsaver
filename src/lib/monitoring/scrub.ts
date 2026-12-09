// Anything shaped like a link: a scheme and what follows it, "www.…", or a
// domain with a path ("tiktok.com/@a/video/1", "scontent.cdninstagram.com/v/…").
const LINK = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`]*|\bwww\.[^\s"'<>`]+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s"'<>`]*/gi;

/** A message as it may leave the server: every link cut out, at most `max` characters. */
export function scrubText(value: string, max = 300): string {
  const clean = value.replace(LINK, "[link]");
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * A page's path when it has the site's shape (a language, then slugs), or
 * "/…": an address typed by hand can carry a pasted link.
 */
export function safePath(pathname: string): string {
  return /^(?:\/[a-z0-9-]{1,64}){0,4}\/?$/i.test(pathname) ? pathname : "/…";
}
