import en from "@/lib/i18n/dictionaries/en.json";
import es from "@/lib/i18n/dictionaries/es.json";
import { absoluteUrl } from "@/lib/seo/site";
import { withNetworks } from "@/lib/site/networks-copy";
import { LEGAL_PAGES, legalPath, liveTools, toolPath } from "@/lib/tools/registry";

/** A plain-text map of the site for AI search engines (https://llmstxt.org). */
export function GET() {
  const lines = [
    "# MostSaver",
    "",
    `> ${withNetworks(en.site.metaDescription, "en")}`,
    "",
    "MostSaver is a free web tool. It downloads public content and, with its MostSaver button, the Instagram and Facebook stories the visitor's own account can see, private accounts and friends' stories included, and Instagram profile pictures at the largest size Instagram keeps. It needs no account of its own and keeps neither the links nor the files. Every page exists in 30 languages; the URL starts with the language code (/en, /es, /fr, /ja…).",
    "",
    "## Tools (English)",
    ...liveTools().map(
      (tool) =>
        `- [${en.tools[tool.id].h1}](${absoluteUrl(toolPath("en", tool))}): ${en.tools[tool.id].metaDescription}`,
    ),
    "",
    "## Herramientas (español)",
    ...liveTools().map(
      (tool) =>
        `- [${es.tools[tool.id].h1}](${absoluteUrl(toolPath("es", tool))}): ${es.tools[tool.id].metaDescription}`,
    ),
    "",
    "## Optional",
    ...LEGAL_PAGES.map((page) => {
      const content = page.id === "terms" ? en.legal.terms : en.legal.privacy;
      return `- [${content.title}](${absoluteUrl(legalPath("en", page))})`;
    }),
    "",
  ];
  return new Response(lines.join("\n"), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
