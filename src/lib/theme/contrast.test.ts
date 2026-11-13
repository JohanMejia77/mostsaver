import { describe, expect, test } from "bun:test";
import { NETWORKS } from "@/lib/tools/registry";
import type { NetworkTheme } from "@/lib/tools/types";
import { BRAND_THEME, PAGE_INK, PAGE_MUTED, PAGE_SURFACES } from "./brand";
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
