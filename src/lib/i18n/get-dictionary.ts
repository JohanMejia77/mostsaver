import "server-only";
import type { Locale } from "@/lib/tools/types";
import type { Dictionary } from "./types";

export type { Dictionary } from "./types";

// Typing every loader as Dictionary makes the build fail if a translation
// drifts from en.json.
const loaders: Record<Locale, () => Promise<Dictionary>> = {
  en: () => import("./dictionaries/en.json").then((m) => m.default),
  vi: () => import("./dictionaries/vi.json").then((m) => m.default),
  ar: () => import("./dictionaries/ar.json").then((m) => m.default),
  cs: () => import("./dictionaries/cs.json").then((m) => m.default),
  de: () => import("./dictionaries/de.json").then((m) => m.default),
  es: () => import("./dictionaries/es.json").then((m) => m.default),
  fr: () => import("./dictionaries/fr.json").then((m) => m.default),
  hi: () => import("./dictionaries/hi.json").then((m) => m.default),
  id: () => import("./dictionaries/id.json").then((m) => m.default),
  it: () => import("./dictionaries/it.json").then((m) => m.default),
  ja: () => import("./dictionaries/ja.json").then((m) => m.default),
  ko: () => import("./dictionaries/ko.json").then((m) => m.default),
  pl: () => import("./dictionaries/pl.json").then((m) => m.default),
  pt: () => import("./dictionaries/pt.json").then((m) => m.default),
  ro: () => import("./dictionaries/ro.json").then((m) => m.default),
  ru: () => import("./dictionaries/ru.json").then((m) => m.default),
  th: () => import("./dictionaries/th.json").then((m) => m.default),
  tr: () => import("./dictionaries/tr.json").then((m) => m.default),
  uk: () => import("./dictionaries/uk.json").then((m) => m.default),
  "zh-CN": () => import("./dictionaries/zh-CN.json").then((m) => m.default),
  "zh-TW": () => import("./dictionaries/zh-TW.json").then((m) => m.default),
  ms: () => import("./dictionaries/ms.json").then((m) => m.default),
  hu: () => import("./dictionaries/hu.json").then((m) => m.default),
  nl: () => import("./dictionaries/nl.json").then((m) => m.default),
  el: () => import("./dictionaries/el.json").then((m) => m.default),
  he: () => import("./dictionaries/he.json").then((m) => m.default),
  fa: () => import("./dictionaries/fa.json").then((m) => m.default),
  nb: () => import("./dictionaries/nb.json").then((m) => m.default),
  sv: () => import("./dictionaries/sv.json").then((m) => m.default),
  fi: () => import("./dictionaries/fi.json").then((m) => m.default),
};

export function getDictionary(locale: Locale): Promise<Dictionary> {
  return loaders[locale]();
}
