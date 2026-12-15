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

/**
 * The night scheme (globals.css, prefers-color-scheme: dark): its ink, the
 * soft and muted inks, and every ground they sit on (canvas, containers,
 * cards, the hero's and the result frame's gradients).
 */
export const NIGHT_INK = "#ECE8FF";
export const NIGHT_INK_SOFT = "#CBC6DC";
export const NIGHT_MUTED = "#A9A4C2";
export const NIGHT_ERROR = "#FFB4AB";
export const NIGHT_SURFACES = [
  "#12101F",
  "#181528",
  "#211E33",
  "#2A2740",
  "#1C1A2E",
  "#16132A",
  "#0F0D1C",
  "#1A1730",
];

/**
 * At night the accent drawn on the ground takes this share of white (mixed in
 * sRGB, like globals.css), unless its theme sets its own `lift`.
 */
export const DARK_ACCENT_LIFT = 0.45;
