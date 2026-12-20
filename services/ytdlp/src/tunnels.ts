import type { SupportedNetwork } from "./hosts";

export type TunnelEntry =
  | {
      /** A TikTok video: relayed directly from TikTok's CDN mirrors when available, with yt-dlp as fallback. */
      kind: "video";
      /** The TikTok link this service resolved (already checked as TikTok), used for fallback. */
      source: string;
      /** The format yt-dlp picked for it, without a watermark. */
      formatId: string;
      /** Candidate TikTok video CDN mirrors for the picked format (e.g. v16 Akamai and v19 Fastly). */
      urls?: string[];
      /** HTTP headers yt-dlp extracted for the video request (User-Agent, Referer…). */
      headers?: Record<string, string>;
      /** Unquoted Cookie request header for `.tiktok.com` video hosts. */
      cookie?: string;
      filename: string;
      ext: string;
    }
  | {
      /** A TikTok DASH video + audio pair (e.g. 1080p HEVC + AAC), remuxed with ffmpeg. */
      kind: "tiktok_mux";
      source: string;
      videoUrls: string[];
      audioUrls: string[];
      headers?: Record<string, string>;
      cookie?: string;
      /** Progressive format with audio used as fallback if DASH mirrors fail before byte 1. */
      fallbackFormatId?: string;
      fallbackUrls?: string[];
      filename: string;
      ext: "mp4";
    }
  | {
      /** Internal: TikTok DASH audio track relayed from CDN mirrors for `tiktok_transcode`. */
      kind: "tiktok_dash_audio";
      urls: string[];
      headers?: Record<string, string>;
      cookie?: string;
      filename: string;
      ext: "m4a";
    }
  | {
      /** A TikTok non-H.264/non-HEVC video (e.g. AV1/VP9), transcoded to compact H.264 + AAC on demand. */
      kind: "tiktok_transcode";
      source: string;
      formatId: string;
      urls?: string[];
      audioUrls?: string[];
      headers?: Record<string, string>;
      cookie?: string;
      vcodec?: string;
      width?: number;
      height?: number;
      copyAudio?: boolean;
      evenDimensions?: boolean;
      duration?: number;
      filename: string;
      ext: "mp4";
    }
  | {
      /** A Facebook or Instagram progressive (or silent DASH) video on Meta's CDN, relayed directly. */
      kind: "fb_video";
      url: string;
      cdn?: "facebook" | "instagram";
      headers?: Record<string, string>;
      filename: string;
      ext: string;
    }
  | {
      /** A Facebook or Instagram DASH video + audio pair on Meta's CDN, remuxed with ffmpeg. */
      kind: "fb_mux";
      videoUrl: string;
      audioUrl: string;
      /** Progressive Meta CDN fallback if DASH mirrors fail before byte 1 or exceed tmpfs cap. */
      fallbackUrl?: string;
      cdn?: "facebook" | "instagram";
      headers?: Record<string, string>;
      filename: string;
      ext: string;
    }
  | {
      /** A Facebook or Instagram non-H.264 video (AV1/VP9/HEVC) on Meta's CDN, transcoded to H.264 + AAC on demand. */
      kind: "fb_transcode";
      videoUrl: string;
      audioUrl?: string;
      cdn?: "facebook" | "instagram";
      headers?: Record<string, string>;
      vcodec?: string;
      width?: number;
      height?: number;
      /** True when audio is already AAC (`mp4a.*`) and can be copied bit-exact without re-encoding. */
      copyAudio?: boolean;
      /** True when width and height are already known to be even (skips the crop filter). */
      evenDimensions?: boolean;
      duration?: number;
      filename: string;
      ext: "mp4";
    }
  | {
      /** A photo (TikTok photo post, or TikTok/Facebook/Instagram video thumbnail) or sound (TikTok MP3). */
      kind: "photo" | "audio";
      /** The file on the network's CDN. */
      url: string;
      /** Which network's CDN hosts are allowed (TikTok by default). */
      cdn?: SupportedNetwork;
      headers?: Record<string, string>;
      filename: string;
      ext: string;
    }
  | {
      /** MP3 audio extracted from a video (or its paired DASH audio track) on TikTok, Facebook or Instagram. */
      kind: "video_audio";
      cdn: SupportedNetwork;
      /** Candidate CDN URLs (e.g. TikTok DASH audio or video mirrors, or a Meta DASH audio/progressive URL). */
      urls?: string[];
      headers?: Record<string, string>;
      cookie?: string;
      /** TikTok link + formatId for yt-dlp fallback when CDN mirrors are unavailable or fail. */
      source?: string;
      formatId?: string;
      filename: string;
      ext: "mp3";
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
