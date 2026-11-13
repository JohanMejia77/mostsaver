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

/**
 * The best format without a watermark: H.264 first (it plays everywhere),
 * then the tallest, then the highest bitrate. Null when none qualifies.
 */
export function pickFormat(formats: YtdlpFormat[]): YtdlpFormat | null {
  const clean = formats.filter((f) => f.url && hasVideo(f) && !isWatermarked(f));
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
