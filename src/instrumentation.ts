import type { Instrumentation } from "next";

/**
 * Error reports to Sentry (src/lib/monitoring): only on the Node.js server
 * and only with SENTRY_DSN, read at run time. Without it nothing is loaded and
 * nothing leaves the server.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.SENTRY_DSN) return;
  const { watchProcess } = await import("@/lib/monitoring/server");
  watchProcess();
}

/** Errors Next.js caught while rendering a page, in a route handler or in the proxy. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.SENTRY_DSN) return;
  const { reportRequestError } = await import("@/lib/monitoring/server");
  await reportRequestError(error, request, context);
};
