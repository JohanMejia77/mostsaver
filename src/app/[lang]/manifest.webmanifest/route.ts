import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n/config";
import { getDictionary } from "@/lib/i18n/get-dictionary";
import { buildManifest } from "@/lib/pwa/manifest";
import { LOCALES } from "@/lib/tools/registry";

export function generateStaticParams() {
  return LOCALES.map((lang) => ({ lang }));
}

/**
 * Localized Web App Manifest (`/{lang}/manifest.webmanifest`), prerendered for
 * every supported language so installed PWAs launch directly into the visitor's
 * locale with localized metadata, text direction, and network shortcuts.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ lang: string }> },
) {
  const { lang } = await context.params;
  if (!isLocale(lang)) notFound();
  const dict = await getDictionary(lang);
  return new Response(JSON.stringify(buildManifest(lang, dict)), {
    headers: {
      "Content-Type": "application/manifest+json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
