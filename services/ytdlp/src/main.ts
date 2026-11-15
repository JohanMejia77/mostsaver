import { MAX_BODY_BYTES, createApp } from "./app";
import { createSlots } from "./slots";
import { createTunnelStore } from "./tunnels";
import { runYtdlp, startDownload } from "./ytdlp";

const apiKey = process.env.YTDLP_API_KEY;
const publicUrl = process.env.PUBLIC_URL;
if (!apiKey || !publicUrl) {
  console.error("ytdlp: YTDLP_API_KEY and PUBLIC_URL are required");
  process.exit(1);
}

const bin = process.env.YTDLP_BIN ?? "yt-dlp";
const port = Number(process.env.PORT ?? 9100);

const app = createApp({
  apiKey,
  publicUrl: publicUrl.endsWith("/") ? publicUrl : `${publicUrl}/`,
  resolve: (url, timeoutMs) => runYtdlp(url, { bin, timeoutMs }),
  // Tunnels live 10 minutes, like Cobalt's; the site resolves again after 8.
  store: createTunnelStore({ ttlMs: 600_000 }),
  // Waits are short (8 s for a resolve, 10 s for a download) and the queues
  // are bounded, so a flood is refused at once instead of piling up.
  slots: createSlots(4, { maxWaiting: 16 }),
  // Downloads run longer than resolves: their own pool, each capped at 15 minutes.
  downloads: createSlots(8, { maxWaiting: 32 }),
  download: (source, formatId) => startDownload(source, formatId, { bin, maxMs: 15 * 60_000 }),
});

// idleTimeout covers a stalled download; a flowing stream keeps it alive.
// The app refuses resolve bodies over 8 KB; Bun answers 413 to larger ones
// before they reach it.
Bun.serve({
  port,
  hostname: "0.0.0.0",
  idleTimeout: 60,
  maxRequestBodySize: 2 * MAX_BODY_BYTES,
  fetch: app.fetch,
});
console.log(`ytdlp: listening on ${port}`);
