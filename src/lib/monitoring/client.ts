/**
 * Error reports from the page to the site's own /api/monitoring, which checks
 * every field before anything reaches Sentry (src/lib/monitoring/reporter.ts):
 * what broke and where in the site's scripts, and the page's path. Never the
 * address's query or fragment (where the MostSaver button hands stories over),
 * what was pasted, or what the button read. No third-party script runs: the
 * page talks only to its own server.
 */

const ENDPOINT = "/api/monitoring";
/** Per page load: a page stuck in a loop of errors sends five, not five hundred. */
const MAX_REPORTS = 5;
// Small enough for the 16 KB the server takes, with three errors (an error and two causes).
const MAX_ERRORS = 3;
const MAX_STACK = 4000;
const MAX_MESSAGE = 300;
const MAX_DEBUG_IDS = 12;

type ErrorPart = { type: string; value: string; stack?: string };

/** What the page shows without a stack, in fixed words (src/lib/monitoring/reporter.ts lists them). */
export type Problem = "story_button" | "video_prepare";

export type PageReporter = {
  /** An error the page did not handle. Errors without a stack (nothing to place) and cancelled requests are not sent. */
  reportError(error: unknown, mechanism: "onerror" | "onunhandledrejection"): void;
  reportProblem(problem: Problem, tool: string, code: string): void;
};

function errorParts(error: unknown): ErrorPart[] {
  const parts: ErrorPart[] = [];
  let current = error;
  while (parts.length < MAX_ERRORS && typeof current === "object" && current !== null) {
    const { name, message, stack, cause } = current as Record<string, unknown>;
    parts.push({
      type: typeof name === "string" ? name.slice(0, 80) : "Error",
      value: typeof message === "string" ? message.slice(0, MAX_MESSAGE) : "",
      ...(typeof stack === "string" ? { stack: stack.slice(0, MAX_STACK) } : {}),
    });
    current = cause;
  }
  return parts;
}

/**
 * The debug IDs of the scripts in these stacks, from Turbopack's polyfill:
 * each key of `_debugIds` is a stack taken inside a script, whose first
 * location is that script. They let Sentry find the uploaded source maps.
 */
function debugIdsIn(stacks: string, registry: Record<string, unknown> | undefined): Record<string, string> {
  const ids: Record<string, string> = {};
  if (!registry) return ids;
  let count = 0;
  for (const key of Object.keys(registry)) {
    const file = /(https?:\/\/[^\s()]+?):\d+:\d+/.exec(key)?.[1];
    const id = registry[key];
    if (!file || typeof id !== "string" || file in ids || !stacks.includes(file)) continue;
    ids[file] = id;
    if (++count === MAX_DEBUG_IDS) break;
  }
  return ids;
}

export function createPageReporter(env: {
  /** Posts a report's JSON; resolves with the answer's status. */
  post: (body: string) => Promise<number>;
  page: () => { path: string; lang: string };
  debugIds: () => Record<string, unknown> | undefined;
}): PageReporter {
  let reports = 0;
  const seen = new Set<string>();

  function send(report: Record<string, unknown>): void {
    if (reports >= MAX_REPORTS) return;
    reports += 1;
    const { path, lang } = env.page();
    env
      .post(JSON.stringify({ v: 1, ...report, path, lang }))
      .then((status) => {
        // The server is counting too many from this visitor: stop for this page.
        if (status === 429) reports = MAX_REPORTS;
      })
      .catch(() => {});
  }

  return {
    reportError(error, mechanism) {
      const parts = errorParts(error);
      const thrown = parts[0];
      if (!thrown?.stack || thrown.type === "AbortError" || thrown.type === "TimeoutError") return;
      const kind = `${thrown.type}:${thrown.value}`;
      if (seen.has(kind)) return;
      seen.add(kind);
      const stacks = parts.map((part) => part.stack ?? "").join("\n");
      send({ kind: "error", mechanism, errors: parts, debugIds: debugIdsIn(stacks, env.debugIds()) });
    },
    reportProblem(problem, tool, code) {
      send({ kind: "problem", problem, tool, code });
    },
  };
}

const page = createPageReporter({
  post: (body) =>
    fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).then(
      (response) => response.status,
    ),
  page: () => ({ path: location.pathname, lang: document.documentElement.lang }),
  debugIds: () => (globalThis as { _debugIds?: Record<string, unknown> })._debugIds,
});

export const reportError = page.reportError;
export const reportProblem = page.reportProblem;

/** Listens for errors nobody handled, from the first script on (src/instrumentation-client.ts). */
export function watchErrors(): void {
  window.addEventListener("error", (event) => reportError(event.error, "onerror"));
  window.addEventListener("unhandledrejection", (event) => reportError(event.reason, "onunhandledrejection"));
}
