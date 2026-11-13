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
  toolPath,
} from "@/lib/tools/registry";
import type { Locale } from "@/lib/tools/types";

type Paths = Record<Locale, string>;

/** Every indexable page in both languages: landings, hubs, live tools, legal pages. */
export default function sitemap(): MetadataRoute.Sitemap {
  const pages: { paths: Paths; priority: number }[] = [
    { paths: { es: "/es", en: "/en" }, priority: 1 },
    ...NETWORKS.filter((n) => networkHasHub(n.id)).map((n) => ({
      paths: { es: networkPath("es", n.id), en: networkPath("en", n.id) },
      priority: 0.7,
    })),
    ...liveTools().map((tool) => ({
      paths: { es: toolPath("es", tool), en: toolPath("en", tool) },
      priority: 0.9,
    })),
    ...LEGAL_PAGES.map((page) => ({
      paths: { es: legalPath("es", page), en: legalPath("en", page) },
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
