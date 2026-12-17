import {
  type SupportedNetwork,
  isFacebookCdnUrl,
  isInstagramCdnUrl,
  isTikTokCdnUrl,
  isTikTokVideoUrl,
} from "./hosts";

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
  filesize?: number;
  filesize_approx?: number;
  protocol?: string;
  format_note?: string;
  http_headers?: Record<string, string>;
  cookies?: string;
  /** Paired DASH audio `FileId` from TikTok's `VideoExtra.audio_file_id` (the plugin). */
  mostsaver_audio_file_id?: string;
}

/** A separate TikTok DASH audio track from `video.bitrateAudioInfo` (the plugin). */
export interface YtdlpDashAudio {
  urls: string[];
  acodec?: string;
  bitrate?: number;
  quality?: number;
  fileId?: string;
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

export function isH264(format: YtdlpFormat): boolean {
  return /^(h264|avc)/i.test(format.vcodec ?? "");
}

export function isHevc(format: YtdlpFormat): boolean {
  return /^(hevc|h265|hvc1|bytevc1)/i.test(format.vcodec ?? "");
}

/**
 * Codecs TikTok serves in standard MP4 that play natively without transcoding:
 * H.264 (`avc1`) and Apple/Android-native HEVC (`hvc1` / `bytevc1`, verified
 * `AVFoundation isPlayable: true`). Only codecs like AV1/VP9 need transcoding.
 */
export function isDirectTikTokCodec(format: YtdlpFormat): boolean {
  return isH264(format) || isHevc(format);
}

export function isVideoOnly(format: YtdlpFormat): boolean {
  return format.acodec === "none";
}

function isAacCodec(codec?: string): boolean {
  return /^(aac|mp4a)/i.test(codec ?? "");
}

export function isAac(format: YtdlpFormat): boolean {
  return isAacCodec(format.acodec);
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
 * The best TikTok format without a watermark, always preserving original
 * maximum resolution with audio.
 *
 * Formats that will deliver audio (progressive formats, or DASH video-only
 * formats on TikTok's video CDN when a separate DASH audio track is available
 * to pair with them) always come ahead of silent video-only formats. Next,
 * resolution comes first so a 1080p HEVC (`bytevc1` / `hvc1`, natively
 * playable on Apple/Android/modern browsers at ~2× smaller size than H.264) is
 * never downgraded to 720p or 540p H.264 regardless of duration. At equal
 * resolution H.264 still wins over HEVC, and progressive beats split DASH.
 * When `allowTranscode` is false, directly playable codecs (H.264 and HEVC)
 * come ahead of AV1/VP9.
 */
export function pickFormat(
  formats: YtdlpFormat[],
  options: { allowTranscode?: boolean; hasDashAudio?: boolean } = {},
): YtdlpFormat | null {
  const allowTranscode = options.allowTranscode ?? true;
  const hasDashAudio = options.hasDashAudio ?? false;
  const clean = formats.filter((f) => f.url && hasVideo(f) && !isWatermarked(f) && hasPlainId(f));
  if (clean.length === 0) return null;
  const hasUsableAudio = (f: YtdlpFormat) =>
    !isVideoOnly(f) || (hasDashAudio && isTikTokVideoUrl(f.url)) ? 1 : 0;
  const maxSide = (f: YtdlpFormat) => Math.max(f.width ?? 0, f.height ?? 0);
  const pixels = (f: YtdlpFormat) => (f.width && f.height ? f.width * f.height : 0);
  const codecTie = (f: YtdlpFormat) => (isH264(f) ? 2 : isHevc(f) ? 1 : 0);
  const progressiveTie = (f: YtdlpFormat) => (isVideoOnly(f) ? 0 : 1);
  const rank = (f: YtdlpFormat): number[] =>
    allowTranscode
      ? [hasUsableAudio(f), maxSide(f), pixels(f), codecTie(f), progressiveTie(f), f.tbr ?? 0]
      : [hasUsableAudio(f), isDirectTikTokCodec(f) ? 1 : 0, maxSide(f), pixels(f), codecTie(f), progressiveTie(f), f.tbr ?? 0];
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

function orderTikTokMirrors(urls: readonly string[]): string[] {
  const distinctHosts: string[] = [];
  const sameHosts: string[] = [];
  const seenUrl = new Set<string>();
  const seenHost = new Set<string>();
  for (const url of urls) {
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
    if ((f.acodec ?? "") !== (picked.acodec ?? "")) continue;
    if ((f.height ?? 0) !== (picked.height ?? 0)) continue;
    if ((f.tbr ?? 0) !== (picked.tbr ?? 0)) continue;
    candidates.push(f.url);
  }
  if (base === "play" && playUrls) {
    candidates.push(...playUrls);
  }
  return orderTikTokMirrors(candidates);
}

/**
 * Picks the matching TikTok DASH audio track (with distinct-host mirrors like
 * v16 Akamai and v19 Fastly) for a video-only DASH format. Prefers the track
 * whose `fileId` matches `video.mostsaver_audio_file_id`, otherwise the
 * highest-bitrate AAC DASH audio track. Ignores `music.playUrl` (`format_id: "audio"`),
 * which may be background music rather than the video's mixed audio track.
 */
export function pickTikTokDashAudio(
  video: Pick<YtdlpFormat, "mostsaver_audio_file_id">,
  dashAudios: readonly YtdlpDashAudio[] | undefined,
  formats?: readonly YtdlpFormat[],
): { urls: string[]; acodec?: string; bitrate?: number } | null {
  type Candidate = { urls: string[]; acodec?: string; bitrate: number; quality: number; fileId?: string };
  const candidates: Candidate[] = [];

  for (const audio of dashAudios ?? []) {
    const urls = orderTikTokMirrors(audio.urls);
    if (urls.length === 0) continue;
    candidates.push({
      urls,
      acodec: audio.acodec,
      bitrate: audio.bitrate ?? 0,
      quality: audio.quality ?? 0,
      fileId: audio.fileId,
    });
  }

  if (candidates.length === 0 && formats) {
    const grouped = new Map<string, { urls: string[]; acodec?: string; bitrate: number }>();
    for (const f of formats) {
      if (!f.url || f.vcodec !== "none" || !hasAudio(f) || f.format_id === "audio") continue;
      if (!isTikTokVideoUrl(f.url)) continue;
      const base = baseFormatId(f.format_id);
      const existing = grouped.get(base);
      if (existing) {
        existing.urls.push(f.url);
      } else {
        grouped.set(base, { urls: [f.url], acodec: f.acodec, bitrate: (f.abr ?? f.tbr ?? 0) * 1000 });
      }
    }
    for (const item of grouped.values()) {
      const urls = orderTikTokMirrors(item.urls);
      if (urls.length > 0) candidates.push({ urls, acodec: item.acodec, bitrate: item.bitrate, quality: 0 });
    }
  }

  if (candidates.length === 0) return null;

  const matched = video.mostsaver_audio_file_id
    ? candidates.filter((c) => c.fileId === video.mostsaver_audio_file_id)
    : [];
  const pool = matched.length > 0 ? matched : candidates;
  const best = bestBy(pool, (c) => [isAacCodec(c.acodec) ? 1 : 0, c.bitrate, c.quality]);
  return best
    ? {
        urls: best.urls,
        ...(best.acodec ? { acodec: best.acodec } : {}),
        ...(best.bitrate > 0 ? { bitrate: best.bitrate } : {}),
      }
    : null;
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
  const isAllowed =
    network === "facebook"
      ? isFacebookCdnUrl
      : network === "instagram"
        ? isInstagramCdnUrl
        : isTikTokCdnUrl;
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

/**
 * What to deliver for a Facebook video:
 * - `mux`: H.264 DASH video + audio remuxed with `-c copy`
 * - `progressive`: progressive MP4 relayed directly
 * - `video_only`: silent H.264 DASH video relayed directly
 * - `transcode`: higher-resolution non-H.264 stream (AV1/VP9/HEVC), optionally paired with DASH audio,
 *   transcoded on demand to universally playable H.264 + AAC MP4
 */
export type FacebookMedia =
  | { kind: "mux"; video: YtdlpFormat; audio: YtdlpFormat }
  | { kind: "progressive"; video: YtdlpFormat }
  | { kind: "video_only"; video: YtdlpFormat }
  | { kind: "transcode"; video: YtdlpFormat; audio?: YtdlpFormat };

function isDirectMedia(format: YtdlpFormat, network: "facebook" | "instagram"): boolean {
  const isAllowed = network === "instagram" ? isInstagramCdnUrl : isFacebookCdnUrl;
  if (!format.url || !isAllowed(format.url)) return false;
  if (format.protocol && /m3u8|dash_manifest|f4m|ism/i.test(format.protocol)) return false;
  try {
    if (/\.(?:m3u8|mpd)$/i.test(new URL(format.url).pathname)) return false;
  } catch {
    return false;
  }
  return true;
}

const NON_H264_TAG = /(?:^|[._-])(?:av1|av01|vp9|vp09|hevc|h265)(?:$|[._-])/i;
const H264_TAG = /(?:^|[._-])(?:h264|avc\d?|sve_(?:sd|hd)|dash_baseline)(?:$|[._-])/i;

/**
 * Meta (Facebook and Instagram) encodes codec tags, widths, bitrates, and
 * durations (`duration_s`) inside the base64 `efg` query parameter of CDN URLs,
 * even when yt-dlp omits them from top-level JSON (as on Instagram Reels).
 */
function progressiveHints(url: string): { width: number; tbr: number; tag?: string; duration?: number } {
  let width = 0;
  let tbr = 0;
  let tag: string | undefined;
  let duration: number | undefined;
  try {
    const parsed = new URL(url);
    const efg = parsed.searchParams.get("efg");
    if (efg) {
      const json = Buffer.from(efg.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
      const data = JSON.parse(json) as { vencode_tag?: unknown; duration_s?: unknown; bitrate?: unknown };
      if (typeof data.vencode_tag === "string") {
        tag = data.vencode_tag;
        const match = /\.C\d+\.(\d+)\./.exec(data.vencode_tag);
        if (match) width = Number(match[1]) || 0;
      }
      if (typeof data.duration_s === "number" && Number.isFinite(data.duration_s) && data.duration_s > 0) {
        duration = data.duration_s;
      }
      if (typeof data.bitrate === "number" && Number.isFinite(data.bitrate) && data.bitrate > 0) {
        tbr = data.bitrate / 1000;
      }
    }
    const bitrate = Number(parsed.searchParams.get("bitrate"));
    if (Number.isFinite(bitrate) && bitrate > 0) tbr = bitrate / 1000;
  } catch {
    // Missing or changed hint params: fall back to defaults.
  }
  return { width, tbr, tag, duration };
}

/** Reads `duration_s` from Meta CDN `efg` params when yt-dlp omits top-level `duration` (e.g. Instagram Reels). */
export function metaDuration(formats: readonly YtdlpFormat[]): number | undefined {
  for (const format of formats) {
    if (!format.url) continue;
    const { duration } = progressiveHints(format.url);
    if (duration !== undefined) return duration;
  }
  return undefined;
}

/**
 * Playback compatibility tier for a Facebook video stream:
 * 2 = confirmed H.264 (`avc1`/`h264` or Facebook's `dash_h264`/`sve_sd`/`sve_hd`),
 * 1 = unknown codec (progressive URL with no codec metadata),
 * 0 = confirmed non-H.264 (AV1, VP9, HEVC — unplayable in QuickTime / older Apple devices).
 */
function facebookCodecTier(format: YtdlpFormat, tag?: string): number {
  if (hasVideo(format)) return isH264(format) ? 2 : 0;
  if (tag) {
    if (NON_H264_TAG.test(tag)) return 0;
    if (H264_TAG.test(tag)) return 2;
  }
  return 1;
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
 * Picks the best Meta (Facebook or Instagram) stream for universal playback
 * (QuickTime/Safari/iOS and every other player).
 *
 * When `allowTranscode` is true (default), resolution comes first: if the
 * highest-resolution stream is already H.264 (or an untagged progressive file),
 * it is delivered directly (`progressive`, `mux`, or `video_only`); if Meta
 * only serves the highest resolution in AV1/VP9/HEVC (common for 1080p Reels),
 * it returns `transcode` so the renderer converts it to compact H.264 + AAC on
 * demand without losing resolution. At equal resolution, H.264 always beats
 * AV1/VP9 so no CPU is wasted transcoding.
 *
 * When `allowTranscode` is false (e.g. videos longer than the transcode cap or
 * renderer disabled), H.264 comes first so long videos still download directly
 * in a playable codec.
 */
/**
 * Conservative byte estimate for a DASH video + audio pair from yt-dlp metadata
 * (`filesize` / `filesize_approx`, or `duration * combined bitrate`), used to
 * keep tmpfs remuxes within `/tmp` by falling back to progressive when an
 * unusually long video would exceed `maxMuxBytes`.
 */
export function estimatedDashBytes(
  video: { filesize?: number; filesize_approx?: number; tbr?: number },
  audio: { filesize?: number; filesize_approx?: number; abr?: number; tbr?: number; bitrate?: number } | undefined,
  duration?: number,
): number | undefined {
  const exactOf = (f?: { filesize?: number; filesize_approx?: number }) =>
    typeof f?.filesize === "number" && Number.isFinite(f.filesize) && f.filesize > 0
      ? f.filesize
      : typeof f?.filesize_approx === "number" && Number.isFinite(f.filesize_approx) && f.filesize_approx > 0
        ? f.filesize_approx
        : undefined;
  const vExact = exactOf(video);
  const aExact = audio ? exactOf(audio) : 0;
  if (vExact !== undefined && aExact !== undefined) return vExact + aExact;
  if (duration && Number.isFinite(duration) && duration > 0 && video.tbr && video.tbr > 0) {
    const audioKbps = !audio
      ? 0
      : typeof audio.bitrate === "number" && audio.bitrate > 0
        ? audio.bitrate / 1000
        : (audio.abr ?? audio.tbr ?? 0);
    return Math.ceil((duration * (video.tbr + audioKbps) * 1000) / 8);
  }
  return undefined;
}

export function pickMetaFormat(
  formats: readonly YtdlpFormat[],
  options: { network?: "facebook" | "instagram"; allowTranscode?: boolean; allowMux?: boolean } = {},
): FacebookMedia | null {
  const network = options.network ?? "facebook";
  const allowTranscode = options.allowTranscode ?? true;
  const allowMux = options.allowMux ?? true;
  const direct = formats.filter((f) => isDirectMedia(f, network));
  if (direct.length === 0) return null;

  const dashVideos = direct.filter((f) => hasVideo(f) && f.acodec === "none");
  const dashAudios = direct.filter((f) => hasAudio(f) && f.vcodec === "none");
  const rawDashAudioCount = formats.filter((f) => hasAudio(f) && f.vcodec === "none").length;
  const progressive = direct.filter(
    (f) => (hasVideo(f) && hasAudio(f)) || (!f.vcodec && !f.acodec),
  );

  const bestDashVideo = bestBy(dashVideos, (f) =>
    allowTranscode
      ? [
          (f.width ?? 0) * (f.height ?? 0),
          Math.max(f.width ?? 0, f.height ?? 0),
          facebookCodecTier(f),
          f.tbr ?? 0,
        ]
      : [
          facebookCodecTier(f),
          (f.width ?? 0) * (f.height ?? 0),
          Math.max(f.width ?? 0, f.height ?? 0),
          f.tbr ?? 0,
        ],
  );
  const bestDashAudio = bestBy(dashAudios, (f) => [isAac(f) ? 1 : 0, f.abr ?? f.tbr ?? 0]);
  const bestProgressive = bestBy(progressive, (f) => {
    const hints = progressiveHints(f.url);
    return allowTranscode
      ? [
          f.width ?? hints.width,
          facebookCodecTier(f, hints.tag),
          f.format_id === "hd" ? 1 : 0,
          f.tbr ?? hints.tbr,
        ]
      : [
          facebookCodecTier(f, hints.tag),
          f.width ?? hints.width,
          f.format_id === "hd" ? 1 : 0,
          f.tbr ?? hints.tbr,
        ];
  });

  const deliverDash = (video: YtdlpFormat, audio: YtdlpFormat): FacebookMedia =>
    allowTranscode && facebookCodecTier(video) === 0
      ? { kind: "transcode", video, audio }
      : { kind: "mux", video, audio };

  const deliverVideoOnly = (video: YtdlpFormat): FacebookMedia =>
    allowTranscode && facebookCodecTier(video) === 0
      ? { kind: "transcode", video }
      : { kind: "video_only", video };

  const deliverProgressive = (video: YtdlpFormat, tag?: string): FacebookMedia =>
    allowTranscode && facebookCodecTier(video, tag) === 0
      ? { kind: "transcode", video }
      : { kind: "progressive", video };

  if (bestDashVideo && bestDashAudio) {
    if (!allowMux && bestProgressive && !(allowTranscode && facebookCodecTier(bestDashVideo) === 0)) {
      return deliverProgressive(bestProgressive, progressiveHints(bestProgressive.url).tag);
    }
    if (!bestProgressive) return deliverDash(bestDashVideo, bestDashAudio);

    const progHints = progressiveHints(bestProgressive.url);
    const dashTier = facebookCodecTier(bestDashVideo);
    const progTier = facebookCodecTier(bestProgressive, progHints.tag);
    if (!allowTranscode) {
      if (dashTier > progTier) return { kind: "mux", video: bestDashVideo, audio: bestDashAudio };
      if (progTier > dashTier) return { kind: "progressive", video: bestProgressive };
    }

    const dashWidth = bestDashVideo.width ?? 0;
    const progWidth = bestProgressive.width ?? progHints.width;

    if (dashWidth === 0) return deliverProgressive(bestProgressive, progHints.tag);
    if (progWidth === 0 || dashWidth > progWidth) {
      return deliverDash(bestDashVideo, bestDashAudio);
    }
    if (progWidth > dashWidth) {
      return deliverProgressive(bestProgressive, progHints.tag);
    }
    // Equal resolution: prefer H.264 over AV1/VP9 so we never transcode unnecessarily.
    if (progTier > dashTier) return deliverProgressive(bestProgressive, progHints.tag);
    if (dashTier > progTier) return deliverDash(bestDashVideo, bestDashAudio);

    const dashTbr = (bestDashVideo.tbr ?? 0) + (bestDashAudio.abr ?? bestDashAudio.tbr ?? 0);
    const progTbr = bestProgressive.tbr ?? progHints.tbr;
    if (progTbr >= dashTbr * 0.85) {
      return deliverProgressive(bestProgressive, progHints.tag);
    }
    return deliverDash(bestDashVideo, bestDashAudio);
  }

  if (bestDashVideo && rawDashAudioCount === 0) {
    // Genuinely silent video (no audio track in DASH).
    if (!bestProgressive) return deliverVideoOnly(bestDashVideo);
    const progHints = progressiveHints(bestProgressive.url);
    const dashTier = facebookCodecTier(bestDashVideo);
    const progTier = facebookCodecTier(bestProgressive, progHints.tag);
    if (!allowTranscode) {
      if (dashTier > progTier) return { kind: "video_only", video: bestDashVideo };
      if (progTier > dashTier) return { kind: "progressive", video: bestProgressive };
    }
    const dashWidth = bestDashVideo.width ?? 0;
    const progWidth = bestProgressive.width ?? progHints.width;
    if (dashWidth > progWidth && dashWidth > 0) return deliverVideoOnly(bestDashVideo);
    if (dashWidth === progWidth && dashWidth > 0 && dashTier > progTier) return deliverVideoOnly(bestDashVideo);
  }

  if (bestProgressive) return deliverProgressive(bestProgressive, progressiveHints(bestProgressive.url).tag);
  if (bestDashVideo) return deliverVideoOnly(bestDashVideo);
  return null;
}

/** Picks the best Facebook video stream (`pickMetaFormat` locked to `*.fbcdn.net`). */
export function pickFacebookFormat(
  formats: readonly YtdlpFormat[],
  options: { allowTranscode?: boolean } = {},
): FacebookMedia | null {
  return pickMetaFormat(formats, { ...options, network: "facebook" });
}

/** Picks the best Instagram reel/video stream (`pickMetaFormat` locked to `*.cdninstagram.com` / `*.fbcdn.net`). */
export function pickInstagramFormat(
  formats: readonly YtdlpFormat[],
  options: { allowTranscode?: boolean } = {},
): FacebookMedia | null {
  return pickMetaFormat(formats, { ...options, network: "instagram" });
}

/**
 * Picks the best audio source for a Meta (Facebook or Instagram) video so the
 * service can offer an MP3 audio download alongside the video. Prefers a small
 * DASH audio-only stream (even when the video itself is progressive), falls
 * back to the progressive video when no separate DASH audio exists, and
 * returns null for genuinely silent (`video_only`) videos.
 */
export function pickMetaAudio(
  formats: readonly YtdlpFormat[],
  picked: FacebookMedia,
  network: "facebook" | "instagram",
): YtdlpFormat | null {
  if (picked.kind === "mux") return picked.audio;
  if (picked.kind === "transcode" && picked.audio) return picked.audio;
  if (picked.kind === "video_only") return null;
  const dashAudios = formats.filter((f) => isDirectMedia(f, network) && hasAudio(f) && f.vcodec === "none");
  const bestDashAudio = bestBy(dashAudios, (f) => [isAac(f) ? 1 : 0, f.abr ?? f.tbr ?? 0]);
  if (bestDashAudio) return bestDashAudio;
  return isVideoOnly(picked.video) ? null : picked.video;
}
