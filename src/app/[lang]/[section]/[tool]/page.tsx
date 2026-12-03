import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CheckGlyph } from "@/components/downloader/glyphs";
import { Downloader, type StoryButton } from "@/components/downloader/downloader";
import { Breadcrumbs } from "@/components/site/breadcrumbs";
import { FaqList } from "@/components/site/faq";
import { JsonLd } from "@/components/site/json-ld";
import { PageShell } from "@/components/site/page-shell";
import { HowTo } from "@/components/tool/how-to";
import { isLocale } from "@/lib/i18n/config";
import { getDictionary } from "@/lib/i18n/get-dictionary";
import { breadcrumbLd, faqLd, webApplicationLd } from "@/lib/seo/jsonld";
import { toolMetadata } from "@/lib/seo/metadata";
import { absoluteUrl } from "@/lib/seo/site";
import { BUTTON_TOOL_NETWORK, isButtonTool } from "@/lib/story-button/story-button";
import { storyVideos } from "@/lib/story-button/video";
import {
  findTool,
  getNetwork,
  liveTools,
  networkHasHub,
  networkPath,
  perLocale,
  slugFor,
  toolPath,
} from "@/lib/tools/registry";

export function generateStaticParams({ params }: { params: { lang: string } }) {
  const lang = isLocale(params.lang) ? params.lang : "en";
  return liveTools().map((tool) => ({ section: tool.network, tool: slugFor(tool.slug, lang) }));
}

export async function generateMetadata({ params }: PageProps<"/[lang]/[section]/[tool]">): Promise<Metadata> {
  const { lang, section, tool: slug } = await params;
  if (!isLocale(lang)) return {};
  const tool = findTool(lang, section, slug);
  if (!tool) return {};
  return toolMetadata(lang, tool, await getDictionary(lang));
}

export default async function ToolPage({ params }: PageProps<"/[lang]/[section]/[tool]">) {
  const { lang, section, tool: slug } = await params;
  if (!isLocale(lang)) notFound();
  const tool = findTool(lang, section, slug);
  if (!tool) notFound();

  const dict = await getDictionary(lang);
  const network = getNetwork(tool.network);
  const content = dict.tools[tool.id];
  const toolLinks = Object.fromEntries(
    liveTools().map((t) => [t.id, { href: toolPath(lang, t), name: dict.tools[t.id].navName }]),
  );
  // Read in the visitor's own browser with the MostSaver button (Instagram and
  // Facebook stories, Instagram profile pictures). The button knows every tool
  // it serves, in this language. On the story tools its explainer videos
  // (phone and computer) take the place of the link field, in the page's
  // language or else in English; the profile pictures have none yet.
  const buttonPaths = Object.fromEntries(
    liveTools()
      .filter((t) => t.engine === "browser" && isButtonTool(t.id))
      .map((t) => [t.id, toolPath(lang, t)]),
  );
  let storyButton: StoryButton | undefined;
  if (tool.engine === "browser" && isButtonTool(tool.id)) {
    storyButton = {
      tool: tool.id,
      labels: dict.storyButton,
      paths: buttonPaths,
      ...(tool.kind === "story"
        ? { video: { files: storyVideos(BUTTON_TOOL_NETWORK[tool.id], lang), label: dict.toolPage.howTitle } }
        : {}),
    };
  }

  return (
    <PageShell
      locale={lang}
      dict={dict}
      paths={perLocale((l) => toolPath(l, tool))}
      closeHref="#downloader"
      network={network.id}
      theme={network.theme}
    >
      <JsonLd
        data={[
          webApplicationLd({
            name: content.h1,
            description: content.metaDescription,
            url: absoluteUrl(toolPath(lang, tool)),
            locale: lang,
          }),
          faqLd(content.faq),
          breadcrumbLd([
            { name: dict.common.home, url: absoluteUrl(`/${lang}`) },
            ...(networkHasHub(network.id) ? [{ name: network.name, url: absoluteUrl(networkPath(lang, network.id)) }] : []),
            { name: content.shortName, url: absoluteUrl(toolPath(lang, tool)) },
          ]),
        ]}
      />
      <section className="hero" data-enter aria-labelledby="tool-h">
        <div className="hero__bg" aria-hidden="true" />
        <div className="wrap">
          <Downloader
            toolId={tool.id}
            networkName={network.name}
            labels={dict.downloader}
            toolLinks={toolLinks}
            storyButton={storyButton}
          >
            <div className="grid gap-4" data-rise style={{ ["--rise" as string]: 0 }}>
              <Breadcrumbs
                label={dict.common.breadcrumbLabel}
                items={[
                  { name: dict.common.home, href: `/${lang}` },
                  {
                    name: network.name,
                    href: networkHasHub(network.id) ? networkPath(lang, network.id) : undefined,
                  },
                  { name: content.shortName },
                ]}
              />
              <h1 id="tool-h" className="t-display" data-enter-whole>
                {content.h1}
              </h1>
              <p className="t-lead max-w-[46ch]">{content.lead}</p>
            </div>
          </Downloader>
        </div>
      </section>

      <HowTo
        network={network.id}
        networkName={network.name}
        kind={tool.kind}
        steps={content.steps}
        dict={dict}
        button={storyButton}
      />

      <section className="section" id="faq" aria-labelledby="faq-h">
        <div className="wrap grid gap-12 lg:grid-cols-12 lg:gap-6">
          <div className="grid content-start gap-10 lg:col-span-5">
            <h2 id="faq-h" className="t-h2">
              {dict.toolPage.faqTitle}
            </h2>
            <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-1">
              <div>
                <h3 className="t-h3 mb-3">{dict.toolPage.supportsTitle}</h3>
                <ul className="grid gap-2.5">
                  {content.supports.map((item) => (
                    <li key={item} className="flex gap-3 text-[15px] leading-6 text-ink-soft">
                      <CheckGlyph size={18} className="mt-[3px] shrink-0 text-[var(--accent-to)]" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h3 className="t-h3 mb-3">{dict.toolPage.limitsTitle}</h3>
                <ul className="grid gap-2.5">
                  {content.limits.map((item) => (
                    <li key={item} className="flex gap-3 text-[15px] leading-6 text-ink-soft">
                      <span aria-hidden="true" className="mt-[11px] h-px w-3 shrink-0 bg-muted-ink" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
          <div className="lg:col-span-6 lg:col-start-7">
            <FaqList items={content.faq} />
          </div>
        </div>
      </section>
    </PageShell>
  );
}
