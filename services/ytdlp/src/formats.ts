import { type SupportedNetwork, isFacebookCdnUrl, isTikTokCdnUrl, isTikTokVideoUrl } from "./hosts";

/** The fields of a yt-dlp format this service reads. */
export interface YtdlpFormat {
  format_id: string;
  url: string;
  ext?: string;
  vcodec?: string;
  acodec?: string;
  width?: number;
  height?: number;
  tbr?: number;
  abr?: number;
  protocol?: string;
  format_note?: string;
  http_headers?: Record<string, string>;
  cookies?: string;
}

export interface YtdlpThumbnail {
  id?: string;
  url: string;
  preference?: number;
}

function hasVideo(format: YtdlpFormat): boolean {
  return Boolean(format.vcodec) && format.vcodec !== "none";
}

function hasAudio(format: YtdlpFormat): boolean {
  return Boolean(format.acodec) && format.acodec !== "none";
}

function isWatermarked(format: YtdlpFormat): boolean {
  return format.format_id === "download" || /watermark/i.test(format.format_note ?? "");
}

function isH264(format: YtdlpFormat): boolean {
  return /^(h264|avc)/i.test(format.vcodec ?? "");
}

function isAac(format: YtdlpFormat): boolean {
  return /^(aac|mp4a)/i.test(format.acodec ?? "");
}

const PLAIN_ID = /^[\w.-]{1,80}$/;
const SELECTOR_WORD =
  /^(?:(?:b|w|best|worst)(?:v|a|video|audio)?(?:\.\d+)?|all|mergeall|3gp|aac|flv|m4a|mp3|mp4|ogg|wav|webm)$/i;

/**
 * yt-dlp reads `-f` as a selector, not an id: only plain ids pass, never its
 * operators (+ / , [ ] *) or its words (best, b.2, mp4…), which would pick
 * another format than the one chosen here.
 */
function hasPlainId(format: YtdlpFormat): boolean {
  const id: unknown = format.format_id;
  return typeof id === "string" && PLAIN_ID.test(id) && !SELECTOR_WORD.test(id);
}

/**
 * The best format without a watermark: H.264 first (it plays everywhere),
 * then the tallest, then the highest bitrate. Null when none qualifies.
 */
export function pickFormat(formats: YtdlpFormat[]): YtdlpFormat | null {
  const clean = formats.filter((f) => f.url && hasVideo(f) && !isWatermarked(f) && hasPlainId(f));
  if (clean.length === 0) return null;
  const rank = (f: YtdlpFormat): [number, number, number] => [
    isH264(f) ? 1 : 0,
    f.height ?? 0,
    f.tbr ?? 0,
  ];
  return clean.reduce((best, f) => {
    const [a, b] = [rank(f), rank(best)];
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return a[i] > b[i] ? f : best;
    }
    return best;
  });
}

function baseFormatId(formatId: string): string {
  return formatId.replace(/-\d+$/, "");
}

/**
 * All valid TikTok video mirror URLs for `picked` (e.g. Akamai `v16` and Fastly
 * `v19` siblings emitted by yt-dlp as `-0`/`-1`, or `PlayAddrStruct.UrlList`
 * mirrors for `play`). Distinct hosts come first so racing covers different CDNs.
 */
export function mirrorUrlsFor(
  picked: YtdlpFormat,
  formats: readonly YtdlpFormat[],
  playUrls?: readonly string[],
): string[] {
  const base = baseFormatId(picked.format_id);
  const candidates: string[] = [picked.url];
  for (const f of formats) {
    if (!f.url || !hasVideo(f) || isWatermarked(f)) continue;
    if (baseFormatId(f.format_id) !== base) continue;
    if ((f.vcodec ?? "") !== (picked.vcodec ?? "")) continue;
    if ((f.height ?? 0) !== (picked.height ?? 0)) continue;
    if ((f.tbr ?? 0) !== (picked.tbr ?? 0)) continue;
    candidates.push(f.url);
  }
  if (base === "play" && playUrls) {
    candidates.push(...playUrls);
  }
  const distinctHosts: string[] = [];
  const sameHosts: string[] = [];
  const seenUrl = new Set<string>();
  const seenHost = new Set<string>();
  for (const url of candidates) {
    if (seenUrl.has(url) || !isTikTokVideoUrl(url)) continue;
    seenUrl.add(url);
    const host = new URL(url).hostname.toLowerCase();
    if (!seenHost.has(host)) {
      seenHost.add(host);
      distinctHosts.push(url);
    } else {
      sameHosts.push(url);
    }
  }
  return [...distinctHosts, ...sameHosts].slice(0, 3);
}

const THUMB_RANK: Record<string, number> = {
  cover: 3,
  originCover: 2,
  thumbnail: 1,
  dynamicCover: 0,
};

function thumbnailExt(url: string): string {
  const match = /\.(jpe?g|png|webp|heic)$/i.exec(new URL(url).pathname);
  const ext = match?.[1].toLowerCase() ?? "jpg";
  return ext === "jpeg" ? "jpg" : ext;
}

/**
 * Best static cover thumbnail on the network's CDN (`cover`, then `originCover`
 * on TikTok; Facebook's preferred thumbnail on `*.fbcdn.net`), avoiding
 * `dynamicCover` when a static cover is listed.
 */
export function pickThumbnail(
  thumbnails: readonly YtdlpThumbnail[] | undefined,
  network: SupportedNetwork = "tiktok",
): { url: string; ext: string } | null {
  if (!thumbnails || thumbnails.length === 0) return null;
  const isAllowed = network === "facebook" ? isFacebookCdnUrl : isTikTokCdnUrl;
  const usable = thumbnails.filter((t) => typeof t.url === "string" && isAllowed(t.url));
  if (usable.length === 0) return null;
  const score = (t: YtdlpThumbnail): [number, number] => [
    t.id && t.id in THUMB_RANK ? THUMB_RANK[t.id] : 1,
    t.preference ?? -1,
  ];
  const best = usable.reduce((acc, item) => {
    const [a, b] = [score(item), score(acc)];
    if (a[0] !== b[0]) return a[0] > b[0] ? item : acc;
    return a[1] > b[1] ? item : acc;
  });
  return { url: best.url, ext: thumbnailExt(best.url) };
}

/** What to deliver for a Facebook video: a muxed DASH video+audio pair, a progressive file, or silent DASH video. */
export type FacebookMedia =
  | { kind: "mux"; video: YtdlpFormat; audio: YtdlpFormat }
  | { kind: "progressive"; video: YtdlpFormat }
  | { kind: "video_only"; video: YtdlpFormat };

function isDirectMedia(format: YtdlpFormat): boolean {
  if (!format.url || !isFacebookCdnUrl(format.url)) return false;
  if (format.protocol && /m3u8|dash_manifest|f4m|ism/i.test(format.protocol)) return false;
  try {
    if (/\.(?:m3u8|mpd)$/i.test(new URL(format.url).pathname)) return false;
  } catch {
    return false;
  }
  return true;
}

/**
 * Facebook leaves width/tbr out of progressive `hd`/`sd` JSON entries, but
 * encodes the width in the URL's `efg` tag (`…C3.<width>…`) and bitrate in
 * `?bitrate=<bps>`. Used only as a tie-breaker against DASH streams.
 */
function progressiveHints(url: string): { width: number; tbr: number } {
  let width = 0;
  let tbr = 0;
  try {
    const parsed = new URL(url);
    const efg = parsed.searchParams.get("efg");
    if (efg) {
      const json = Buffer.from(efg.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
      const tag = (JSON.parse(json) as { vencode_tag?: unknown }).vencode_tag;
      if (typeof tag === "string") {
        const match = /\.C\d+\.(\d+)\./.exec(tag);
        if (match) width = Number(match[1]) || 0;
      }
    }
    const bitrate = Number(parsed.searchParams.get("bitrate"));
    if (Number.isFinite(bitrate) && bitrate > 0) tbr = bitrate / 1000;
  } catch {
    // Missing or changed hint params: fall back to 0.
  }
  return { width, tbr };
}

function bestBy<T>(items: readonly T[], rank: (item: T) => readonly number[]): T | null {
  if (items.length === 0) return null;
  return items.reduce((best, item) => {
    const [a, b] = [rank(item), rank(best)];
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) return a[i] > b[i] ? item : best;
    }
    return best;
  });
}

/**
 * Picks the highest-resolution Facebook stream (original resolution, e.g.
 * 1080p/1152p/4K from DASH instead of Facebook's 720p progressive cap).
 *
 * When Facebook's DASH video is strictly wider than progressive `hd` (or
 * progressive has unknown width), returns a DASH video + audio pair to mux
 * with ffmpeg. When progressive matches or beats DASH in resolution and
 * bitrate, or when no DASH manifest exists, returns progressive directly.
 */
export function pickFacebookFormat(formats: readonly YtdlpFormat[]): FacebookMedia | null {
  const direct = formats.filter(isDirectMedia);
  if (direct.length === 0) return null;

  const dashVideos = direct.filter((f) => hasVideo(f) && f.acodec === "none");
  const dashAudios = direct.filter((f) => hasAudio(f) && f.vcodec === "none");
  const rawDashAudioCount = formats.filter((f) => hasAudio(f) && f.vcodec === "none").length;
  const progressive = direct.filter(
    (f) => (hasVideo(f) && hasAudio(f)) || (!f.vcodec && !f.acodec),
  );

  const bestDashVideo = bestBy(dashVideos, (f) => [
    (f.width ?? 0) * (f.height ?? 0),
    Math.max(f.width ?? 0, f.height ?? 0),
    isH264(f) ? 1 : 0,
    f.tbr ?? 0,
  ]);
  const bestDashAudio = bestBy(dashAudios, (f) => [isAac(f) ? 1 : 0, f.abr ?? f.tbr ?? 0]);
  const bestProgressive = bestBy(progressive, (f) => {
    const hints = progressiveHints(f.url);
    return [
      f.width ?? hints.width,
      f.format_id === "hd" ? 1 : 0,
      f.tbr ?? hints.tbr,
    ];
  });

  if (bestDashVideo && bestDashAudio) {
    if (!bestProgressive) return { kind: "mux", video: bestDashVideo, audio: bestDashAudio };

    const dashWidth = bestDashVideo.width ?? 0;
    const progHints = progressiveHints(bestProgressive.url);
    const progWidth = bestProgressive.width ?? progHints.width;

    if (dashWidth === 0) return { kind: "progressive", video: bestProgressive };
    if (progWidth === 0 || dashWidth > progWidth) {
      return { kind: "mux", video: bestDashVideo, audio: bestDashAudio };
    }
    if (progWidth > dashWidth) {
      return { kind: "progressive", video: bestProgressive };
    }
    const dashTbr = (bestDashVideo.tbr ?? 0) + (bestDashAudio.abr ?? bestDashAudio.tbr ?? 0);
    const progTbr = bestProgressive.tbr ?? progHints.tbr;
    if (progTbr >= dashTbr * 0.85) {
      return { kind: "progressive", video: bestProgressive };
    }
    return { kind: "mux", video: bestDashVideo, audio: bestDashAudio };
  }

  if (bestDashVideo && rawDashAudioCount === 0) {
    // Genuinely silent video (no audio track in DASH): keep DASH if higher resolution than progressive.
    if (!bestProgressive) return { kind: "video_only", video: bestDashVideo };
    const dashWidth = bestDashVideo.width ?? 0;
    const progWidth = bestProgressive.width ?? progressiveHints(bestProgressive.url).width;
    if (dashWidth > progWidth && dashWidth > 0) return { kind: "video_only", video: bestDashVideo };
  }

  if (bestProgressive) return { kind: "progressive", video: bestProgressive };
  if (bestDashVideo) return { kind: "video_only", video: bestDashVideo };
  return null;
}
