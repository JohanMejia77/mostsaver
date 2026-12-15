import {
  LOCALES,
  type LegalPage,
  type Locale,
  type LocalizedSlug,
  type Network,
  type NetworkId,
  type Tool,
  type ToolId,
} from "./types";

export type * from "./types";
export { LOCALES };

/** The slug for a language: its own, or the English one. */
export function slugFor(slug: LocalizedSlug, locale: Locale): string {
  return slug[locale] ?? slug.en;
}

/** One value per language, e.g. a page's path in every language. */
export function perLocale<T>(fn: (locale: Locale) => T): Record<Locale, T> {
  return Object.fromEntries(LOCALES.map((locale) => [locale, fn(locale)])) as Record<Locale, T>;
}

/** Display order: TikTok, Instagram, Facebook, X. */
export const NETWORKS: Network[] = [
  {
    id: "tiktok",
    name: "TikTok",
    hosts: [
      "tiktok.com",
      "www.tiktok.com",
      "m.tiktok.com",
      "vm.tiktok.com",
      "vt.tiktok.com",
    ],
    theme: { from: "#25F4EE", to: "#FE2C55", ink: "#000000" },
  },
  {
    id: "instagram",
    name: "Instagram",
    hosts: ["instagram.com", "www.instagram.com"],
    // Instagram's own deeper stops: its orange (#F58529) gives white text 2.5:1,
    // so it only appears in the decorative glow behind the page.
    theme: { from: "#C13584", via: "#833AB4", to: "#405DE6", ink: "#FFFFFF" },
  },
  {
    id: "facebook",
    name: "Facebook",
    hosts: [
      "facebook.com",
      "www.facebook.com",
      "m.facebook.com",
      "web.facebook.com",
      "fb.watch",
    ],
    theme: { from: "#0866FF", to: "#0A4FD6", ink: "#FFFFFF" },
  },
  {
    id: "x",
    name: "X",
    hosts: [
      "x.com",
      "www.x.com",
      "mobile.x.com",
      "twitter.com",
      "www.twitter.com",
      "mobile.twitter.com",
    ],
    // black and charcoal need far more white than the others to read at night
    theme: { from: "#000000", to: "#2F3336", ink: "#FFFFFF", lift: 0.75 },
  },
];

/**
 * Every tool, live or not. A tool turns `live` only after it works with real
 * public links (spec §3). Instagram's and Facebook's story tools and
 * Instagram's profile pictures work only in the visitor's own browser (see
 * their entries).
 *
 * TikTok (2026-11-13): Cobalt 11.7.1 answers error.api.fetch.fail for every
 * TikTok link, so every TikTok tool runs on the yt-dlp service, with its own
 * plugin for what yt-dlp leaves out: a photo post's photos, and whether a post
 * is a story (infra/README.md).
 */
export const TOOLS: Tool[] = [
  {
    // yt-dlp: Cobalt fails on TikTok (services/ytdlp, same API as Cobalt).
    id: "tiktok-video",
    network: "tiktok",
    kind: "video",
    engine: "ytdlp",
    status: "live",
    slug: { es: "descargar-videos", en: "video-downloader" },
  },
  {
    // The yt-dlp service reads the post's photos and sends its sound as MP3.
    id: "tiktok-photo",
    network: "tiktok",
    kind: "photo",
    engine: "ytdlp",
    status: "live",
    slug: { es: "descargar-fotos", en: "photo-downloader" },
  },
  {
    // A story is a TikTok post that expires: yt-dlp reads it like any post,
    // with no account (2026-11-22). Video stories come as a video, photo
    // stories as their photos (and their sound, when they have one).
    id: "tiktok-story",
    network: "tiktok",
    kind: "story",
    engine: "ytdlp",
    status: "live",
    slug: { es: "descargar-historias", en: "story-downloader" },
  },
  {
    // yt-dlp: Cobalt only reads Facebook's progressive `browser_native_hd_url`,
    // which Facebook caps at 720p (or 576p on vertical videos), while 1080p+
    // lives in the DASH manifest as separate video + audio tracks that
    // services/ytdlp remuxes with FFmpeg (checked 2026-12-13).
    id: "facebook-video",
    network: "facebook",
    kind: "video",
    engine: "ytdlp",
    status: "live",
    slug: { es: "descargar-videos", en: "video-downloader" },
  },
  {
    // Facebook serves stories only to a logged-in session (checked
    // 2026-11-18 and 2026-11-22). Since 2026-11-29 the visitor's own browser
    // reads them with the MostSaver button, as Instagram's, so the server only
    // answers `login_required` (src/lib/story-button/;
    // docs/superpowers/specs/2026-11-29-facebook-historias-design.md).
    id: "facebook-story",
    network: "facebook",
    kind: "story",
    engine: "browser",
    status: "live",
    slug: { es: "descargar-historias", en: "story-downloader" },
  },
  {
    id: "instagram-photo",
    network: "instagram",
    kind: "photo",
    engine: "cobalt",
    status: "live",
    slug: { es: "descargar-fotos", en: "photo-downloader" },
  },
  {
    // yt-dlp: Cobalt downgrades 1080p Instagram Reels to 720p progressive and
    // omits cover thumbnails; services/ytdlp extracts full 1080p DASH streams
    // (transcoding VP9/AV1 to compact H.264 + copied AAC) with Cobalt fallback
    // in resolve-request.ts for photo posts or transient extractor errors.
    id: "instagram-reel",
    network: "instagram",
    kind: "video",
    engine: "ytdlp",
    status: "live",
    slug: { es: "descargar-reels", en: "reels-downloader" },
  },
  {
    // Instagram serves stories only to a signed-in session (checked
    // 2026-11-22). Since 2026-11-24 the visitor's own browser reads them with
    // the MostSaver button, a bookmark pressed on the story at instagram.com,
    // so the server only answers `login_required` (src/lib/story-button/;
    // docs/superpowers/specs/2026-11-24-instagram-historias-design.md).
    id: "instagram-story",
    network: "instagram",
    kind: "story",
    engine: "browser",
    status: "live",
    slug: { es: "descargar-historias", en: "story-downloader" },
  },
  {
    // Instagram shows profiles only to a signed-in session (checked
    // 2026-12-02: instagram.com/<user>/ sends curl and a logged-out browser to
    // the login page, and web_profile_info answers 404). Since 2026-12-02 the
    // MostSaver button reads the picture at full size on the profile, with the
    // visitor's own session, so the server only answers `login_required`
    // (src/lib/story-button/instagram-profile.ts;
    // docs/superpowers/specs/2026-12-02-instagram-foto-de-perfil-design.md).
    id: "instagram-profile",
    network: "instagram",
    kind: "profile",
    engine: "browser",
    status: "live",
    slug: { es: "descargar-foto-de-perfil", en: "profile-picture-downloader" },
  },
  {
    id: "x-video",
    network: "x",
    kind: "video",
    engine: "cobalt",
    status: "live",
    slug: { es: "descargar-videos", en: "video-downloader" },
  },
];

export const LEGAL_PAGES: LegalPage[] = [
  { id: "terms", slug: { es: "terminos", en: "terms" } },
  { id: "privacy", slug: { es: "privacidad", en: "privacy" } },
];

export function getNetwork(id: NetworkId): Network {
  const network = NETWORKS.find((n) => n.id === id);
  if (!network) throw new Error(`Unknown network: ${id}`);
  return network;
}

export function getTool(id: ToolId): Tool {
  const tool = TOOLS.find((t) => t.id === id);
  if (!tool) throw new Error(`Unknown tool: ${id}`);
  return tool;
}

export function liveTools(network?: NetworkId): Tool[] {
  return TOOLS.filter(
    (t) => t.status === "live" && (network === undefined || t.network === network),
  );
}

/** A network gets its own hub page only when it has two or more live tools. */
export function networkHasHub(network: NetworkId): boolean {
  return liveTools(network).length >= 2;
}

export function toolPath(locale: Locale, tool: Tool): string {
  return `/${locale}/${tool.network}/${slugFor(tool.slug, locale)}`;
}

export function networkPath(locale: Locale, network: NetworkId): string {
  return `/${locale}/${network}`;
}

export function legalPath(locale: Locale, page: LegalPage): string {
  return `/${locale}/${slugFor(page.slug, locale)}`;
}

/** Live tool for a localized URL, or undefined (hidden tools have no page). */
export function findTool(
  locale: Locale,
  section: string,
  slug: string,
): Tool | undefined {
  return liveTools().find(
    (t) => t.network === section && slugFor(t.slug, locale) === slug,
  );
}

export function resolveSection(
  locale: Locale,
  section: string,
):
  | { type: "network"; network: Network }
  | { type: "legal"; page: LegalPage }
  | undefined {
  const network = NETWORKS.find((n) => n.id === section);
  if (network) return { type: "network", network };
  const page = LEGAL_PAGES.find((p) => slugFor(p.slug, locale) === section);
  if (page) return { type: "legal", page };
  return undefined;
}
