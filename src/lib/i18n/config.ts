import { LOCALES, type Locale } from "@/lib/tools/types";
import { LOCALE_INFO } from "./locales";

export const DEFAULT_LOCALE: Locale = "en";

export function isLocale(value: string | undefined): value is Locale {
  return value !== undefined && (LOCALES as readonly string[]).includes(value);
}

export function localeDir(locale: Locale): "ltr" | "rtl" {
  return LOCALE_INFO[locale].dir;
}
