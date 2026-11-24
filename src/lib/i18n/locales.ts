import type { Locale } from "@/lib/tools/types";

export interface LocaleInfo {
  /** The language's own name, as the language menu shows it. */
  name: string;
  dir: "ltr" | "rtl";
  /** Open Graph locale (language_TERRITORY). */
  og: string;
}

export const LOCALE_INFO: Record<Locale, LocaleInfo> = {
  en: { name: "English", dir: "ltr", og: "en_US" },
  vi: { name: "Tiếng Việt", dir: "ltr", og: "vi_VN" },
  ar: { name: "العربية", dir: "rtl", og: "ar_AR" },
  cs: { name: "Čeština", dir: "ltr", og: "cs_CZ" },
  de: { name: "Deutsch", dir: "ltr", og: "de_DE" },
  es: { name: "Español", dir: "ltr", og: "es_ES" },
  fr: { name: "Français", dir: "ltr", og: "fr_FR" },
  hi: { name: "हिन्दी", dir: "ltr", og: "hi_IN" },
  id: { name: "Bahasa Indonesia", dir: "ltr", og: "id_ID" },
  it: { name: "Italiano", dir: "ltr", og: "it_IT" },
  ja: { name: "日本語", dir: "ltr", og: "ja_JP" },
  ko: { name: "한국어", dir: "ltr", og: "ko_KR" },
  pl: { name: "Polski", dir: "ltr", og: "pl_PL" },
  pt: { name: "Português", dir: "ltr", og: "pt_BR" },
  ro: { name: "Română", dir: "ltr", og: "ro_RO" },
  ru: { name: "Русский", dir: "ltr", og: "ru_RU" },
  th: { name: "ภาษาไทย", dir: "ltr", og: "th_TH" },
  tr: { name: "Türkçe", dir: "ltr", og: "tr_TR" },
  uk: { name: "Українська", dir: "ltr", og: "uk_UA" },
  "zh-CN": { name: "简体中文", dir: "ltr", og: "zh_CN" },
  "zh-TW": { name: "繁體中文", dir: "ltr", og: "zh_TW" },
  ms: { name: "Bahasa Malaysia", dir: "ltr", og: "ms_MY" },
  hu: { name: "Magyar", dir: "ltr", og: "hu_HU" },
  nl: { name: "Nederlands", dir: "ltr", og: "nl_NL" },
  el: { name: "Ελληνικά", dir: "ltr", og: "el_GR" },
  he: { name: "עברית", dir: "rtl", og: "he_IL" },
  fa: { name: "فارسی", dir: "rtl", og: "fa_IR" },
  nb: { name: "Norsk bokmål", dir: "ltr", og: "nb_NO" },
  sv: { name: "Svenska", dir: "ltr", og: "sv_SE" },
  fi: { name: "Suomi", dir: "ltr", og: "fi_FI" },
};

/**
 * Languages whose share card uses the English text: the card renderer lays
 * text out left to right only and doesn't reorder Devanagari vowel signs.
 */
export function ogLocale(locale: Locale): Locale {
  return LOCALE_INFO[locale].dir === "rtl" || locale === "hi" ? "en" : locale;
}
