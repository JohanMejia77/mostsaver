import { isTikTokCdnUrl } from "./hosts";
import type { YtdlpInfo } from "./ytdlp";

/**
 * TikTok photo posts, as yt-dlp reads them through this service's plugin
 * (plugins/mostsaver): yt-dlp fetches the post exactly as it does a video,
 * and the plugin adds the photos. The service only picks what to deliver.
 */

/** A photo post as the service delivers it. */
export interface PhotoPost {
  id: string;
  /** One file per photo, in the post's order, all on TikTok's file servers. */
  photos: { url: string; ext: string }[];
  /** The post's whole sound, when TikTok offers one. */
  audio?: string;
  /** How long the sound lasts, in seconds, as TikTok says. */
  audioSeconds?: number;
}

/**
 * The post, or a Cobalt-style error code and a reason for the logs, always
 * from a fixed vocabulary: never the link or a file URL.
 */
export type PhotoRead = { ok: true; post: PhotoPost } | { ok: false; code: string; reason: string };

/** TikTok's photo posts top out at 35 photos; more means the answer is not what it seems. */
export const MAX_PHOTOS = 100;

const fail = (code: string, reason: string): PhotoRead => ({ ok: false, code, reason });

function extensionOf(url: string): string {
  const match = /\.(jpe?g|png|webp|heic)$/i.exec(new URL(url).pathname);
  const ext = match?.[1].toLowerCase() ?? "jpg";
  return ext === "jpeg" ? "jpg" : ext;
}

/** The JPEG copy of a photo when TikTok lists one (it lists the same file on two servers), else its first copy. */
function pickPhoto(urls: string[]): { url: string; ext: string } | null {
  const usable = urls.filter((url) => isTikTokCdnUrl(url));
  const url = usable.find((candidate) => /\.jpe?g$/i.test(new URL(candidate).pathname)) ?? usable[0];
  return url ? { url, ext: extensionOf(url) } : null;
}

/**
 * The photo post in yt-dlp's answer, or null when the answer is not a photo
 * post (a video). All or nothing: a carousel with a photo missing would look
 * complete and is not.
 */
export function photoPostFrom(info: YtdlpInfo): PhotoRead | null {
  if (!info.photos || info.photos.length === 0) return null;
  if (info.photos.length > MAX_PHOTOS) return fail("error.api.fetch.empty", "too many photos");
  const photos = info.photos.map((photo) => pickPhoto(photo.urls));
  if (photos.some((photo) => photo === null)) return fail("error.api.fetch.empty", "photo off cdn");

  const post: PhotoPost = { id: info.id, photos: photos as { url: string; ext: string }[] };
  // yt-dlp lists the post's sound as the audio-only format "audio" (TikTok's music.playUrl).
  const sound = info.formats.find(
    (format) => format.format_id === "audio" && (format.vcodec ?? "none") === "none" && isTikTokCdnUrl(format.url),
  );
  if (sound) {
    post.audio = sound.url;
    if (info.duration && info.duration > 0) post.audioSeconds = info.duration;
  }
  return { ok: true, post };
}
