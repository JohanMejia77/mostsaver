import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { LOCALES } from "@/lib/tools/registry";
import { BUTTON_TOOLS } from "./story-button";
import {
  DEFAULT_STORY_VIDEO_BROWSER,
  detectStoryVideoBrowser,
  STORY_VIDEO_BROWSERS,
  STORY_VIDEO_FALLBACK,
  STORY_VIDEO_LOCALES,
  storyVideoLanguage,
  storyVideos,
} from "./video";

const PUBLIC = join(import.meta.dir, "../../../public");

describe("storyVideos", () => {
  test("cada video listado existe en public/, en Chrome y Safari, en teléfono y escritorio, con su póster", () => {
    for (const tool of BUTTON_TOOLS) {
      for (const locale of STORY_VIDEO_LOCALES[tool]) {
        const videos = storyVideos(tool, locale);
        for (const browser of STORY_VIDEO_BROWSERS) {
          for (const video of [videos[browser].phone, videos[browser].desktop]) {
            expect(existsSync(join(PUBLIC, video.src))).toBe(true);
            expect(existsSync(join(PUBLIC, video.poster))).toBe(true);
          }
        }
      }
    }
  });

  test("un idioma sin videos propios muestra los ingleses en ambos navegadores", () => {
    expect(STORY_VIDEO_FALLBACK).toBe("en");
    for (const tool of BUTTON_TOOLS) {
      expect(STORY_VIDEO_LOCALES[tool]).toContain(STORY_VIDEO_FALLBACK);
      for (const locale of LOCALES) {
        const own = STORY_VIDEO_LOCALES[tool].includes(locale);
        expect(storyVideoLanguage(tool, locale)).toBe(own ? locale : "en");
        expect(storyVideos(tool, locale)).toEqual(storyVideos(tool, own ? locale : "en"));
      }
    }
    expect(storyVideos("facebook-story", "fr").chrome.desktop.src).toBe("/videos/story-button/facebook-en-desktop.mp4");
    expect(storyVideos("facebook-story", "fr").safari.desktop.src).toBe(
      "/videos/story-button/facebook-en-desktop-safari.mp4",
    );
    expect(storyVideos("instagram-story", "es").chrome.phone.src).toBe("/videos/story-button/instagram-es-phone.mp4");
    expect(storyVideos("instagram-story", "es").safari.phone.src).toBe(
      "/videos/story-button/instagram-es-phone-safari.mp4",
    );
  });

  test("el japonés tiene los suyos en las tres herramientas, en Chrome y Safari", () => {
    expect(storyVideos("instagram-story", "ja").chrome.phone.src).toBe("/videos/story-button/instagram-ja-phone.mp4");
    expect(storyVideos("instagram-story", "ja").safari.phone.src).toBe(
      "/videos/story-button/instagram-ja-phone-safari.mp4",
    );
    expect(storyVideos("facebook-story", "ja").chrome.desktop.src).toBe("/videos/story-button/facebook-ja-desktop.mp4");
    expect(storyVideos("facebook-story", "ja").safari.desktop.src).toBe(
      "/videos/story-button/facebook-ja-desktop-safari.mp4",
    );
    expect(storyVideos("instagram-profile", "ja").safari.phone.poster).toBe(
      "/videos/story-button/instagram-profile-ja-phone-safari.webp",
    );
  });

  test("las fotos de perfil tienen los suyos, distintos de los de las historias de Instagram", () => {
    expect(storyVideos("instagram-profile", "es").chrome.phone.src).toBe(
      "/videos/story-button/instagram-profile-es-phone.mp4",
    );
    expect(storyVideos("instagram-profile", "es").safari.phone.src).toBe(
      "/videos/story-button/instagram-profile-es-phone-safari.mp4",
    );
    expect(storyVideos("instagram-profile", "ar").safari.desktop).toMatchObject({
      src: "/videos/story-button/instagram-profile-en-desktop-safari.mp4",
      poster: "/videos/story-button/instagram-profile-en-desktop-safari.webp",
    });
  });

  test("el del teléfono es vertical 9:16 y el de escritorio horizontal 16:9", () => {
    expect(storyVideos("instagram-story", "es")).toEqual({
      chrome: {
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
      },
      safari: {
        phone: {
          src: "/videos/story-button/instagram-es-phone-safari.mp4",
          poster: "/videos/story-button/instagram-es-phone-safari.webp",
          width: 900,
          height: 1600,
        },
        desktop: {
          src: "/videos/story-button/instagram-es-desktop-safari.mp4",
          poster: "/videos/story-button/instagram-es-desktop-safari.webp",
          width: 1280,
          height: 720,
        },
      },
    });
    const { chrome, safari } = storyVideos("facebook-story", "es");
    expect(chrome.phone.src).toBe("/videos/story-button/facebook-es-phone.mp4");
    expect(safari.phone.src).toBe("/videos/story-button/facebook-es-phone-safari.mp4");
    expect(safari.phone.width / safari.phone.height).toBe(9 / 16);
    expect(safari.desktop.width / safari.desktop.height).toBe(16 / 9);
  });
});

describe("detectStoryVideoBrowser", () => {
  test("detecta Safari en iPhone, iPad y Mac", () => {
    const safariUAs = [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
    ];
    for (const ua of safariUAs) {
      expect(detectStoryVideoBrowser(ua)).toBe("safari");
    }
  });

  test("mantiene Chrome por defecto en Chrome, navegadores de iOS que no son Safari, Android, Firefox, Edge y webviews", () => {
    expect(DEFAULT_STORY_VIDEO_BROWSER).toBe("chrome");
    const nonSafariUAs = [
      "",
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.81 Mobile Safari/537.36",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/132.0 Mobile/15E148 Safari/605.1.15",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/131.0.2903.70 Mobile/15E148 Safari/605.1.15",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:132.0) Gecko/20100101 Firefox/132.0",
      "Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/125.0.0.0 Mobile Safari/537.36",
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0.0",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/480.0.0.0]",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1 GSA/340.0",
    ];
    for (const ua of nonSafariUAs) {
      expect(detectStoryVideoBrowser(ua)).toBe("chrome");
    }
  });
});
