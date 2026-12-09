import { after } from "next/server";
import { serverReporter } from "@/lib/monitoring/server";
import { clientIp, rateLimitKey } from "@/lib/resolve/client-key";
import { createRateLimiter } from "@/lib/resolve/rate-limit";
import { readCappedText } from "@/lib/resolve/read-body";

// A page sends at most five reports (src/lib/monitoring/client.ts): ten a
// minute leaves room for a few open tabs.
const limiter = createRateLimiter({ limit: 10, windowMs: 60_000 });
// Caddy's cap on /api/*: three stacks of 4 KB fit.
const MAX_BODY_BYTES = 16 * 1024;

/**
 * Error reports from the site's pages. The page talks only to its own
 * server; the report is checked field by field and sent to Sentry from here,
 * so Sentry never sees the visitor's IP address, which is only counted in
 * memory for a minute, as on /api/resolve. Nothing is sent without SENTRY_DSN.
 */
export async function POST(request: Request) {
  // Only the site's own pages: another site cannot spend the reports.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return new Response(null, { status: 403 });
  if (!limiter.check(rateLimitKey(clientIp(request.headers))).allowed) {
    return new Response(null, { status: 429 });
  }
  const text = await readCappedText(request, MAX_BODY_BYTES);
  if (text === null) return new Response(null, { status: 413 });
  let report: unknown;
  try {
    report = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  const reporter = serverReporter();
  if (reporter) {
    const page = {
      host: request.headers.get("host") ?? "",
      userAgent: request.headers.get("user-agent") ?? undefined,
    };
    after(() => reporter.captureReport(report, page));
  }
  return new Response(null, { status: 204 });
}
