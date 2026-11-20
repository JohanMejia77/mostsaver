import { isTikTokCdnUrl, isTikTokUrl } from "./hosts";

/**
 * TikTok photo posts. yt-dlp does not take them, so the service reads the
 * post's public page itself: one request, with Bun's own User-Agent and no
 * cookies. When TikTok answers with its "Please wait…" challenge instead, the
 * service says so and stops: it never solves or works around the challenge.
 */

/** A photo post's address: /@user/photo/<id>. */
export interface PhotoTarget {
  user: string;
  id: string;
}

/** A photo post as the service delivers it. */
export interface PhotoPost {
  id: string;
  /** One file per photo, in the post's order, all on TikTok's file servers. */
  photos: { url: string; ext: string }[];
  /** The post's whole sound, when TikTok offers one. */
  audio?: string;
}

/**
 * The post, or a Cobalt-style error code and a reason for the logs, always
 * from a fixed vocabulary: never the link or a file URL.
 */
export type PhotoRead = { ok: true; post: PhotoPost } | { ok: false; code: string; reason: string };

/** TikTok's photo posts top out at 35 photos; more means the page is not what it seems. */
export const MAX_PHOTOS = 100;
/** Post pages weigh about 0.5 MB. */
export const MAX_PAGE_BYTES = 4 * 1024 * 1024;

const PHOTO_PATH = /^\/@([\w.-]{1,64})\/photo\/(\d{1,30})\/?$/;
const POST_HOSTS = new Set(["www.tiktok.com", "tiktok.com", "m.tiktok.com"]);
const UNIVERSAL_DATA = /<script[^>]+\bid="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/;
const CHALLENGE = /_wafchallengeid|<p id="wci"/;

const fail = (code: string, reason: string): PhotoRead => ({ ok: false, code, reason });

/** The post a photo link points to, or null when it is not a photo post's link. */
export function photoPostOf(link: string): PhotoTarget | null {
  if (!isTikTokUrl(link)) return null;
  const url = new URL(link);
  if (!POST_HOSTS.has(url.hostname.toLowerCase())) return null;
  const match = PHOTO_PATH.exec(url.pathname);
  return match ? { user: match[1], id: match[2] } : null;
}

/** TikTok serves a photo post's data only on its /video/ address; /photo/ pages carry none. */
export function postPageUrl(target: PhotoTarget): string {
  return `https://www.tiktok.com/@${target.user}/video/${target.id}`;
}

function extensionOf(url: string): string {
  const match = /\.(jpe?g|png|webp|heic)$/i.exec(new URL(url).pathname);
  const ext = match?.[1].toLowerCase() ?? "jpg";
  return ext === "jpeg" ? "jpg" : ext;
}

/** The JPEG copy of a photo when TikTok lists one (it lists the same file on two servers), else its first copy. */
function pickPhoto(urlList: unknown): { url: string; ext: string } | null {
  if (!Array.isArray(urlList)) return null;
  const usable = urlList.filter((url): url is string => typeof url === "string" && isTikTokCdnUrl(url));
  const url = usable.find((candidate) => /\.jpe?g$/i.test(new URL(candidate).pathname)) ?? usable[0];
  return url ? { url, ext: extensionOf(url) } : null;
}

type Item = {
  id?: unknown;
  isContentClassified?: unknown;
  imagePost?: { images?: unknown };
  music?: { playUrl?: unknown };
};

/** Reads a photo post out of the page TikTok serves on its /video/ address. */
export function parsePhotoPost(html: string, id: string): PhotoRead {
  const match = UNIVERSAL_DATA.exec(html);
  if (!match) {
    // TikTok's "Please wait…" page: it is throttling this server. Waiting a minute helps.
    return CHALLENGE.test(html) ? fail("error.api.fetch.rate", "challenge") : fail("error.api.fetch.fail", "no post data");
  }
  let scope: Record<string, unknown> | undefined;
  try {
    scope = (JSON.parse(match[1]) as { __DEFAULT_SCOPE__?: Record<string, unknown> } | null)?.__DEFAULT_SCOPE__;
  } catch {
    return fail("error.api.fetch.fail", "unreadable post data");
  }
  const detail = scope?.["webapp.video-detail"] as { statusCode?: unknown; itemInfo?: { itemStruct?: unknown } } | undefined;
  if (!detail || typeof detail !== "object") return fail("error.api.fetch.fail", "no post data");

  // 10204 gone, 10216 private post, 10222 private account…: none of them is public.
  const status = typeof detail.statusCode === "number" ? detail.statusCode : 0;
  if (status !== 0) return fail("error.api.content.post.unavailable", `status ${status}`);
  const item = detail.itemInfo?.itemStruct as Item | undefined;
  if (!item || typeof item !== "object" || String(item.id ?? "") !== id) {
    return fail("error.api.content.post.unavailable", "no post");
  }
  // Posts TikTok shows only to signed-in adults.
  if (item.isContentClassified === true) return fail("error.api.content.post.age", "age restricted");

  const images = item.imagePost?.images;
  if (!Array.isArray(images) || images.length === 0) return fail("error.api.fetch.empty", "no photos");
  if (images.length > MAX_PHOTOS) return fail("error.api.fetch.empty", "too many photos");
  const photos = images.map((image) => pickPhoto((image as { imageURL?: { urlList?: unknown } })?.imageURL?.urlList));
  // All or nothing: a carousel with a photo missing would look complete and is not.
  if (photos.some((photo) => photo === null)) return fail("error.api.fetch.empty", "photo off cdn");

  const post: PhotoPost = { id, photos: photos as { url: string; ext: string }[] };
  const sound = item.music?.playUrl;
  if (typeof sound === "string" && isTikTokCdnUrl(sound)) post.audio = sound;
  return { ok: true, post };
}

/** The response's text, or null past `max` bytes. */
async function readCapped(response: Response, max: number): Promise<string | null> {
  if (Number(response.headers.get("content-length")) > max) {
    response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Fetches and reads a photo post within `timeoutMs`. Redirects are followed
 * only while they stay on TikTok; one to its login page means the post is
 * not public.
 */
export async function readPhotoPost(
  target: PhotoTarget,
  options: { timeoutMs: number; fetch?: typeof fetch },
): Promise<PhotoRead> {
  const doFetch = options.fetch ?? fetch;
  const signal = AbortSignal.timeout(options.timeoutMs);
  let url = postPageUrl(target);
  try {
    for (let hop = 0; hop < 3; hop += 1) {
      const response = await doFetch(url, { redirect: "manual", signal, headers: { Accept: "text/html" } });
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        response.body?.cancel().catch(() => {});
        const next = new URL(location, url);
        if (!isTikTokUrl(next.href)) return fail("error.api.fetch.fail", "redirect off tiktok");
        if (next.pathname.startsWith("/login")) return fail("error.api.content.post.unavailable", "login");
        url = next.href;
        continue;
      }
      if (!response.ok) {
        response.body?.cancel().catch(() => {});
        return fail(response.status === 429 ? "error.api.fetch.rate" : "error.api.fetch.fail", `HTTP ${response.status}`);
      }
      const html = await readCapped(response, MAX_PAGE_BYTES);
      if (html === null) return fail("error.api.fetch.fail", "page too large");
      return parsePhotoPost(html, target.id);
    }
    return fail("error.api.fetch.fail", "too many redirects");
  } catch {
    return fail("error.api.fetch.fail", signal.aborted ? "timeout" : "network");
  }
}

/**
 * Where a short link leads, read from its redirect without following it, or
 * null when it does not lead to TikTok (or does not answer in time). Never throws.
 */
export async function followShortLink(
  link: string,
  options: { timeoutMs: number; fetch?: typeof fetch },
): Promise<string | null> {
  const doFetch = options.fetch ?? fetch;
  try {
    const response = await doFetch(link, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    response.body?.cancel().catch(() => {});
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) return null;
    const target = new URL(location, link).href;
    return isTikTokUrl(target) ? target : null;
  } catch {
    return null;
  }
}
