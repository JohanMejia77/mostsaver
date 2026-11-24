import { isLocale } from "@/lib/i18n/config";
import { ogLocale } from "@/lib/i18n/locales";
import { getDictionary } from "@/lib/i18n/get-dictionary";
import { OG_SIZE, renderOgImage } from "@/lib/seo/og-image";
import { withNetworks } from "@/lib/site/networks-copy";
import { BRAND_THEME } from "@/lib/theme/brand";
import { findTool, getNetwork, liveTools, slugFor } from "@/lib/tools/registry";

export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "MostSaver";

export function generateStaticParams({ params }: { params: { lang: string } }) {
  const lang = isLocale(params.lang) ? params.lang : "en";
  return liveTools().map((tool) => ({ section: tool.network, tool: slugFor(tool.slug, lang) }));
}

export default async function Image({
  params,
}: {
  params: Promise<{ lang: string; section: string; tool: string }>;
}) {
  const { lang, section, tool: slug } = await params;
  const locale = isLocale(lang) ? ogLocale(lang) : "en";
  const dict = await getDictionary(locale);
  const tool = findTool(isLocale(lang) ? lang : "en", section, slug);
  if (!tool) return renderOgImage({ title: dict.landing.h1, kicker: withNetworks(dict.landing.subline, locale), theme: BRAND_THEME });
  const network = getNetwork(tool.network);
  return renderOgImage({ title: dict.tools[tool.id].h1, kicker: network.name, theme: network.theme });
}
