import type { Locale } from "@/lib/tools/types";
import type { ButtonNetwork } from "./story-button";

/**
 * The MostSaver button's 30 s explainer, shown on its story tools in place of
 * a link field (pasting a link there cannot read a story). One video per
 * network and language, made from video/story-button/ (see its README) and
 * served from public/videos/story-button/. A language without its own video
 * shows none, never another language's.
 */
export const STORY_VIDEO_LOCALES: Record<ButtonNetwork, readonly Locale[]> = {
  instagram: ["es"],
  facebook: ["es"],
};

/** The web copies' size: 9:16, scaled down from the 1080 x 1920 render. */
const WIDTH = 900;
const HEIGHT = 1600;

export type StoryVideo = {
  /** H.264 MP4 without sound, its index first (faststart). */
  src: string;
  /** The video's first frame, WebP. */
  poster: string;
  width: number;
  height: number;
};

export function storyVideo(network: ButtonNetwork, locale: Locale): StoryVideo | undefined {
  if (!STORY_VIDEO_LOCALES[network].includes(locale)) return undefined;
  const base = `/videos/story-button/${network}-${locale}`;
  return { src: `${base}.mp4`, poster: `${base}.webp`, width: WIDTH, height: HEIGHT };
}
