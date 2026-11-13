import type { ResolveResult } from "@/lib/engines/types";
import type { ToolId } from "@/lib/tools/types";

/** A little above the server's own 20 s engine timeout, so the page never hangs. */
const CLIENT_TIMEOUT_MS = 25_000;

/** POST /api/resolve from the browser; throws on a network failure, a timeout or a body that is not a result. */
export async function requestResolve(
  url: string,
  tool: ToolId,
  options: { fetch?: typeof fetch; timeoutMs?: number } = {},
): Promise<ResolveResult> {
  const doFetch = options.fetch ?? fetch;
  const response = await doFetch("/api/resolve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, tool }),
    signal: AbortSignal.timeout(options.timeoutMs ?? CLIENT_TIMEOUT_MS),
  });
  const data: unknown = await response.json();
  if (!data || typeof data !== "object" || !("status" in data)) {
    throw new Error("unexpected response");
  }
  return data as ResolveResult;
}
