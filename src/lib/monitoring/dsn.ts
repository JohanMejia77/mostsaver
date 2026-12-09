/** Where a Sentry project takes events, from its DSN. */
export type Dsn = {
  /** The DSN's key: it only lets events in. */
  publicKey: string;
  /** The project's envelope endpoint. */
  envelopeUrl: string;
};

/**
 * Reads a DSN (`https://<key>@<host>/<project>`, with a path before the
 * project on a self-hosted Sentry), or null when it is missing or malformed.
 */
export function parseDsn(value: string | undefined): Dsn | null {
  if (!value?.trim()) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const segments = url.pathname.split("/").filter(Boolean);
  const projectId = segments.pop();
  if (!url.username || !projectId || !/^\d+$/.test(projectId)) return null;
  const prefix = segments.length > 0 ? `/${segments.join("/")}` : "";
  return {
    publicKey: decodeURIComponent(url.username),
    envelopeUrl: `${url.protocol}//${url.host}${prefix}/api/${projectId}/envelope/`,
  };
}
