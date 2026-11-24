import { isLocale } from "@/lib/i18n/config";
import { ogLocale } from "@/lib/i18n/locales";
import { getDictionary } from "@/lib/i18n/get-dictionary";
import { OG_SIZE, renderOgImage } from "@/lib/seo/og-image";
import { withNetworks } from "@/lib/site/networks-copy";
import { BRAND_THEME } from "@/lib/theme/brand";
import { LOCALES } from "@/lib/tools/registry";

export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "MostSaver";

export function generateStaticParams() {
  return LOCALES.map((lang) => ({ lang }));
}

export default async function Image({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  const locale = isLocale(lang) ? ogLocale(lang) : "en";
  const dict = await getDictionary(locale);
  return renderOgImage({ title: dict.landing.h1, kicker: withNetworks(dict.landing.subline, locale), theme: BRAND_THEME });
}
