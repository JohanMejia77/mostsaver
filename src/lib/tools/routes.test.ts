import { describe, expect, test } from "bun:test";
import { isKnownPath } from "./routes";

const parts = (path: string) => path.split("/").filter(Boolean);

describe("isKnownPath", () => {
  test.each([
    "/es",
    "/en",
    "/es/tiktok",
    "/es/x",
    "/es/facebook",
    "/es/terminos",
    "/en/privacy",
    "/es/tiktok/descargar-videos",
    "/en/instagram/reels-downloader",
    "/es/opengraph-image",
    "/es/tiktok/descargar-videos/opengraph-image",
  ])("conoce %s", (path) => {
    expect(isKnownPath(parts(path))).toBe(true);
  });

  test.each([
    "/es/facebook/descargar-historias",
    "/es/instagram/descargar-historias",
    "/en/terminos",
    "/es/terms",
    "/es/myspace",
    "/es/tiktok/video-downloader",
    "/es/tiktok/descargar-videos/extra",
    "/es/tiktok/descargar-videos/opengraph-image/x",
    "/fr",
  ])("no conoce %s", (path) => {
    expect(isKnownPath(parts(path))).toBe(false);
  });
});
