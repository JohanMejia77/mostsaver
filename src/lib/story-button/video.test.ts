import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { LOCALES } from "@/lib/tools/registry";
import { BUTTON_NETWORKS } from "./story-button";
import { STORY_VIDEO_LOCALES, storyVideo } from "./video";

const PUBLIC = join(import.meta.dir, "../../../public");

describe("storyVideo", () => {
  test("cada video listado existe en public/, con su póster", () => {
    for (const network of BUTTON_NETWORKS) {
      for (const locale of STORY_VIDEO_LOCALES[network]) {
        const video = storyVideo(network, locale);
        expect(video).toBeDefined();
        expect(existsSync(join(PUBLIC, video!.src))).toBe(true);
        expect(existsSync(join(PUBLIC, video!.poster))).toBe(true);
      }
    }
  });

  test("un idioma sin video propio no recibe el de otro", () => {
    for (const network of BUTTON_NETWORKS) {
      for (const locale of LOCALES.filter((l) => !STORY_VIDEO_LOCALES[network].includes(l))) {
        expect(storyVideo(network, locale)).toBeUndefined();
      }
    }
  });

  test("la versión en español de cada red, vertical 9:16", () => {
    expect(storyVideo("instagram", "es")).toEqual({
      src: "/videos/story-button/instagram-es.mp4",
      poster: "/videos/story-button/instagram-es.webp",
      width: 900,
      height: 1600,
    });
    const facebook = storyVideo("facebook", "es")!;
    expect(facebook.src).toBe("/videos/story-button/facebook-es.mp4");
    expect(facebook.width / facebook.height).toBe(9 / 16);
  });
});
