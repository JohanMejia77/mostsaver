import type { Locale } from "@/lib/tools/types";
import type { ButtonTool } from "./story-button";

/**
 * The MostSaver button's 30 s explainers, shown on the tools it reads for in
 * place of a link field (pasting a link there cannot read a story or a
 * profile). Each tool and language has two: the phone flow (vertical, for touch
 * screens: the code copied into a bookmark, found by typing MostSaver in the
 * address bar) and the computer flow (horizontal: the button dragged to the
 * bookmarks bar). Made from video/story-button/ (see its README) and served
 * from public/videos/story-button/. The languages listed here have their own;
 * every other language shows the English ones, the site's default language.
 */
export const STORY_VIDEO_LOCALES: Record<ButtonTool, readonly Locale[]> = {
  "instagram-story": ["es", "en", "ja"],
  "instagram-profile": ["es", "en", "ja"],
  "facebook-story": ["es", "en", "ja"],
};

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

export type StoryVideos = { phone: StoryVideoFile; desktop: StoryVideoFile };

/** The web copies' sizes, scaled down from the 1080 x 1920 and 1920 x 1080 renders. */
const SIZES = {
  phone: { width: 900, height: 1600 },
  desktop: { width: 1280, height: 720 },
} as const;

export function storyVideos(tool: ButtonTool, locale: Locale): StoryVideos {
  const language = storyVideoLanguage(tool, locale);
  const file = (version: keyof typeof SIZES): StoryVideoFile => {
    const base = `/videos/story-button/${FILE_NAMES[tool]}-${language}-${version}`;
    return { src: `${base}.mp4`, poster: `${base}.webp`, ...SIZES[version] };
  };
  return { phone: file("phone"), desktop: file("desktop") };
}
