import { describe, expect, test } from "bun:test";
import { isKnownPath, redirectFor } from "./routes";

const parts = (path: string) => path.split("/").filter(Boolean);

describe("isKnownPath", () => {
  test.each([
    "/es",
    "/en",
    "/es/instagram",
    "/es/tiktok",
    "/es/tiktok/descargar-videos",
    "/es/tiktok/descargar-fotos",
    "/en/tiktok/photo-downloader",
    "/es/tiktok/descargar-historias",
    "/en/tiktok/story-downloader",
    "/es/x",
    "/es/facebook",
    "/es/terminos",
    "/en/privacy",
    "/ja/tiktok/video-downloader",
    "/zh-TW/instagram/reels-downloader",
    "/ar/terms",
    "/es/instagram/descargar-reels",
    "/en/instagram/reels-downloader",
    "/es/instagram/descargar-historias",
    "/en/instagram/story-downloader",
    "/fr/instagram/story-downloader",
    "/es/facebook/descargar-historias",
    "/en/facebook/story-downloader",
    "/de/facebook/story-downloader",
    "/es/opengraph-image",
    "/es/instagram/descargar-reels/opengraph-image",
  ])("conoce %s", (path) => {
    expect(isKnownPath(parts(path))).toBe(true);
  });

  test.each([
    "/es/facebook/story-downloader",
    "/en/facebook/descargar-historias",
    "/es/instagram/story-downloader",
    "/es/tiktok/story-downloader",
    "/en/terminos",
    "/es/terms",
    "/es/myspace",
    "/es/tiktok/video-downloader",
    "/es/instagram/descargar-reels/extra",
    "/es/instagram/descargar-reels/opengraph-image/x",
    "/xx",
    "/zh-cn",
  ])("no conoce %s", (path) => {
    expect(isKnownPath(parts(path))).toBe(false);
  });
});

describe("redirectFor", () => {
  test("una red sin hub lleva a su única herramienta", () => {
    expect(redirectFor(parts("/es/x"))).toBe("/es/x/descargar-videos");
    expect(redirectFor(parts("/en/x"))).toBe("/en/x/video-downloader");
  });

  test("lo demás no redirige", () => {
    for (const path of ["/es", "/es/instagram", "/es/tiktok", "/es/terminos", "/es/x/descargar-videos", "/es/nope"]) {
      expect(redirectFor(parts(path))).toBeNull();
    }
  });
});
