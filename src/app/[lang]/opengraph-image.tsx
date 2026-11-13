import { isLocale } from "@/lib/i18n/config";
import en from "@/lib/i18n/dictionaries/en.json";
import es from "@/lib/i18n/dictionaries/es.json";
import { OG_SIZE, renderOgImage } from "@/lib/seo/og-image";
import { BRAND_THEME } from "@/lib/theme/brand";
import { LOCALES } from "@/lib/tools/registry";

export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "TodoSaver";

export function generateStaticParams() {
  return LOCALES.map((lang) => ({ lang }));
}

export default async function Image({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  const dict = isLocale(lang) && lang === "es" ? es : en;
  return renderOgImage({ title: dict.landing.h1, kicker: dict.landing.subline, theme: BRAND_THEME });
}
