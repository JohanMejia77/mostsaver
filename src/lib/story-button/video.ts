import type { Locale } from "@/lib/tools/types";
import type { ButtonNetwork } from "./story-button";

/**
 * The MostSaver button's 30 s explainers, shown on its story tools in place of
 * a link field (pasting a link there cannot read a story). Each network and
 * language has two: the phone flow (vertical, for touch screens: the code
 * copied into a bookmark, found by typing MostSaver in the address bar) and the
 * computer flow (horizontal: the button dragged to the bookmarks bar). Made
 * from video/story-button/ (see its README) and served from
 * public/videos/story-button/. A language without its own videos shows none,
 * never another language's.
 */
export const STORY_VIDEO_LOCALES: Record<ButtonNetwork, readonly Locale[]> = {
  instagram: ["es"],
  facebook: ["es"],
};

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

export function storyVideos(network: ButtonNetwork, locale: Locale): StoryVideos | undefined {
  if (!STORY_VIDEO_LOCALES[network].includes(locale)) return undefined;
  const file = (version: keyof typeof SIZES): StoryVideoFile => {
    const base = `/videos/story-button/${network}-${locale}-${version}`;
    return { src: `${base}.mp4`, poster: `${base}.webp`, ...SIZES[version] };
  };
  return { phone: file("phone"), desktop: file("desktop") };
}
