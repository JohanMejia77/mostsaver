import { describe, expect, test } from "bun:test";
import { MAX_PHOTOS, photoPostFrom } from "./posts";
import type { YtdlpInfo } from "./ytdlp";

const ID = "7686564662686649608";
const CDN = "https://p16-common-sign.tiktokcdn.com/tos-alisg-i-photomode-sg";
const CDN_B = "https://p19-common-sign.tiktokcdn.com/tos-alisg-i-photomode-sg";
const SOUND = "https://v77.tiktokcdn.com/abc/video/tos/sound/?a=1233&mime_type=audio_mpeg";

/** yt-dlp's answer for a photo post, as the plugin makes it. */
const info = (over: Partial<YtdlpInfo> = {}): YtdlpInfo => ({
  id: ID,
  formats: [{ format_id: "audio", url: SOUND, ext: "mp3", vcodec: "none" }],
  photos: [
    { urls: [`${CDN}/a~tplv-photomode-image.jpeg?x=1`, `${CDN_B}/a~tplv-photomode-image.jpeg?x=2`], width: 1080, height: 1440 },
    { urls: [`${CDN}/b~tplv-photomode-image.webp?x=3`, `${CDN_B}/b~tplv-photomode-image.jpeg?x=4`], width: 1440, height: 1920 },
  ],
  duration: 28,
  ...over,
});

describe("photoPostFrom", () => {
  test("las fotos en orden, en JPEG cuando TikTok lo ofrece, y el sonido completo con su duración", () => {
    expect(photoPostFrom(info())).toEqual({
      ok: true,
      post: {
        id: ID,
        photos: [
          { url: `${CDN}/a~tplv-photomode-image.jpeg?x=1`, ext: "jpg" },
          { url: `${CDN_B}/b~tplv-photomode-image.jpeg?x=4`, ext: "jpg" },
        ],
        audio: SOUND,
        audioSeconds: 28,
      },
    });
  });

  test("una respuesta sin fotos es un video: null", () => {
    expect(photoPostFrom({ id: "1", formats: [{ format_id: "h264", url: "https://v/x", vcodec: "h264" }] })).toBeNull();
    expect(photoPostFrom(info({ photos: [] }))).toBeNull();
  });

  test("solo URLs de los servidores de archivos de TikTok; sin JPEG, la primera copia con su extensión", () => {
    const read = photoPostFrom(info({ photos: [{ urls: ["https://evil.example/a.jpeg", `${CDN_B}/a.webp?x=1`] }] }));
    expect(read).toMatchObject({ ok: true, post: { photos: [{ url: `${CDN_B}/a.webp?x=1`, ext: "webp" }] } });
  });

  test("todas o ninguna: una foto sin copia válida hace fallar la publicación", () => {
    expect(photoPostFrom(info({ photos: [{ urls: [`${CDN}/a.jpeg`] }, { urls: ["https://evil.example/b.jpeg"] }] }))).toEqual({
      ok: false,
      code: "error.api.fetch.empty",
      reason: "photo off cdn",
    });
    expect(photoPostFrom(info({ photos: [{ urls: [] }] }))).toMatchObject({ reason: "photo off cdn" });
  });

  test("sin sonido, o con un sonido fuera de TikTok, la publicación llega sin audio", () => {
    for (const formats of [[], [{ format_id: "audio", url: "https://evil.example/a.mp3", vcodec: "none" }]]) {
      const read = photoPostFrom(info({ formats }));
      expect(read?.ok).toBe(true);
      expect(read?.ok && read.post.audio).toBeFalsy();
      expect(read?.ok && read.post.audioSeconds).toBeFalsy();
    }
  });

  test("demasiadas fotos → fetch.empty", () => {
    const many = Array.from({ length: MAX_PHOTOS + 1 }, (_, n) => ({ urls: [`${CDN}/${n}.jpeg`] }));
    expect(photoPostFrom(info({ photos: many }))).toMatchObject({ ok: false, code: "error.api.fetch.empty" });
  });
});
