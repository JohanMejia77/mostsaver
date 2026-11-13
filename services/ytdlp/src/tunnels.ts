export interface TunnelEntry {
  /** The file's URL on TikTok, from yt-dlp. Never one a client sent. */
  url: string;
  /** The headers TikTok expects for it, Cookie included. */
  headers: Record<string, string>;
  filename: string;
  ext: string;
}

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Buffer.from(bytes).toString("base64url");
}

/** Short-lived tunnels in memory: a random 128-bit id for each resolved file. */
export function createTunnelStore(options: { ttlMs: number; now?: () => number }) {
  const now = options.now ?? Date.now;
  const tunnels = new Map<string, { entry: TunnelEntry; expiresAt: number }>();

  function prune(at: number) {
    for (const [id, tunnel] of tunnels) {
      if (tunnel.expiresAt <= at) tunnels.delete(id);
    }
  }

  return {
    put(entry: TunnelEntry): string {
      const at = now();
      if (tunnels.size > 1000) prune(at);
      const id = randomId();
      tunnels.set(id, { entry, expiresAt: at + options.ttlMs });
      return id;
    },
    get(id: string): TunnelEntry | undefined {
      const tunnel = tunnels.get(id);
      if (!tunnel) return undefined;
      if (tunnel.expiresAt <= now()) {
        tunnels.delete(id);
        return undefined;
      }
      return tunnel.entry;
    },
  };
}
