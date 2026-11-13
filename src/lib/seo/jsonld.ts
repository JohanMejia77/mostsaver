import type { Locale } from "@/lib/tools/types";

type JsonLd = Record<string, unknown>;

export function webApplicationLd(input: {
  name: string;
  description: string;
  url: string;
  locale: Locale;
}): JsonLd {
  return {
    "@type": "WebApplication",
    name: input.name,
    description: input.description,
    url: input.url,
    inLanguage: input.locale,
    applicationCategory: "MultimediaApplication",
    operatingSystem: "Any",
    browserRequirements: "Requires JavaScript",
    isAccessibleForFree: true,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  };
}

export function websiteLd(input: { name: string; description: string; url: string; locale: Locale }): JsonLd {
  return {
    "@type": "WebSite",
    name: input.name,
    description: input.description,
    url: input.url,
    inLanguage: input.locale,
  };
}

export function faqLd(faq: { q: string; a: string }[]): JsonLd {
  return {
    "@type": "FAQPage",
    mainEntity: faq.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  };
}

export function breadcrumbLd(items: { name: string; url: string }[]): JsonLd {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

/** One script's worth of JSON-LD; `<` escaped so the data can never close the tag. */
export function serializeJsonLd(data: JsonLd | JsonLd[]): string {
  const body = Array.isArray(data)
    ? { "@context": "https://schema.org", "@graph": data }
    : { "@context": "https://schema.org", ...data };
  return JSON.stringify(body).replace(/</g, "\\u003c");
}
