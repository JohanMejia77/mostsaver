import type { Locale } from "@/lib/tools/types";
import type { ButtonTool } from "./story-button";

/**
 * The MostSaver button's 30 s explainers, shown on the tools it reads for in
 * place of a link field (pasting a link there cannot read a story or a
 * profile). Each tool and language has phone (vertical, for touch screens) and
 * computer (horizontal) flows, in two browser sets: Chrome by default (used on
 * Chrome and every non-Safari browser) and Safari (auto-detected on macOS, iOS
 * and iPadOS Safari). Made from video/story-button/ (see its README) and served
 * from public/videos/story-button/. The languages listed here have their own;
 * every other language shows the English ones, the site's default language.
 */
export const STORY_VIDEO_LOCALES: Record<ButtonTool, readonly Locale[]> = {
  "instagram-story": ["es", "en", "ja"],
  "instagram-profile": ["es", "en", "ja"],
  "facebook-story": ["es", "en", "ja"],
};

export const STORY_VIDEO_BROWSERS = ["chrome", "safari"] as const;
export type StoryVideoBrowser = (typeof STORY_VIDEO_BROWSERS)[number];
export const DEFAULT_STORY_VIDEO_BROWSER: StoryVideoBrowser = "chrome";

/** What each tool's files are called, before their language. */
const FILE_NAMES: Record<ButtonTool, string> = {
  "instagram-story": "instagram",
  "instagram-profile": "instagram-profile",
  "facebook-story": "facebook",
};

/** What a language without its own videos shows. */
export const STORY_VIDEO_FALLBACK: Locale = "en";

/** The language a page's videos speak: the page's own, or English. */
export function storyVideoLanguage(tool: ButtonTool, locale: Locale): Locale {
  return STORY_VIDEO_LOCALES[tool].includes(locale) ? locale : STORY_VIDEO_FALLBACK;
}

export type StoryVideoFile = {
  /** H.264 MP4 without sound, its index first (faststart). */
  src: string;
  /** The video's first frame, WebP. */
  poster: string;
  width: number;
  height: number;
};

export type StoryVideoPair = { phone: StoryVideoFile; desktop: StoryVideoFile };
export type StoryVideos = Record<StoryVideoBrowser, StoryVideoPair>;

/** The web copies' sizes, scaled down from the 1080 x 1920 and 1920 x 1080 renders. */
const SIZES = {
  phone: { width: 900, height: 1600 },
  desktop: { width: 1280, height: 720 },
} as const;

const SAFARI_VERSION = /\bVersion\/[\d.]+/i;
const SAFARI_TOKEN = /\bSafari\//i;
const NON_SAFARI =
  /\b(?:Chrome|Chromium|HeadlessChrome|CriOS|FxiOS|Edg|EdgA|EdgiOS|OPR|OPiOS|OPT|Android|SamsungBrowser|YaBrowser|UCBrowser|DuckDuckGo|Vivaldi|Brave|GSA|FBAN|FBAV|Instagram|MicroMessenger|Orion|Whale|Puffin|Focus|Silk)\b|Line\//i;

/**
 * Picks Safari's explainer videos when the visitor is actually in Safari
 * (macOS, iOS, iPadOS) and Chrome's by default everywhere else — including
 * Chrome, Edge and Firefox on iOS (`CriOS`, `EdgiOS`, `FxiOS`), Android
 * browsers and in-app webviews, all of which include `Safari/` in their UA.
 */
export function detectStoryVideoBrowser(userAgent: string): StoryVideoBrowser {
  if (SAFARI_VERSION.test(userAgent) && SAFARI_TOKEN.test(userAgent) && !NON_SAFARI.test(userAgent)) {
    return "safari";
  }
  return DEFAULT_STORY_VIDEO_BROWSER;
}

export function storyVideos(tool: ButtonTool, locale: Locale): StoryVideos {
  const language = storyVideoLanguage(tool, locale);
  const pair = (browser: StoryVideoBrowser): StoryVideoPair => {
    const suffix = browser === "safari" ? "-safari" : "";
    const file = (version: keyof typeof SIZES): StoryVideoFile => {
      const base = `/videos/story-button/${FILE_NAMES[tool]}-${language}-${version}${suffix}`;
      return { src: `${base}.mp4`, poster: `${base}.webp`, ...SIZES[version] };
    };
    return { phone: file("phone"), desktop: file("desktop") };
  };
  return { chrome: pair("chrome"), safari: pair("safari") };
}
