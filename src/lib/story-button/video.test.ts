import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { LOCALES } from "@/lib/tools/registry";
import { BUTTON_TOOLS } from "./story-button";
import { STORY_VIDEO_FALLBACK, STORY_VIDEO_LOCALES, storyVideoLanguage, storyVideos } from "./video";

const PUBLIC = join(import.meta.dir, "../../../public");

describe("storyVideos", () => {
  test("cada video listado existe en public/, en sus dos versiones y con su póster", () => {
    for (const tool of BUTTON_TOOLS) {
      for (const locale of STORY_VIDEO_LOCALES[tool]) {
        const videos = storyVideos(tool, locale);
        for (const video of [videos.phone, videos.desktop]) {
          expect(existsSync(join(PUBLIC, video.src))).toBe(true);
          expect(existsSync(join(PUBLIC, video.poster))).toBe(true);
        }
      }
    }
  });

  test("un idioma sin videos propios muestra los ingleses", () => {
    expect(STORY_VIDEO_FALLBACK).toBe("en");
    for (const tool of BUTTON_TOOLS) {
      expect(STORY_VIDEO_LOCALES[tool]).toContain(STORY_VIDEO_FALLBACK);
      for (const locale of LOCALES) {
        const own = STORY_VIDEO_LOCALES[tool].includes(locale);
        expect(storyVideoLanguage(tool, locale)).toBe(own ? locale : "en");
        expect(storyVideos(tool, locale)).toEqual(storyVideos(tool, own ? locale : "en"));
      }
    }
    expect(storyVideos("facebook-story", "fr").desktop.src).toBe("/videos/story-button/facebook-en-desktop.mp4");
    expect(storyVideos("instagram-story", "es").phone.src).toBe("/videos/story-button/instagram-es-phone.mp4");
  });

  test("el japonés tiene los suyos en las tres herramientas", () => {
    expect(storyVideos("instagram-story", "ja").phone.src).toBe("/videos/story-button/instagram-ja-phone.mp4");
    expect(storyVideos("facebook-story", "ja").desktop.src).toBe("/videos/story-button/facebook-ja-desktop.mp4");
    expect(storyVideos("instagram-profile", "ja").phone.poster).toBe(
      "/videos/story-button/instagram-profile-ja-phone.webp",
    );
  });

  test("las fotos de perfil tienen los suyos, distintos de los de las historias de Instagram", () => {
    expect(storyVideos("instagram-profile", "es").phone.src).toBe(
      "/videos/story-button/instagram-profile-es-phone.mp4",
    );
    expect(storyVideos("instagram-profile", "ar").desktop).toMatchObject({
      src: "/videos/story-button/instagram-profile-en-desktop.mp4",
      poster: "/videos/story-button/instagram-profile-en-desktop.webp",
    });
  });

  test("el del teléfono es vertical 9:16 y el de escritorio horizontal 16:9", () => {
    expect(storyVideos("instagram-story", "es")).toEqual({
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
    const { phone, desktop } = storyVideos("facebook-story", "es");
    expect(phone.src).toBe("/videos/story-button/facebook-es-phone.mp4");
    expect(phone.width / phone.height).toBe(9 / 16);
    expect(desktop.width / desktop.height).toBe(16 / 9);
  });
});
