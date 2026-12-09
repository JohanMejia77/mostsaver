import { LOCALES } from "@/lib/tools/types";
import type { Dsn } from "./dsn";
import { type EventLevel, SDK, type SentryEvent, type SentryException, newEventId, toEnvelope } from "./event";
import { safePath, scrubText } from "./scrub";
import { type StackFrame, debugIdsByFile, debugImages, parseStack } from "./stack";
import { type Throttle, createThrottle } from "./throttle";

export type ReporterOptions = {
  dsn: Dsn;
  environment: string;
  release?: string;
  fetch?: typeof fetch;
  now?: () => number;
  /** The server's own bundles' debug IDs (`globalThis._debugIds`), read when an error is reported. */
  serverDebugIds?: () => unknown;
  /** Sentry refused an event (its HTTP status) or could not be reached. */
  onSendError?: (reason: number | "network") => void;
};

/** What the route knows about the page that sent a report. */
export type PageRequest = {
  /** The Host header: scripts served under it are the site's own. */
  host: string;
  userAgent?: string;
};

export type Reporter = {
  /** A server error, thrown or rejected, with its stack and causes. */
  captureError(error: unknown, options: { mechanism: string; tags?: Record<string, string> }): Promise<void>;
  /** A failure without a stack, in fixed words, grouped by `fingerprint`. */
  captureMessage(
    message: string,
    options: { level: EventLevel; fingerprint: string[]; tags?: Record<string, string> },
  ): Promise<void>;
  /** What a page sent to /api/monitoring (src/lib/monitoring/client.ts), checked field by field. */
  captureReport(payload: unknown, page: PageRequest): Promise<void>;
};

type ErrorPart = { type: string; value: string; stack?: string };

const SEND_TIMEOUT_MS = 5_000;
const MAX_LINKED_ERRORS = 4;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOST = /^[a-z0-9.-]{1,253}(?::\d{1,5})?$/i;
// The site's scripts: hashed chunks under /_next/static/.
const CHUNK_PATH = /^\/_next\/static\/(?:[\w\-.~%[\]]+\/)*[\w\-.~%[\]]+\.m?js$/;
// Server frames that are not the site's code: a package, Node.js itself, no file.
const NOT_SERVER_APP = /\/node_modules\/|^node:|^<anonymous>$/;

/** The problems a page reports (no stack: the page says what went wrong in fixed words). */
const PROBLEMS = new Map([
  ["story_button", "MostSaver button failed"],
  ["video_prepare", "Photo post video failed"],
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorType(value: unknown): string {
  return typeof value === "string" && /^[A-Za-z_$][\w$.]{0,79}$/.test(value) ? value : "Error";
}

function cleanTags(tags: Record<string, string> | undefined): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(tags ?? {})) clean[key.slice(0, 32)] = value.slice(0, 200);
  return clean;
}

function localeTag(value: unknown): { locale?: string } {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value) ? { locale: value } : {};
}

/** An error and its causes, outermost first. */
function errorParts(error: unknown): ErrorPart[] {
  const parts: ErrorPart[] = [];
  let current: unknown = error;
  while (parts.length < MAX_LINKED_ERRORS && current !== undefined && current !== null) {
    if (typeof current !== "object") {
      parts.push({ type: "Error", value: String(current) });
      break;
    }
    const { name, message, stack, cause } = current as Record<string, unknown>;
    parts.push({
      type: errorType(name),
      value: typeof message === "string" ? message : "",
      ...(typeof stack === "string" ? { stack } : {}),
    });
    current = cause;
  }
  return parts;
}

/** A page's error and causes, as the page sent them: a list of type, message and stack. */
function reportedParts(value: unknown): ErrorPart[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 3) return null;
  const parts: ErrorPart[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.type !== "string" || typeof entry.value !== "string") return null;
    if (entry.stack !== undefined && typeof entry.stack !== "string") return null;
    parts.push({ type: entry.type, value: entry.value, ...(entry.stack ? { stack: entry.stack } : {}) });
  }
  return parts;
}

function exceptionValues(
  parts: ErrorPart[],
  framesOf: (stack: string | undefined) => StackFrame[],
  mechanism: string,
): SentryException[] {
  return parts
    .map((part, index): SentryException => {
      const frames = framesOf(part.stack);
      return {
        type: errorType(part.type),
        value: scrubText(part.value),
        ...(frames.length > 0 ? { stacktrace: { frames } } : {}),
        ...(index === 0 ? { mechanism: { type: mechanism, handled: false } } : {}),
      };
    })
    .reverse(); // Sentry lists the root cause first and the error thrown last.
}

function framesIn(values: SentryException[]): StackFrame[] {
  return values.flatMap((value) => value.stacktrace?.frames ?? []);
}

/** What makes repeats of one error the same kind for the throttle: type, message and the line that threw. */
function errorKey(values: SentryException[]): string {
  const thrown = values[values.length - 1];
  const frames = thrown?.stacktrace?.frames ?? [];
  const at = frames[frames.length - 1];
  return [thrown?.type, thrown?.value, at ? `${at.filename}:${at.lineno}:${at.colno}` : ""].join("|");
}

/**
 * A frame's file as it may leave: the site's own scripts by address without
 * query or fragment, a page of the site by a path of the site's shape, and
 * anything else only by kind (an extension, another site's script).
 */
function pageFile(raw: string, host: string): string {
  if (raw === "<anonymous>" || raw === "[native code]") return raw;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "<unknown>";
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.host !== host) return "<external>";
  if (url.pathname.startsWith("/_next/")) {
    return CHUNK_PATH.test(url.pathname) ? `${url.origin}${url.pathname}` : "<unknown>";
  }
  return `${url.origin}${safePath(url.pathname)}`;
}

function pageUrl(host: string, path: unknown): string {
  const scheme = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) ? "http" : "https";
  return `${scheme}://${host}${safePath(typeof path === "string" ? path : "/")}`;
}

function retryAfterMs(header: string | null): number {
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 3600) * 1000 : 60_000;
}

/**
 * Sends errors to Sentry, built here field by field from what is safe to
 * send: an error's type, its message with every link cut out, its stack
 * (files and lines of the site's code), the page's path without query or
 * fragment, the browser's User-Agent, and fixed words for the rest. Never a
 * pasted link, what the MostSaver button read, an IP address, cookies or
 * request bodies. Each kind of event goes at most every 10 minutes (with how
 * many were held back), and a page's reports only when one of their frames is
 * the site's own script.
 */
export function createReporter(options: ReporterOptions): Reporter {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const serverThrottle = createThrottle({ perKeyMs: 10 * 60_000, maxPerHour: 60, now });
  const pageThrottle = createThrottle({ perKeyMs: 10 * 60_000, maxPerHour: 30, now });
  let pausedUntil = 0;
  let idsSeen = -1;
  let serverIds = new Map<string, string>();

  function event(platform: SentryEvent["platform"], level: EventLevel): SentryEvent {
    return {
      event_id: newEventId(),
      timestamp: now() / 1000,
      platform,
      level,
      environment: options.environment,
      ...(options.release ? { release: options.release } : {}),
      sdk: { ...SDK },
    };
  }

  function serverDebugIds(): Map<string, string> {
    const registry = options.serverDebugIds?.();
    const count = registry && typeof registry === "object" ? Object.keys(registry).length : 0;
    if (count !== idsSeen) {
      serverIds = debugIdsByFile(registry);
      idsSeen = count;
    }
    return serverIds;
  }

  async function deliver(throttle: Throttle, key: string, sentryEvent: SentryEvent): Promise<void> {
    if (now() < pausedUntil) return;
    const verdict = throttle.take(key);
    if (!verdict.send) return;
    if (verdict.held > 0) sentryEvent.extra = { held_back: verdict.held };
    try {
      const response = await doFetch(options.dsn.envelopeUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-sentry-envelope",
          "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${options.dsn.publicKey}, sentry_client=${SDK.name}/${SDK.version}`,
        },
        body: toEnvelope(sentryEvent, new Date(now())),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        cache: "no-store",
      });
      await response.body?.cancel().catch(() => {});
      // Over quota or rate limited: wait as long as Sentry asks.
      if (response.status === 429) pausedUntil = now() + retryAfterMs(response.headers.get("retry-after"));
      if (!response.ok) options.onSendError?.(response.status);
    } catch {
      options.onSendError?.("network");
    }
  }

  return {
    captureError(error, { mechanism, tags }) {
      const parts = errorParts(error);
      if (parts.length === 0) return Promise.resolve();
      const framesOf = (stack: string | undefined) =>
        parseStack(stack).map((frame) => ({ ...frame, in_app: !NOT_SERVER_APP.test(frame.filename) }));
      const values = exceptionValues(parts, framesOf, mechanism);
      const images = debugImages(framesIn(values), serverDebugIds());
      return deliver(serverThrottle, errorKey(values), {
        ...event("node", "error"),
        exception: { values },
        tags: { runtime: "server", ...cleanTags(tags) },
        contexts: { runtime: { name: "node", version: process.version } },
        ...(images.length > 0 ? { debug_meta: { images } } : {}),
      });
    },

    captureMessage(message, { level, fingerprint, tags }) {
      return deliver(serverThrottle, fingerprint.join("|"), {
        ...event("node", level),
        message: { formatted: scrubText(message) },
        fingerprint,
        tags: { runtime: "server", ...cleanTags(tags) },
        contexts: { runtime: { name: "node", version: process.version } },
      });
    },

    captureReport(payload, page) {
      if (!isRecord(payload) || payload.v !== 1 || !HOST.test(page.host)) return Promise.resolve();
      const host = page.host.toLowerCase();
      const request = {
        url: pageUrl(host, payload.path),
        ...(page.userAgent ? { headers: { "User-Agent": page.userAgent.slice(0, 400) } } : {}),
      };
      const tags = { runtime: "browser", ...localeTag(payload.lang) };

      if (payload.kind === "problem") {
        const { problem, tool, code } = payload;
        const title = typeof problem === "string" ? PROBLEMS.get(problem) : undefined;
        if (!title || typeof problem !== "string") return Promise.resolve();
        if (typeof tool !== "string" || !/^[a-z]{1,20}-[a-z]{1,20}$/.test(tool)) return Promise.resolve();
        if (typeof code !== "string" || !/^[a-z_]{1,32}$/.test(code)) return Promise.resolve();
        const fingerprint = ["problem", problem, tool, code];
        return deliver(pageThrottle, fingerprint.join("|"), {
          ...event("javascript", "error"),
          message: { formatted: `${title}: ${tool}, ${code}` },
          fingerprint,
          tags: { ...tags, problem, tool, code },
          request,
        });
      }

      if (payload.kind !== "error") return Promise.resolve();
      const parts = reportedParts(payload.errors);
      if (!parts) return Promise.resolve();
      const mechanism = payload.mechanism === "onunhandledrejection" ? "onunhandledrejection" : "onerror";
      // Sentry tells the site's code from the libraries' once the source
      // maps are applied; what is certainly not the site's says so now.
      const framesOf = (stack: string | undefined) =>
        parseStack(stack).map((frame) => {
          const filename = pageFile(frame.filename, host);
          return {
            ...frame,
            filename,
            ...(frame.function ? { function: scrubText(frame.function, 120) } : {}),
            ...(filename.startsWith("<") || filename === "[native code]" ? { in_app: false } : {}),
          };
        });
      const values = exceptionValues(parts, framesOf, mechanism);
      const frames = framesIn(values);
      const ownScript = `//${host}/_next/static/`;
      // Only errors that went through the site's own scripts: not an
      // extension's, an injected script's or a cross-origin "Script error.".
      if (!frames.some((frame) => frame.filename.includes(ownScript))) return Promise.resolve();
      const ids = new Map<string, string>();
      if (isRecord(payload.debugIds)) {
        for (const [raw, id] of Object.entries(payload.debugIds).slice(0, 20)) {
          const file = pageFile(raw, host);
          if (typeof id === "string" && UUID.test(id) && file.includes(ownScript)) ids.set(file, id);
        }
      }
      const images = debugImages(frames, ids);
      return deliver(pageThrottle, errorKey(values), {
        ...event("javascript", "error"),
        exception: { values },
        tags: { ...tags, mechanism },
        request,
        ...(images.length > 0 ? { debug_meta: { images } } : {}),
      });
    },
  };
}
