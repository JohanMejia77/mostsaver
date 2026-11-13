import { DEFAULT_LOCALE } from "@/lib/i18n/config";
import type { Locale } from "@/lib/tools/types";
import { absoluteUrl } from "./site";

/** Canonical URL for the current language, plus hreflang for both and x-default (English). */
export function alternatesFor(
  paths: Record<Locale, string>,
  current: Locale,
): { canonical: string; languages: { es: string; en: string; "x-default": string } } {
  return {
    canonical: absoluteUrl(paths[current]),
    languages: {
      es: absoluteUrl(paths.es),
      en: absoluteUrl(paths.en),
      "x-default": absoluteUrl(paths[DEFAULT_LOCALE]),
    },
  };
}
