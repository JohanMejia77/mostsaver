import { isLocale } from "@/lib/i18n/config";
import { findTool, liveTools, resolveSection } from "./registry";

const OG_IMAGE = "opengraph-image";

/**
 * Whether a path (split into segments, language first) is a page the site
 * serves. The proxy sends every other path to the 404 page before rendering,
 * so a hidden or mistyped tool answers 404 instead of a streamed "not found".
 */
export function isKnownPath(segments: string[]): boolean {
  const [lang, section, slug, extra, ...rest] = segments;
  if (!isLocale(lang) || rest.length > 0) return false;
  if (section === undefined) return true;
  if (slug === undefined) {
    if (section === OG_IMAGE) return true;
    const resolved = resolveSection(lang, section);
    if (!resolved) return false;
    return resolved.type === "legal" || liveTools(resolved.network.id).length > 0;
  }
  if (!findTool(lang, section, slug)) return false;
  return extra === undefined || extra === OG_IMAGE;
}
