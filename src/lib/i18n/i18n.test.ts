import { describe, expect, test } from "bun:test";
import { RESOLVE_ERROR_CODES } from "@/lib/engines/types";
import { LOCALES, NETWORKS, TOOLS, liveTools } from "@/lib/tools/registry";
import type { Locale } from "@/lib/tools/types";
import { DEFAULT_LOCALE, isLocale, localeDir } from "./config";
import en from "./dictionaries/en.json";
import { formatMessage } from "./format";
import { LOCALE_INFO } from "./locales";
import { withNetworks } from "@/lib/site/networks-copy";
import { matchLocale, pickLocale } from "./pick-locale";
import type { Dictionary } from "./types";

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

const DICTS = Object.fromEntries(
  await Promise.all(
    LOCALES.map(async (locale) => [locale, (await import(`./dictionaries/${locale}.json`)).default as Dictionary] as const),
  ),
) as Record<Locale, Dictionary>;

/**
 * How wide a text runs in a search result, in Latin letters: CJK and Hangul
 * take two, combining marks (Thai and Devanagari vowels) none. Title and
 * description limits are measured this way so they hold in every script.
 */
function displayWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    if (/\p{M}/u.test(ch)) continue;
    width += /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/u.test(ch) ? 2 : 1;
  }
  return width;
}

/** The word for a story in each language, to catch copy that promises them. */
const STORY_WORD: Record<Locale, RegExp> = {
  en: /\bstor(y|ies)\b/i,
  es: /\bhistorias?\b/i,
  vi: /stor(y|ies)|tin nổi bật/iu,
  ar: /قص[ةص]|ستوري/u,
  cs: /příběh|stor(y|ies)/iu,
  de: /stor(y|ys|ies)/i,
  fr: /stor(y|ies)/i,
  hi: /स्टोरी|stor(y|ies)/iu,
  id: /stor(y|ies)/i,
  it: /stori[ae]|stories/i,
  ja: /ストーリー/u,
  ko: /스토리/u,
  pl: /relacj|stor(y|ies)/iu,
  pt: /stor(y|ies)|histórias?/iu,
  ro: /pove[sș]t|stor(y|ies)/iu,
  ru: /истори|сторис/iu,
  th: /สตอรี่/u,
  tr: /hikaye/iu,
  uk: /історі|сторіс/iu,
  "zh-CN": /快拍|限时动态|故事/u,
  "zh-TW": /限時動態|快拍|故事/u,
  ms: /cerita|stor(y|ies)/iu,
  hu: /történet|stor(y|ies)/iu,
  nl: /verha|stor(y|ies)/iu,
  el: /ιστορ|stor(y|ies)/iu,
  he: /סטורי|סיפור/u,
  fa: /استوری/u,
  nb: /histori|stor(y|ies)/iu,
  sv: /berättels|stor(y|ies)/iu,
  fi: /tarin|stor(y|ies)/iu,
};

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
  test("30 idiomas, cada uno con nombre propio; árabe, hebreo y persa de derecha a izquierda", () => {
    expect(LOCALES).toHaveLength(30);
    expect(Object.keys(LOCALE_INFO).sort()).toEqual([...LOCALES].sort());
    expect(LOCALES.filter((l) => localeDir(l) === "rtl")).toEqual(["ar", "he", "fa"]);
  });

  test("inglés por defecto e isLocale", () => {
    expect(DEFAULT_LOCALE).toBe("en");
    expect(isLocale("es")).toBe(true);
    expect(isLocale("en")).toBe(true);
    expect(isLocale("fr")).toBe(true);
    expect(isLocale("zh-CN")).toBe(true);
    expect(isLocale("zh")).toBe(false);
    expect(isLocale("xx")).toBe(false);
    expect(isLocale("")).toBe(false);
  });
});

describe("pickLocale", () => {
  test.each([
    ["es-MX,es;q=0.9,en;q=0.8", "es"],
    ["en-US,en;q=0.9", "en"],
    ["fr-FR,fr;q=0.9", "fr"],
    ["fr;q=0.9,es;q=0.5", "fr"],
    ["xx-XX,es;q=0.5", "es"],
    ["zh-TW,zh;q=0.9", "zh-TW"],
    ["zh-Hant-HK", "zh-TW"],
    ["zh-HK", "zh-TW"],
    ["zh,en;q=0.5", "zh-CN"],
    ["zh-Hans-CN", "zh-CN"],
    ["no-NO", "nb"],
    ["nn", "nb"],
    ["pt-BR", "pt"],
    ["pt-PT", "pt"],
    ["en;q=0.2,es;q=0.8", "es"],
    ["es;q=0,en;q=0.1", "en"],
    [null, "en"],
    ["*", "en"],
    ["", "en"],
  ])("pickLocale(%p) → %s", (header, locale) => {
    expect(pickLocale(header)).toBe(locale as Locale);
  });

  test("matchLocale reconoce cada idioma por su código", () => {
    for (const locale of LOCALES) expect(matchLocale(locale)).toBe(locale);
  });
});

describe("dictionaries", () => {
  test("cada idioma tiene exactamente las claves del inglés", () => {
    const expected = keyPaths(en).sort();
    for (const locale of LOCALES) {
      expect(keyPaths(DICTS[locale]).sort(), locale).toEqual(expected);
    }
  });

  test("ningún texto queda vacío y las variables {…} se conservan", () => {
    const strings = (value: unknown, prefix = ""): [string, string][] =>
      typeof value === "string"
        ? [[prefix, value]]
        : Array.isArray(value)
          ? value.flatMap((v, i) => strings(v, `${prefix}[${i}]`))
          : Object.entries(value as object).flatMap(([k, v]) => strings(v, prefix ? `${prefix}.${k}` : k));
    const english = new Map(strings(en));
    const vars = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const locale of LOCALES) {
      for (const [path, text] of strings(DICTS[locale])) {
        expect(text.trim().length, `${locale}/${path}`).toBeGreaterThan(0);
        expect(vars(text), `${locale}/${path}`).toEqual(vars(english.get(path) ?? ""));
      }
    }
  });

  test("el resaltado del titular está dentro del titular", () => {
    for (const locale of LOCALES) {
      const { h1, h1Highlight } = DICTS[locale].landing;
      expect(h1.includes(h1Highlight), locale).toBe(true);
    }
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

  test("cada herramienta tiene contenido completo en cada idioma", () => {
    for (const [locale, dict] of Object.entries(DICTS)) {
      for (const [id, tool] of Object.entries(dict.tools)) {
        const where = `${locale}/${id}`;
        expect(tool.steps.length, where).toBe(3);
        expect(tool.faq.length, where).toBeGreaterThanOrEqual(4);
        expect(tool.supports.length, where).toBeGreaterThan(0);
        expect(tool.limits.length, where).toBeGreaterThan(0);
        expect(displayWidth(tool.metaTitle), `${where} metaTitle`).toBeLessThanOrEqual(60);
        expect(displayWidth(tool.metaDescription), `${where} metaDescription`).toBeGreaterThanOrEqual(120);
        expect(displayWidth(tool.metaDescription), `${where} metaDescription`).toBeLessThanOrEqual(160);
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
          const title = withNetworks(meta.metaTitle, locale as Locale, names);
          const description = withNetworks(meta.metaDescription, locale as Locale, names);
          expect(displayWidth(title), `${where} metaTitle`).toBeLessThanOrEqual(60);
          expect(displayWidth(description), `${where} metaDescription`).toBeGreaterThanOrEqual(120);
          expect(displayWidth(description), `${where} metaDescription`).toBeLessThanOrEqual(160);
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
    const fields = ["hubTitle", "hubLead", "metaTitle", "metaDescription"] as const;
    const promised: string[] = [];
    for (const locale of LOCALES) {
      for (const network of NETWORKS) {
        if (liveTools(network.id).some((t) => t.kind === "story")) continue;
        const copy = DICTS[locale].networks[network.id];
        for (const field of fields) {
          if (STORY_WORD[locale].test(copy[field])) promised.push(`${locale}/${network.id}.${field}`);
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
