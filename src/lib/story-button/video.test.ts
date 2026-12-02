import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { LOCALES } from "@/lib/tools/registry";
import { BUTTON_NETWORKS } from "./story-button";
import { STORY_VIDEO_FALLBACK, STORY_VIDEO_LOCALES, storyVideoLanguage, storyVideos } from "./video";

const PUBLIC = join(import.meta.dir, "../../../public");

describe("storyVideos", () => {
  test("cada video listado existe en public/, en sus dos versiones y con su póster", () => {
    for (const network of BUTTON_NETWORKS) {
      for (const locale of STORY_VIDEO_LOCALES[network]) {
        const videos = storyVideos(network, locale);
        for (const video of [videos.phone, videos.desktop]) {
          expect(existsSync(join(PUBLIC, video.src))).toBe(true);
          expect(existsSync(join(PUBLIC, video.poster))).toBe(true);
        }
      }
    }
  });

  test("un idioma sin videos propios muestra los ingleses", () => {
    expect(STORY_VIDEO_FALLBACK).toBe("en");
    for (const network of BUTTON_NETWORKS) {
      expect(STORY_VIDEO_LOCALES[network]).toContain(STORY_VIDEO_FALLBACK);
      for (const locale of LOCALES) {
        const own = STORY_VIDEO_LOCALES[network].includes(locale);
        expect(storyVideoLanguage(network, locale)).toBe(own ? locale : "en");
        expect(storyVideos(network, locale).phone.src).toBe(
          `/videos/story-button/${network}-${own ? locale : "en"}-phone.mp4`,
        );
      }
    }
    expect(storyVideos("facebook", "fr").desktop.src).toBe("/videos/story-button/facebook-en-desktop.mp4");
    expect(storyVideos("instagram", "es").phone.src).toBe("/videos/story-button/instagram-es-phone.mp4");
  });

  test("el del teléfono es vertical 9:16 y el de escritorio horizontal 16:9", () => {
    expect(storyVideos("instagram", "es")).toEqual({
      phone: {
        src: "/videos/story-button/instagram-es-phone.mp4",
        poster: "/videos/story-button/instagram-es-phone.webp",
        width: 900,
        height: 1600,
      },
      desktop: {
        src: "/videos/story-button/instagram-es-desktop.mp4",
        poster: "/videos/story-button/instagram-es-desktop.webp",
        width: 1280,
        height: 720,
      },
    });
    const { phone, desktop } = storyVideos("facebook", "es");
    expect(phone.src).toBe("/videos/story-button/facebook-es-phone.mp4");
    expect(phone.width / phone.height).toBe(9 / 16);
    expect(desktop.width / desktop.height).toBe(16 / 9);
  });
});
