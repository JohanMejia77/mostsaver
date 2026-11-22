import { describe, expect, test } from "bun:test";
import { RESOLVE_ERROR_CODES } from "@/lib/engines/types";
import { NETWORKS, TOOLS, liveTools } from "@/lib/tools/registry";
import { DEFAULT_LOCALE, isLocale } from "./config";
import en from "./dictionaries/en.json";
import es from "./dictionaries/es.json";
import { formatMessage } from "./format";
import { withNetworks } from "@/lib/site/networks-copy";
import { pickLocale } from "./pick-locale";

describe("formatMessage", () => {
  test("sustituye las variables y deja intactas las desconocidas", () => {
    expect(formatMessage("Más de {network}", { network: "TikTok" })).toBe(
      "Más de TikTok",
    );
    expect(formatMessage("Descargar seleccionados ({count})", { count: 3 })).toBe(
      "Descargar seleccionados (3)",
    );
    expect(formatMessage("Ir a {tool}", {})).toBe("Ir a {tool}");
  });
});

const DICTS = { es, en } as const;

function keyPaths(value: unknown, prefix = ""): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((v, i) => keyPaths(v, `${prefix}[${i}]`));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) =>
      keyPaths(v, prefix ? `${prefix}.${k}` : k),
    );
  }
  return [prefix];
}

describe("config", () => {
  test("inglés por defecto e isLocale", () => {
    expect(DEFAULT_LOCALE).toBe("en");
    expect(isLocale("es")).toBe(true);
    expect(isLocale("en")).toBe(true);
    expect(isLocale("fr")).toBe(false);
    expect(isLocale("")).toBe(false);
  });
});

describe("pickLocale", () => {
  test.each([
    ["es-MX,es;q=0.9,en;q=0.8", "es"],
    ["en-US,en;q=0.9", "en"],
    ["fr-FR,fr;q=0.9", "en"],
    ["fr;q=0.9,es;q=0.5", "es"],
    ["en;q=0.2,es;q=0.8", "es"],
    ["es;q=0,en;q=0.1", "en"],
    [null, "en"],
    ["*", "en"],
    ["", "en"],
  ])("pickLocale(%p) → %s", (header, locale) => {
    expect(pickLocale(header)).toBe(locale as "es" | "en");
  });
});

describe("dictionaries", () => {
  test("es y en tienen exactamente las mismas claves", () => {
    expect(keyPaths(es).sort()).toEqual(keyPaths(en).sort());
  });

  test("hay contenido para cada herramienta y cada red del registro", () => {
    for (const dict of Object.values(DICTS)) {
      expect(Object.keys(dict.tools).sort()).toEqual(
        TOOLS.map((t) => t.id).sort(),
      );
      expect(Object.keys(dict.networks).sort()).toEqual(
        NETWORKS.map((n) => n.id).sort(),
      );
    }
  });

  test("cada herramienta tiene contenido completo en ambos idiomas", () => {
    for (const [locale, dict] of Object.entries(DICTS)) {
      for (const [id, tool] of Object.entries(dict.tools)) {
        const where = `${locale}/${id}`;
        expect(tool.steps.length, where).toBe(3);
        expect(tool.faq.length, where).toBeGreaterThanOrEqual(4);
        expect(tool.supports.length, where).toBeGreaterThan(0);
        expect(tool.limits.length, where).toBeGreaterThan(0);
        expect(tool.metaTitle.length, `${where} metaTitle`).toBeLessThanOrEqual(60);
        expect(tool.metaDescription.length, `${where} metaDescription`).toBeGreaterThanOrEqual(120);
        expect(tool.metaDescription.length, `${where} metaDescription`).toBeLessThanOrEqual(160);
      }
    }
  });

  test("las páginas que no son herramientas también cumplen los límites de metadatos", () => {
    for (const [locale, dict] of Object.entries(DICTS)) {
      const metas = [
        ["site", dict.site],
        ...Object.entries(dict.networks),
        ["terms", dict.legal.terms],
        ["privacy", dict.legal.privacy],
      ] as const;
      // general copy names the live networks: check today's list and all four
      const lists = [undefined, ["TikTok", "Instagram", "Facebook", "X"]];
      for (const [name, meta] of metas) {
        for (const names of lists) {
          const where = `${locale}/${name} (${names ? "all" : "live"} networks)`;
          const title = withNetworks(meta.metaTitle, locale as "es" | "en", names);
          const description = withNetworks(meta.metaDescription, locale as "es" | "en", names);
          expect(title.length, `${where} metaTitle`).toBeLessThanOrEqual(60);
          expect(description.length, `${where} metaDescription`).toBeGreaterThanOrEqual(120);
          expect(description.length, `${where} metaDescription`).toBeLessThanOrEqual(160);
        }
      }
    }
  });

  test("ningún lead, título, descripción ni respuesta de FAQ se repite entre herramientas del mismo idioma", () => {
    for (const dict of Object.values(DICTS)) {
      const tools = Object.values(dict.tools);
      for (const field of ["lead", "metaTitle", "metaDescription", "h1"] as const) {
        const values = tools.map((t) => t[field]);
        expect(new Set(values).size, field).toBe(values.length);
      }
      const answers = tools.flatMap((t) => t.faq.map((f) => f.a));
      expect(new Set(answers).size).toBe(answers.length);
    }
  });

  test("el texto de una red solo nombra historias si su herramienta de historias está live", () => {
    const storyWord = { es: /\bhistorias?\b/i, en: /\bstor(y|ies)\b/i };
    const fields = ["hubTitle", "hubLead", "metaTitle", "metaDescription"] as const;
    const promised: string[] = [];
    for (const locale of ["es", "en"] as const) {
      for (const network of NETWORKS) {
        if (liveTools(network.id).some((t) => t.kind === "story")) continue;
        const copy = DICTS[locale].networks[network.id];
        for (const field of fields) {
          if (storyWord[locale].test(copy[field])) promised.push(`${locale}/${network.id}.${field}`);
        }
      }
    }
    expect(promised).toEqual([]);
  });

  test("hay un mensaje por cada código de error", () => {
    for (const dict of Object.values(DICTS)) {
      expect(Object.keys(dict.downloader.errors).sort()).toEqual(
        [...RESOLVE_ERROR_CODES].sort(),
      );
    }
  });
});
