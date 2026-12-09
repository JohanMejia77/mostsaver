/**
 * Sends the service's failure lines to Sentry when SENTRY_DSN is set. Every
 * line is built from a fixed vocabulary (failureClass in errors.ts), so the
 * link, the video id and TikTok's file URLs never reach it. One line of each
 * kind goes every 10 minutes, with how many were held back, and at most 30 an
 * hour, so an outage at TikTok does not spend the month's quota. A retry that
 * worked is not a failure and is not sent. Downloads and photo posts' videos
 * reach the service straight from the visitor's browser, so these lines are
 * the only word of their failures.
 */

const PER_KIND_MS = 10 * 60_000;
const MAX_PER_HOUR = 30;
const SDK = { name: "mostsaver.ytdlp", version: "1.0.0" };

type Dsn = { publicKey: string; envelopeUrl: string };

function parseDsn(value: string | undefined): Dsn | null {
  if (!value?.trim()) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  const segments = url.pathname.split("/").filter(Boolean);
  const projectId = segments.pop();
  if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.username || !projectId || !/^\d+$/.test(projectId)) {
    return null;
  }
  const prefix = segments.length > 0 ? `/${segments.join("/")}` : "";
  return {
    publicKey: decodeURIComponent(url.username),
    envelopeUrl: `${url.protocol}//${url.host}${prefix}/api/${projectId}/envelope/`,
  };
}

export function createFailureReporter(options: {
  dsn: string | undefined;
  release?: string;
  fetch?: typeof fetch;
  now?: () => number;
}): ((line: string) => void) | null {
  const dsn = parseDsn(options.dsn);
  if (!dsn) return null;
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const kinds = new Map<string, { until: number; held: number }>();
  let hourStart = Number.NEGATIVE_INFINITY;
  let sentThisHour = 0;

  return (line) => {
    if (!line.startsWith("ytdlp: ") || line.startsWith("ytdlp: resolve retried")) return;
    const kindKey = line.slice(0, 200);
    const at = now();
    if (kinds.size > 200) kinds.clear();
    if (at - hourStart >= 3_600_000) {
      hourStart = at;
      sentThisHour = 0;
    }
    const kind = kinds.get(kindKey);
    if ((kind && kind.until > at) || sentThisHour >= MAX_PER_HOUR) {
      if (kind) kind.held += 1;
      else kinds.set(kindKey, { until: at, held: 1 });
      return;
    }
    sentThisHour += 1;
    kinds.set(kindKey, { until: at + PER_KIND_MS, held: 0 });

    const event = {
      event_id: crypto.randomUUID().replaceAll("-", ""),
      timestamp: at / 1000,
      platform: "node",
      level: "error",
      environment: "production",
      ...(options.release ? { release: options.release } : {}),
      message: { formatted: kindKey },
      fingerprint: [kindKey],
      tags: { runtime: "server", service: "ytdlp" },
      ...(kind?.held ? { extra: { held_back: kind.held } } : {}),
      sdk: SDK,
    };
    const envelope = [
      JSON.stringify({ event_id: event.event_id, sent_at: new Date(at).toISOString() }),
      JSON.stringify({ type: "event" }),
      JSON.stringify(event),
    ].join("\n");
    doFetch(dsn.envelopeUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${dsn.publicKey}, sentry_client=${SDK.name}/${SDK.version}`,
      },
      body: `${envelope}\n`,
      signal: AbortSignal.timeout(5_000),
    })
      .then((response) => response.body?.cancel())
      .catch(() => {});
  };
}
