import { getEngines } from "@/lib/engines";
import { createRateLimiter } from "@/lib/resolve/rate-limit";
import {
  parseDisabledTools,
  resolveRequest,
} from "@/lib/resolve/resolve-request";

const limiter = createRateLimiter({ limit: 20, windowMs: 60_000 });
const MAX_BODY_BYTES = 8 * 1024;
const NO_STORE = { "Cache-Control": "no-store" };

/** Caddy replaces X-Forwarded-For, so its first value is the real client. */
function clientIp(headers: Headers): string {
  return (
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    headers.get("x-real-ip") ||
    "unknown"
  );
}

async function readJson(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return null;
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// The pasted link is never logged: nothing here writes the body anywhere.
export async function POST(request: Request) {
  const { allowed, retryAfterSec } = limiter.check(clientIp(request.headers));
  if (!allowed) {
    return Response.json(
      { status: "error", code: "rate_limited" },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(retryAfterSec) } },
    );
  }

  const { http, result } = await resolveRequest(await readJson(request), {
    engines: getEngines(process.env),
    disabledTools: parseDisabledTools(process.env.DISABLED_TOOLS),
  });
  return Response.json(result, { status: http, headers: NO_STORE });
}
