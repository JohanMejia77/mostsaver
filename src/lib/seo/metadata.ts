import type { Metadata } from "next";
import type { Dictionary } from "@/lib/i18n/types";
import { LOCALE_INFO } from "@/lib/i18n/locales";
import { LOCALES, perLocale, toolPath } from "@/lib/tools/registry";
import type { Locale, Tool } from "@/lib/tools/types";
import { alternatesFor } from "./alternates";

/** Title, description, canonical, hreflang, Open Graph and the large card for one page. */
export function pageMetadata(input: {
  locale: Locale;
  title: string;
  description: string;
  paths: Record<Locale, string>;
  siteName: string;
}): Metadata {
  const alternates = alternatesFor(input.paths, input.locale);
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
      locale: LOCALE_INFO[input.locale].og,
      alternateLocale: LOCALES.filter((l) => l !== input.locale).map((l) => LOCALE_INFO[l].og),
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
    paths: perLocale((l) => toolPath(l, tool)),
    siteName: dict.site.name,
  });
}
