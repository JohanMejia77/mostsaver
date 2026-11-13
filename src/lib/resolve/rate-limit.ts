export interface RateLimiter {
  check(key: string): { allowed: boolean; retryAfterSec: number };
}

/**
 * Fixed-window counter kept in memory. The site runs as a single process on
 * one server, so no shared store is needed.
 */
export function createRateLimiter(options: {
  limit: number;
  windowMs: number;
  now?: () => number;
}): RateLimiter {
  const now = options.now ?? Date.now;
  const windows = new Map<string, { count: number; resetAt: number }>();

  function prune(at: number) {
    for (const [key, window] of windows) {
      if (window.resetAt <= at) windows.delete(key);
    }
  }

  return {
    check(key) {
      const at = now();
      if (windows.size > 10_000) prune(at);

      const window = windows.get(key);
      if (!window || window.resetAt <= at) {
        windows.set(key, { count: 1, resetAt: at + options.windowMs });
        return { allowed: true, retryAfterSec: 0 };
      }
      const retryAfterSec = Math.ceil((window.resetAt - at) / 1000);
      if (window.count >= options.limit) {
        return { allowed: false, retryAfterSec };
      }
      window.count += 1;
      return { allowed: true, retryAfterSec: 0 };
    },
  };
}
