import { createApp } from "./app";
import { createSlots } from "./slots";
import { createTunnelStore } from "./tunnels";
import { runYtdlp, startDownload } from "./ytdlp";

const apiKey = process.env.YTDLP_API_KEY;
const publicUrl = process.env.PUBLIC_URL;
if (!apiKey || !publicUrl) {
  console.error("ytdlp: YTDLP_API_KEY and PUBLIC_URL are required");
  process.exit(1);
}

const RESOLVE_TIMEOUT_MS = 20_000;
const bin = process.env.YTDLP_BIN ?? "yt-dlp";
const port = Number(process.env.PORT ?? 9100);

const app = createApp({
  apiKey,
  publicUrl: publicUrl.endsWith("/") ? publicUrl : `${publicUrl}/`,
  resolve: (url) => runYtdlp(url, { bin, timeoutMs: RESOLVE_TIMEOUT_MS }),
  // Tunnels live 10 minutes, like Cobalt's; the site resolves again after 8.
  store: createTunnelStore({ ttlMs: 600_000 }),
  slots: createSlots(4),
  // Downloads run longer than resolves: their own pool, each capped at 15 minutes.
  downloads: createSlots(8),
  download: (source, formatId) => startDownload(source, formatId, { bin, maxMs: 15 * 60_000 }),
  resolveTimeoutMs: RESOLVE_TIMEOUT_MS,
});

// idleTimeout covers a stalled download; a flowing stream keeps it alive.
Bun.serve({ port, hostname: "0.0.0.0", idleTimeout: 60, fetch: app.fetch });
console.log(`ytdlp: listening on ${port}`);
