export type Throttle = {
  /**
   * Whether an event of this kind may go now and, if so, how many of its kind
   * were held back since the last one went.
   */
  take(key: string): { send: true; held: number } | { send: false };
};

/**
 * One event per kind every `perKeyMs`, and at most `maxPerHour` in all: a bug
 * that breaks every page, or an engine that is down, reports itself without
 * spending the month's Sentry quota in an afternoon. Kept in memory, like the
 * rate limits: the site runs as one process.
 */
export function createThrottle(options: {
  perKeyMs: number;
  maxPerHour: number;
  now?: () => number;
}): Throttle {
  const now = options.now ?? Date.now;
  const kinds = new Map<string, { until: number; held: number }>();
  let hourStart = Number.NEGATIVE_INFINITY;
  let sentThisHour = 0;

  return {
    take(key) {
      const at = now();
      if (kinds.size > 1000) {
        for (const [kindKey, kind] of kinds) if (kind.until <= at) kinds.delete(kindKey);
      }
      if (at - hourStart >= 3_600_000) {
        hourStart = at;
        sentThisHour = 0;
      }
      const kind = kinds.get(key);
      if ((kind && kind.until > at) || sentThisHour >= options.maxPerHour) {
        if (kind) kind.held += 1;
        else kinds.set(key, { until: at, held: 1 });
        return { send: false };
      }
      sentThisHour += 1;
      kinds.set(key, { until: at + options.perKeyMs, held: 0 });
      return { send: true, held: kind?.held ?? 0 };
    },
  };
}
