import type { MetadataRoute } from "next";
import { alternatesFor } from "@/lib/seo/alternates";
import {
  LEGAL_PAGES,
  LOCALES,
  NETWORKS,
  legalPath,
  liveTools,
  networkHasHub,
  networkPath,
  perLocale,
  toolPath,
} from "@/lib/tools/registry";
import type { Locale } from "@/lib/tools/types";

type Paths = Record<Locale, string>;

/** Every indexable page in every language: landings, hubs, live tools, legal pages. */
export default function sitemap(): MetadataRoute.Sitemap {
  const pages: { paths: Paths; priority: number }[] = [
    { paths: perLocale((l) => `/${l}`), priority: 1 },
    ...NETWORKS.filter((n) => networkHasHub(n.id)).map((n) => ({
      paths: perLocale((l) => networkPath(l, n.id)),
      priority: 0.7,
    })),
    ...liveTools().map((tool) => ({
      paths: perLocale((l) => toolPath(l, tool)),
      priority: 0.9,
    })),
    ...LEGAL_PAGES.map((page) => ({
      paths: perLocale((l) => legalPath(l, page)),
      priority: 0.2,
    })),
  ];

  return pages.flatMap(({ paths, priority }) =>
    LOCALES.map((locale) => {
      const { canonical, languages } = alternatesFor(paths, locale);
      return { url: canonical, alternates: { languages }, priority };
    }),
  );
}
