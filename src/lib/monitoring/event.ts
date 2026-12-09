import type { DebugImage, StackFrame } from "./stack";

export type EventLevel = "error" | "warning";

export type SentryException = {
  type: string;
  value: string;
  stacktrace?: { frames: StackFrame[] };
  mechanism?: { type: string; handled: boolean };
};

/**
 * The fields of an event MostSaver sends to Sentry. Every event is built here
 * field by field (src/lib/monitoring/reporter.ts): nothing an SDK might add
 * (cookies, headers, IP addresses, request bodies, breadcrumbs) ever leaves.
 */
export type SentryEvent = {
  event_id: string;
  /** Seconds since the epoch. */
  timestamp: number;
  platform: "javascript" | "node";
  level: EventLevel;
  environment: string;
  release?: string;
  exception?: { values: SentryException[] };
  message?: { formatted: string };
  fingerprint?: string[];
  tags?: Record<string, string>;
  /** How many events like this one were held back since the last that went. */
  extra?: { held_back: number };
  contexts?: { runtime: { name: string; version: string } };
  /** A page's address without query or fragment, and the browser that showed it. */
  request?: { url: string; headers?: { "User-Agent": string } };
  debug_meta?: { images: DebugImage[] };
  sdk: { name: string; version: string };
};

export const SDK = { name: "mostsaver.monitoring", version: "1.0.0" } as const;

export function newEventId(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

/** One event in Sentry's envelope format: the envelope's header, the item's header, the event. */
export function toEnvelope(event: SentryEvent, now = new Date()): string {
  return [
    JSON.stringify({ event_id: event.event_id, sent_at: now.toISOString() }),
    JSON.stringify({ type: "event" }),
    JSON.stringify(event),
  ].join("\n") + "\n";
}
