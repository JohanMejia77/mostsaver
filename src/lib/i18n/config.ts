import { LOCALES } from "@/lib/tools/registry";
import type { Locale } from "@/lib/tools/types";

export const DEFAULT_LOCALE: Locale = "en";

export function isLocale(value: string | undefined): value is Locale {
  return value !== undefined && (LOCALES as readonly string[]).includes(value);
}
