import type { MetadataRoute } from "next";
import { DEFAULT_LOCALE, localeDir } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/types";
import { navNetworks } from "@/lib/site/nav";
import { withNetworks } from "@/lib/site/networks-copy";
import { THEME_COLORS } from "@/lib/theme/color-scheme";
import type { Locale } from "@/lib/tools/types";
import { SHARE_QUERY_KEYS } from "./share";

const PWA_ICONS: NonNullable<MetadataRoute.Manifest["icons"]> = [
  { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
  { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
  { src: "/icons/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
  { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
];

/**
 * Builds the Web App Manifest for MostSaver.
 *
 * Every locale keeps the same `id` and `scope` ("/") so switching language
 * never creates duplicate installations and every localized path stays inside
 * the installed app window, while `start_url`, `lang`, `dir`, `description`,
 * `shortcuts`, and `share_target.action` match the visitor's language.
 */
export function buildManifest(locale: Locale | null, dict: Dictionary): MetadataRoute.Manifest {
  const effectiveLocale = locale ?? DEFAULT_LOCALE;
  const startUrl = locale ? `/${locale}` : "/";
  const shortcuts = navNetworks(effectiveLocale, dict)
    .slice(0, 4)
    .map((network) => ({
      name: network.name,
      short_name: network.name,
      url: network.href,
    }));

  return {
    id: "/",
    name: dict.site.name,
    short_name: dict.site.name,
    description: withNetworks(dict.site.metaDescription, effectiveLocale),
    lang: effectiveLocale,
    dir: localeDir(effectiveLocale),
    start_url: startUrl,
    scope: "/",
    display: "standalone",
    display_override: ["standalone", "minimal-ui"],
    background_color: THEME_COLORS.light,
    theme_color: THEME_COLORS.light,
    categories: ["utilities", "photo", "social"],
    launch_handler: {
      client_mode: ["navigate-existing", "auto"],
    },
    icons: PWA_ICONS,
    shortcuts,
    share_target: {
      action: startUrl,
      method: "GET",
      params: {
        url: SHARE_QUERY_KEYS.url,
        text: SHARE_QUERY_KEYS.text,
        title: SHARE_QUERY_KEYS.title,
      },
    },
  };
}
