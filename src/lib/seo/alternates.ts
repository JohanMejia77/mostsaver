import { DEFAULT_LOCALE } from "@/lib/i18n/config";
import { LOCALES, type Locale } from "@/lib/tools/types";
import { absoluteUrl } from "./site";

/** Canonical URL for the current language, plus hreflang for every language and x-default (English). */
export function alternatesFor(
  paths: Record<Locale, string>,
  current: Locale,
): { canonical: string; languages: Record<Locale | "x-default", string> } {
  const languages = Object.fromEntries(
    LOCALES.map((locale) => [locale, absoluteUrl(paths[locale])]),
  ) as Record<Locale | "x-default", string>;
  languages["x-default"] = absoluteUrl(paths[DEFAULT_LOCALE]);
  return { canonical: absoluteUrl(paths[current]), languages };
}
