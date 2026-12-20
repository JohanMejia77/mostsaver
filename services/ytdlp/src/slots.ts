/**
 * At most `max` yt-dlp processes at once. `acquire` waits for a free slot up
 * to `timeoutMs` and resolves with its release function, or null when none
 * frees up in time, or null at once when `maxWaiting` requests already wait
 * (4 per slot by default). Releasing twice is harmless.
 */
export function createSlots(max: number, options: { maxWaiting?: number } = {}) {
  const maxWaiting = options.maxWaiting ?? max * 4;
  let active = 0;
  const waiting: Array<() => void> = [];

  function grant(resolve: (release: () => void) => void) {
    active += 1;
    let released = false;
    resolve(() => {
      if (released) return;
      released = true;
      active -= 1;
      waiting.shift()?.();
    });
  }

  return {
    acquire(timeoutMs: number, signal?: AbortSignal): Promise<(() => void) | null> {
      return new Promise((resolve) => {
        if (signal?.aborted) {
          resolve(null);
          return;
        }
        if (active < max) {
          grant(resolve);
          return;
        }
        if (waiting.length >= maxWaiting) {
          resolve(null);
          return;
        }
        const cleanup = () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
        };
        const turn = () => {
          cleanup();
          grant(resolve);
        };
        const cancel = () => {
          cleanup();
          const index = waiting.indexOf(turn);
          if (index !== -1) waiting.splice(index, 1);
          resolve(null);
        };
        const onAbort = () => cancel();
        const timer = setTimeout(cancel, timeoutMs);
        signal?.addEventListener("abort", onAbort, { once: true });
        waiting.push(turn);
      });
    },
    /** Number of slots currently held. */
    active(): number {
      return active;
    },
    /** Number of callers currently queued for a slot. */
    waiting(): number {
      return waiting.length;
    },
    /** True when a new request can start immediately or enter the wait queue. */
    hasRoom(): boolean {
      return active < max || waiting.length < maxWaiting;
    },
  };
}
