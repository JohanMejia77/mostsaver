import { describe, expect, test } from "bun:test";
import type { ToolId } from "@/lib/tools/types";
import { collageSets } from "./collage";

const liveSet = (ids: ToolId[]) => (id: ToolId) => ids.includes(id);

describe("collageSets", () => {
  test("tres conjuntos de tres piezas, todas de herramientas activas", () => {
    const isLive = liveSet(["tiktok-video", "instagram-photo", "instagram-reel", "facebook-video", "x-video"]);
    const sets = collageSets(isLive);
    expect(sets).toHaveLength(3);
    for (const set of sets) {
      expect(set).toHaveLength(3);
      for (const piece of set) expect(isLive(piece.tool), piece.file).toBe(true);
    }
  });

  test("con los videos de TikTok activos y sus fotos ocultas, TikTok solo aporta video", () => {
    const sets = collageSets(liveSet(["tiktok-video", "instagram-photo", "instagram-reel", "facebook-video", "x-video"]));
    const tiktok = sets.flat().filter((piece) => piece.network === "tiktok");
    expect(tiktok.length).toBeGreaterThan(0);
    expect(tiktok.every((piece) => piece.type === "video")).toBe(true);
  });

  test("una red sin herramientas activas no aparece", () => {
    const sets = collageSets(liveSet(["instagram-photo", "instagram-reel", "facebook-video", "x-video"]));
    expect(sets.flat().some((piece) => piece.network === "tiktok")).toBe(false);
  });

  test("cada posición de un conjunto es distinta", () => {
    for (const set of collageSets(liveSet(["x-video"]))) {
      expect(new Set(set.map((piece) => piece.place)).size).toBe(3);
    }
  });
});
