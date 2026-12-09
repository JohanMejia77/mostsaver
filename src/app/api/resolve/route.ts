import { getEngines } from "@/lib/engines";
import { reportEngineFailure } from "@/lib/monitoring/server";
import { clientIp, rateLimitKey } from "@/lib/resolve/client-key";
import { createRateLimiter } from "@/lib/resolve/rate-limit";
import { readCappedText } from "@/lib/resolve/read-body";
import {
  parseDisabledTools,
  resolveRequest,
} from "@/lib/resolve/resolve-request";

const limiter = createRateLimiter({ limit: 20, windowMs: 60_000 });
const MAX_BODY_BYTES = 8 * 1024;
const NO_STORE = { "Cache-Control": "no-store" };

async function readJson(request: Request): Promise<unknown> {
  const text = await readCappedText(request, MAX_BODY_BYTES);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// The pasted link is never logged: nothing here writes the body anywhere.
export async function POST(request: Request) {
  const { allowed, retryAfterSec } = limiter.check(rateLimitKey(clientIp(request.headers)));
  if (!allowed) {
    return Response.json(
      { status: "error", code: "rate_limited" },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(retryAfterSec) } },
    );
  }

  const { http, result } = await resolveRequest(await readJson(request), {
    // Why an engine gave no answer goes to the error reports, in fixed words.
    engines: getEngines(process.env, { onFailure: reportEngineFailure }),
    disabledTools: parseDisabledTools(process.env.DISABLED_TOOLS),
  });
  return Response.json(result, { status: http, headers: NO_STORE });
}
