import { isLocale } from "@/lib/i18n/config";
import en from "@/lib/i18n/dictionaries/en.json";
import es from "@/lib/i18n/dictionaries/es.json";
import { OG_SIZE, renderOgImage } from "@/lib/seo/og-image";
import { withNetworks } from "@/lib/site/networks-copy";
import { BRAND_THEME } from "@/lib/theme/brand";
import { findTool, getNetwork, liveTools } from "@/lib/tools/registry";

export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "TodoSaver";

export function generateStaticParams({ params }: { params: { lang: string } }) {
  const lang = isLocale(params.lang) ? params.lang : "en";
  return liveTools().map((tool) => ({ section: tool.network, tool: tool.slug[lang] }));
}

export default async function Image({
  params,
}: {
  params: Promise<{ lang: string; section: string; tool: string }>;
}) {
  const { lang, section, tool: slug } = await params;
  const locale = isLocale(lang) ? lang : "en";
  const dict = locale === "es" ? es : en;
  const tool = findTool(locale, section, slug);
  if (!tool) return renderOgImage({ title: dict.landing.h1, kicker: withNetworks(dict.landing.subline, locale), theme: BRAND_THEME });
  const network = getNetwork(tool.network);
  return renderOgImage({ title: dict.tools[tool.id].h1, kicker: network.name, theme: network.theme });
}
