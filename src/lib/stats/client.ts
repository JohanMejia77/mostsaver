import type { StatEvent } from "./hit";
import { STATS_VERSION } from "./version";

/**
 * Usage statistics from the page: which pages are seen and how the tools are
 * used. The page talks only to its own server (/api/stats), which checks each
 * hit and passes it to Umami on the internal network. A hit carries the
 * page's path (never its query or fragment, where the MostSaver button's
 * answer travels), the host name the visit came from, the browser's language
 * and the screen's size; an event adds the tool and its outcome in fixed
 * words. No cookie or storage is used.
 */
const ENDPOINT = "/api/stats";

/** A page sends at most this many hits: its views and the uses of its tool. */
export const MAX_HITS = 50;

export type TrackerEnv = {
  post: (body: string) => void;
  /** The page's path, without its query or fragment. */
  path: () => string;
  /** The site's host name, to leave out visits from the site itself. */
  host: () => string;
  /** Where the visit came from (`document.referrer`). */
  referrer: () => string;
  language: () => string | undefined;
  screen: () => string | undefined;
  /** A browser driven by a program (`navigator.webdriver`): not a visitor. */
  automated: () => boolean;
};

export type Tracker = {
  /** A page view: the current page, or the path a navigation is going to. Counted once per path in a row. */
  page(path?: string): void;
  event(event: StatEvent): void;
};

/** The host name a visit came from, or nothing when it came from this site or from nowhere. */
export function referrerHost(referrer: string, ownHost: string): string | undefined {
  try {
    const { hostname } = new URL(referrer);
    const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");
    return hostname && bare(hostname) !== bare(ownHost) ? hostname.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

export function createTracker(env: TrackerEnv): Tracker {
  let sent = 0;
  let lastPath: string | null = null;
  // Only the first page view says where the visit came from: the next ones came from this site.
  let firstView = true;

  function send(hit: Record<string, unknown>) {
    if (sent >= MAX_HITS || env.automated()) return;
    sent += 1;
    const language = env.language();
    const screen = env.screen();
    env.post(
      JSON.stringify({ v: STATS_VERSION, ...hit, ...(language ? { language } : {}), ...(screen ? { screen } : {}) }),
    );
  }

  return {
    page(path = env.path()) {
      if (path === lastPath) return;
      lastPath = path;
      const referrer = firstView ? referrerHost(env.referrer(), env.host()) : undefined;
      firstView = false;
      send({ type: "page", path, ...(referrer ? { referrer } : {}) });
    },
    event(event) {
      send({ type: "event", path: env.path(), name: event.name, data: event.data });
    },
  };
}

const tracker = createTracker({
  post: (body) => {
    fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(
      () => {},
    );
  },
  path: () => location.pathname,
  host: () => location.hostname,
  referrer: () => document.referrer,
  language: () => navigator.language || undefined,
  screen: () => (window.screen ? `${window.screen.width}x${window.screen.height}` : undefined),
  automated: () => navigator.webdriver === true,
});

/**
 * Counts the page the visitor opened, once it has loaded, so the hit never
 * competes with the page's own files; a page prerendered in the background
 * waits until it is shown.
 */
export function trackFirstPage(): void {
  const path = location.pathname;
  const count = () => tracker.page(path);
  const whenShown = () => {
    if ((document as Document & { prerendering?: boolean }).prerendering) {
      document.addEventListener("prerenderingchange", count, { once: true });
    } else {
      count();
    }
  };
  if (document.readyState === "complete") whenShown();
  else window.addEventListener("load", whenShown, { once: true });
}

/** A navigation inside the site (src/instrumentation-client.ts), counted by the path it goes to. */
export function trackNavigation(url: string): void {
  try {
    tracker.page(new URL(url, location.href).pathname);
  } catch {
    // Not an address: nothing to count.
  }
}

/** A use of the page's tool (src/components/downloader/downloader.tsx). */
export function trackEvent(event: StatEvent): void {
  tracker.event(event);
}
