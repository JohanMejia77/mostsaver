import "server-only";
import type { Locale } from "@/lib/tools/types";
import type { Dictionary } from "./types";

export type { Dictionary } from "./types";

// Typing both loaders as Dictionary makes the build fail if es.json drifts
// from en.json.
const loaders: Record<Locale, () => Promise<Dictionary>> = {
  en: () => import("./dictionaries/en.json").then((m) => m.default),
  es: () => import("./dictionaries/es.json").then((m) => m.default),
};

export function getDictionary(locale: Locale): Promise<Dictionary> {
  return loaders[locale]();
}
