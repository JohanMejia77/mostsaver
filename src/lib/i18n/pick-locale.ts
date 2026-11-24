import { LOCALES, type Locale } from "@/lib/tools/types";
import { DEFAULT_LOCALE } from "./config";

/** Chinese in Taiwan, Hong Kong, Macau or traditional script reads 繁體中文. */
const TRADITIONAL = /^zh-(?:.*-)?(?:tw|hk|mo|hant)(?:-|$)/;

/** The site language for one language tag (`pt-BR` → `pt`), or undefined. */
export function matchLocale(tag: string): Locale | undefined {
  const lower = tag.trim().toLowerCase();
  const language = lower.split("-")[0] ?? "";
  if (language === "zh") return TRADITIONAL.test(lower) ? "zh-TW" : "zh-CN";
  if (language === "no" || language === "nn") return "nb";
  if (language === "iw") return "he";
  if (language === "in") return "id";
  return LOCALES.find((locale) => locale === language);
}

/**
 * Chooses the site language from an Accept-Language header: the supported
 * language with the highest weight wins, English when none matches.
 */
export function pickLocale(acceptLanguage: string | null): Locale {
  if (!acceptLanguage) return DEFAULT_LOCALE;

  const ranges = acceptLanguage
    .split(",")
    .map((part, index) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params
        .map((p) => p.trim())
        .find((p) => p.startsWith("q="));
      const weight = q ? Number.parseFloat(q.slice(2)) : 1;
      return {
        locale: matchLocale(tag),
        weight: Number.isFinite(weight) ? weight : 0,
        index,
      };
    })
    .filter((r) => r.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index);

  return ranges.find((r) => r.locale)?.locale ?? DEFAULT_LOCALE;
}
