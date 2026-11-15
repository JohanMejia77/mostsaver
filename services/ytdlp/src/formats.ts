/** The fields of a yt-dlp format this service reads. */
export interface YtdlpFormat {
  format_id: string;
  url: string;
  ext?: string;
  vcodec?: string;
  height?: number;
  tbr?: number;
  format_note?: string;
  http_headers?: Record<string, string>;
  cookies?: string;
}

function hasVideo(format: YtdlpFormat): boolean {
  return Boolean(format.vcodec) && format.vcodec !== "none";
}

function isWatermarked(format: YtdlpFormat): boolean {
  return format.format_id === "download" || /watermark/i.test(format.format_note ?? "");
}

function isH264(format: YtdlpFormat): boolean {
  return /^(h264|avc)/i.test(format.vcodec ?? "");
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
