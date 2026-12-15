import { after } from "next/server";
import { clientIp, rateLimitKey } from "@/lib/resolve/client-key";
import { createRateLimiter } from "@/lib/resolve/rate-limit";
import { readCappedText } from "@/lib/resolve/read-body";
import { siteUrl } from "@/lib/seo/site";
import { parseHit } from "@/lib/stats/hit";
import { statsSender } from "@/lib/stats/server";

// A page sends at most 50 hits (src/lib/stats/client.ts): 60 a minute leaves
// room for a few open tabs.
const limiter = createRateLimiter({ limit: 60, windowMs: 60_000 });
// A hit is a few hundred bytes.
const MAX_BODY_BYTES = 2 * 1024;
// A longer one is not a browser's.
const MAX_USER_AGENT = 512;

/**
 * Usage statistics from the site's pages: a page view or the use of a tool,
 * checked field by field (src/lib/stats/hit.ts) and passed to Umami on the
 * internal network, with the visitor's address and browser, which Umami uses
 * on arrival and does not keep. For tool events, the sender also attaches the
 * visitor's country code from the local GeoLite2-Country database. Nothing is
 * counted without UMAMI_URL and UMAMI_WEBSITE_ID.
 */
export async function POST(request: Request) {
  // Only the site's own pages: another site cannot count for them.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return new Response(null, { status: 403 });
  const ip = clientIp(request.headers);
  if (!limiter.check(rateLimitKey(ip)).allowed) return new Response(null, { status: 429 });
  const text = await readCappedText(request, MAX_BODY_BYTES);
  if (text === null) return new Response(null, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  const hit = parseHit(body, new URL(siteUrl()).hostname);
  if (!hit) return new Response(null, { status: 400 });
  const sender = statsSender();
  const userAgent = request.headers.get("user-agent");
  if (sender && userAgent && userAgent.length <= MAX_USER_AGENT) {
    const visitor = { ...(ip !== "unknown" ? { ip } : {}), userAgent };
    after(() => sender.send(hit, visitor));
  }
  return new Response(null, { status: 204 });
}
