import type { Metadata } from "next";
import type { Dictionary } from "@/lib/i18n/types";
import { toolPath } from "@/lib/tools/registry";
import type { Locale, Tool } from "@/lib/tools/types";
import { alternatesFor } from "./alternates";

const OG_LOCALE: Record<Locale, string> = { es: "es_ES", en: "en_US" };

/** Title, description, canonical, hreflang, Open Graph and the large card for one page. */
export function pageMetadata(input: {
  locale: Locale;
  title: string;
  description: string;
  paths: Record<Locale, string>;
  siteName: string;
}): Metadata {
  const alternates = alternatesFor(input.paths, input.locale);
  const other: Locale = input.locale === "es" ? "en" : "es";
  return {
    title: { absolute: input.title },
    description: input.description,
    alternates,
    openGraph: {
      type: "website",
      url: alternates.canonical,
      title: input.title,
      description: input.description,
      siteName: input.siteName,
      locale: OG_LOCALE[input.locale],
      alternateLocale: [OG_LOCALE[other]],
    },
    twitter: {
      card: "summary_large_image",
      title: input.title,
      description: input.description,
    },
  };
}

export function toolMetadata(locale: Locale, tool: Tool, dict: Dictionary): Metadata {
  const content = dict.tools[tool.id];
  return pageMetadata({
    locale,
    title: content.metaTitle,
    description: content.metaDescription,
    paths: { es: toolPath("es", tool), en: toolPath("en", tool) },
    siteName: dict.site.name,
  });
}
