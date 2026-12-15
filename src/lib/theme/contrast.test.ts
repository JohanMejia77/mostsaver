import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { NETWORKS } from "@/lib/tools/registry";
import type { NetworkTheme } from "@/lib/tools/types";
import {
  BRAND_THEME,
  DARK_ACCENT_LIFT,
  NIGHT_ERROR,
  NIGHT_INK,
  NIGHT_INK_SOFT,
  NIGHT_MUTED,
  NIGHT_SURFACES,
  PAGE_INK,
  PAGE_MUTED,
  PAGE_SURFACES,
} from "./brand";
import { contrastRatio, mixHex } from "./contrast";

function stopsOf(theme: NetworkTheme): string[] {
  const stops = [theme.from, theme.via, theme.to].filter(
    (s): s is string => typeof s === "string",
  );
  // the colours between the stops count too: sample each segment
  const samples: string[] = [];
  for (let i = 0; i < stops.length - 1; i++) {
    for (const t of [0, 0.25, 0.5, 0.75]) samples.push(mixHex(stops[i], stops[i + 1], t));
  }
  samples.push(stops[stops.length - 1]);
  return samples;
}

describe("contrastRatio", () => {
  test("valores de referencia", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 0);
    expect(contrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 1);
  });

  test("mixHex interpola en sRGB", () => {
    expect(mixHex("#000000", "#ffffff", 0.5).toLowerCase()).toBe("#808080");
    expect(mixHex("#ff0000", "#0000ff", 0).toLowerCase()).toBe("#ff0000");
  });
});

describe("temas", () => {
  test.each([...NETWORKS.map((n) => [n.id, n.theme] as const), ["brand", BRAND_THEME] as const])(
    "el texto del botón de %s cumple AA sobre todo el degradado",
    (_id, theme) => {
      for (const stop of stopsOf(theme)) {
        expect(contrastRatio(theme.ink, stop), `${theme.ink} sobre ${stop}`).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  test("el texto de la página cumple AA sobre todas las superficies", () => {
    for (const surface of PAGE_SURFACES) {
      expect(contrastRatio(PAGE_INK, surface)).toBeGreaterThanOrEqual(7);
      expect(contrastRatio(PAGE_MUTED, surface), `muted sobre ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("modo oscuro", () => {
  const THEMES = [...NETWORKS.map((n) => [n.id, n.theme] as const), ["brand", BRAND_THEME] as const];

  test("el texto cumple AA sobre todas las superficies de noche", () => {
    for (const surface of NIGHT_SURFACES) {
      expect(contrastRatio(NIGHT_INK, surface), `ink sobre ${surface}`).toBeGreaterThanOrEqual(7);
      for (const ink of [NIGHT_INK_SOFT, NIGHT_MUTED, NIGHT_ERROR]) {
        expect(contrastRatio(ink, surface), `${ink} sobre ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test.each(THEMES)("el acento de %s sobre el fondo de noche cumple AA en todo el degradado", (_id, theme) => {
    const lift = theme.lift ?? DARK_ACCENT_LIFT;
    for (const stop of stopsOf(theme)) {
      const lifted = mixHex(stop, "#ffffff", lift);
      for (const surface of NIGHT_SURFACES) {
        expect(contrastRatio(lifted, surface), `${lifted} sobre ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test("globals.css usa la misma paleta de noche", () => {
    const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8").toLowerCase();
    const night = css.slice(css.indexOf("@media (prefers-color-scheme: dark)"));
    expect(css).toContain(`--accent-lift: ${Math.round(DARK_ACCENT_LIFT * 100)}%;`);
    for (const color of [NIGHT_INK, NIGHT_INK_SOFT, NIGHT_MUTED, NIGHT_ERROR, ...NIGHT_SURFACES]) {
      expect(night, color).toContain(color.toLowerCase());
    }
  });
});
