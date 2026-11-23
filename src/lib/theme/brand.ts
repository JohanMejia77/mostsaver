import type { NetworkTheme } from "@/lib/tools/types";

/**
 * MostSaver's own accent, from DESIGN.md's Aurora ramp (coral → rosy violet →
 * indigo). DESIGN.md's light stops (#FF9F93, #A29BFE) give white text about
 * 2:1, so buttons use the same ramp one step deeper; the light stops stay for
 * decorative glows behind content.
 */
export const BRAND_THEME: NetworkTheme = {
  from: "#B4524A",
  via: "#8E4BB5",
  to: "#5341CD",
  ink: "#FFFFFF",
};

/** DESIGN.md on-surface, and the slate-violet used for secondary text. */
export const PAGE_INK = "#1B1831";
export const PAGE_MUTED = "#5B5675";

/** Every ground text sits on: the canvas, the glass tiers and the header. */
export const PAGE_SURFACES = ["#FCF8FF", "#F8F7FF", "#EBE8FC", "#F6F1FF", "#FFFFFF"];
