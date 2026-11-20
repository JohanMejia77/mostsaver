export type TunnelEntry =
  | {
      /** A video, downloaded by yt-dlp. */
      kind: "video";
      /** The TikTok link this service resolved (already checked as TikTok). */
      source: string;
      /** The format yt-dlp picked for it, without a watermark. */
      formatId: string;
      filename: string;
      ext: string;
    }
  | {
      /** A photo of a photo post, or its sound (which always leaves as MP3). */
      kind: "photo" | "audio";
      /** The file on TikTok's file servers, read from the post's page. */
      url: string;
      filename: string;
      ext: string;
    }
  | {
      /** A photo post as a video: its photos over its whole sound, made on demand. */
      kind: "slideshow";
      photos: { url: string; ext: string }[];
      audio?: string;
      filename: string;
      ext: string;
    };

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
