/**
 * At most `max` yt-dlp processes at once. `acquire` waits for a free slot up
 * to `timeoutMs` and resolves with its release function, or null when none
 * frees up in time. Releasing twice is harmless.
 */
export function createSlots(max: number) {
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
    acquire(timeoutMs: number): Promise<(() => void) | null> {
      return new Promise((resolve) => {
        if (active < max) {
          grant(resolve);
          return;
        }
        const turn = () => {
          clearTimeout(timer);
          grant(resolve);
        };
        const timer = setTimeout(() => {
          const index = waiting.indexOf(turn);
          if (index !== -1) waiting.splice(index, 1);
          resolve(null);
        }, timeoutMs);
        waiting.push(turn);
      });
    },
  };
}
