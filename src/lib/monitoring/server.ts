import type { EngineFailure } from "@/lib/engines/types";
import { LOCALES } from "@/lib/tools/types";
import { parseDsn } from "./dsn";
import { type Reporter, createReporter } from "./reporter";

let reporter: Reporter | null | undefined;
let warned = false;

/**
 * The server's reporter, or null without SENTRY_DSN (development, tests, a
 * server without Sentry): then nothing is sent anywhere. Read at run time;
 * the release is the build's (next.config.ts).
 */
export function serverReporter(): Reporter | null {
  if (reporter !== undefined) return reporter;
  const value = process.env.SENTRY_DSN;
  const dsn = parseDsn(value);
  if (value && !dsn) console.error("monitoring: SENTRY_DSN is not a DSN; errors are not reported");
  reporter = dsn
    ? createReporter({
        dsn,
        environment: process.env.NODE_ENV === "production" ? "production" : "development",
        release: process.env.SENTRY_RELEASE || undefined,
        serverDebugIds: () => (globalThis as { _debugIds?: unknown })._debugIds,
        onSendError: (reason) => {
          if (warned) return;
          warned = true;
          console.error(`monitoring: Sentry did not take an error report (${reason}); later failures are not logged`);
        },
      })
    : null;
  return reporter;
}

// notFound(), redirect() and rendering bail-outs travel as errors with these
// digests; they are not failures.
const NAVIGATION_DIGEST = /^(?:NEXT_|DYNAMIC_SERVER_USAGE|BAILOUT_TO_CLIENT_SIDE_RENDERING|HANGING_PROMISE_REJECTION)/;

/**
 * An error Next.js caught while rendering a page, in a route handler or in the
 * proxy (src/instrumentation.ts). Tagged with the route's file path, never
 * the requested address, which anyone can type.
 */
export async function reportRequestError(
  error: unknown,
  request: { path: string; method: string },
  context: { routePath: string; routeType: string; renderSource?: string },
): Promise<void> {
  const current = serverReporter();
  if (!current) return;
  const digest = typeof error === "object" && error !== null ? (error as { digest?: unknown }).digest : undefined;
  if (typeof digest === "string" && NAVIGATION_DIGEST.test(digest)) return;
  const locale = request.path.split(/[/?#]/)[1] ?? "";
  await current.captureError(error, {
    mechanism: "onrequesterror",
    tags: {
      route: context.routePath,
      route_type: context.routeType,
      method: request.method,
      ...(context.renderSource ? { render_source: context.renderSource } : {}),
      ...((LOCALES as readonly string[]).includes(locale) ? { locale } : {}),
    },
  });
}

const WATCHING = Symbol.for("mostsaver.monitoring.watching");

/**
 * Reports promise rejections nobody handled and exceptions nobody caught.
 * Next.js already keeps the server up after an unhandled rejection (it logs
 * it): this listener only reports it. The exception monitor only watches.
 */
export function watchProcess(): void {
  const flags = globalThis as unknown as Record<symbol, boolean | undefined>;
  if (flags[WATCHING] || !serverReporter()) return;
  flags[WATCHING] = true;
  process.on("unhandledRejection", (reason) => {
    void serverReporter()?.captureError(reason, { mechanism: "onunhandledrejection" });
  });
  process.on("uncaughtExceptionMonitor", (error) => {
    void serverReporter()?.captureError(error, { mechanism: "onuncaughtexception" });
  });
}

/**
 * An engine that gave no answer about the post (src/lib/engines/cobalt.ts):
 * down, slow, answering garbage, failing to fetch from the network, or rate
 * limited. In fixed words; the link never reaches the report.
 */
export function reportEngineFailure(engine: "cobalt" | "ytdlp", failure: EngineFailure): void {
  const current = serverReporter();
  if (!current) return;
  const detail = failure.code ?? (failure.status !== undefined ? `HTTP ${failure.status}` : "");
  void current.captureMessage(`${engine}: ${failure.reason}${detail ? ` (${detail})` : ""}`, {
    level: failure.reason === "rate_limited" ? "warning" : "error",
    fingerprint: ["engine", engine, failure.reason, detail],
    tags: {
      engine,
      reason: failure.reason,
      tool: failure.tool,
      ...(failure.code ? { code: failure.code } : {}),
      ...(failure.status !== undefined ? { http_status: String(failure.status) } : {}),
    },
  });
}
