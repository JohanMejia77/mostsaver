import type { Hit } from "./hit";

/**
 * Who sent a hit, as the site's server sees it. Umami uses both on arrival and
 * keeps neither: the address gives the approximate place (country, region,
 * city) and, with the browser, a visitor code that changes every month.
 */
export type Visitor = { ip?: string; userAgent: string };

/** The Umami website the hits count for, and the site's host name. */
export type UmamiSite = { website: string; hostname: string };

export type StatsSender = { send(hit: Hit, visitor: Visitor): Promise<void> };

/**
 * The body of Umami's POST /api/send for a checked hit: a page view, or an
 * event named on its page. The page goes as its path alone, and the referrer
 * as its host name alone: Umami would keep a query or a fragment.
 */
export function umamiBody(hit: Hit, visitor: Visitor, site: UmamiSite) {
  return {
    type: "event" as const,
    payload: {
      website: site.website,
      hostname: site.hostname,
      url: hit.path,
      ...(hit.referrer ? { referrer: `https://${hit.referrer}/` } : {}),
      ...(hit.language ? { language: hit.language } : {}),
      ...(hit.screen ? { screen: hit.screen } : {}),
      ...(hit.event ? { name: hit.event.name, data: hit.event.data } : {}),
      ...(visitor.ip ? { ip: visitor.ip } : {}),
      userAgent: visitor.userAgent,
    },
  };
}

/**
 * Sends hits to Umami on the internal network. A hit that does not arrive is
 * lost, never retried: `onFailure` hears why in fixed words.
 */
export function createSender(options: {
  /** Umami's collection endpoint (`http://umami:3000/api/send`). */
  endpoint: string;
  site: UmamiSite;
  fetch?: typeof fetch;
  timeoutMs?: number;
  onFailure?: (reason: string) => void;
}): StatsSender {
  const doFetch = options.fetch ?? fetch;
  return {
    async send(hit, visitor) {
      try {
        const response = await doFetch(options.endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", "User-Agent": visitor.userAgent },
          body: JSON.stringify(umamiBody(hit, visitor, options.site)),
          signal: AbortSignal.timeout(options.timeoutMs ?? 5_000),
        });
        await response.body?.cancel();
        if (!response.ok) options.onFailure?.(`HTTP ${response.status}`);
      } catch (error) {
        options.onFailure?.(error instanceof Error && error.name === "TimeoutError" ? "timeout" : "unreachable");
      }
    },
  };
}
