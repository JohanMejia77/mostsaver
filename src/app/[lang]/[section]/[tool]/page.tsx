import { notFound } from "next/navigation";
import { CheckGlyph } from "@/components/downloader/glyphs";
import { Downloader } from "@/components/downloader/downloader";
import { SampleWindow } from "@/components/downloader/sample-window";
import { Breadcrumbs } from "@/components/site/breadcrumbs";
import { FaqList } from "@/components/site/faq";
import { PageShell } from "@/components/site/page-shell";
import { HowTo } from "@/components/tool/how-to";
import { isLocale } from "@/lib/i18n/config";
import { getDictionary } from "@/lib/i18n/get-dictionary";
import {
  findTool,
  getNetwork,
  liveTools,
  networkHasHub,
  networkPath,
  toolPath,
} from "@/lib/tools/registry";
import type { Locale } from "@/lib/tools/types";

export function generateStaticParams({ params }: { params: { lang: string } }) {
  const lang = isLocale(params.lang) ? params.lang : "en";
  return liveTools().map((tool) => ({ section: tool.network, tool: tool.slug[lang] }));
}

export default async function ToolPage({ params }: PageProps<"/[lang]/[section]/[tool]">) {
  const { lang, section, tool: slug } = await params;
  if (!isLocale(lang)) notFound();
  const tool = findTool(lang, section, slug);
  if (!tool) notFound();

  const dict = await getDictionary(lang);
  const network = getNetwork(tool.network);
  const content = dict.tools[tool.id];
  const other: Locale = lang === "es" ? "en" : "es";
  const toolLinks = Object.fromEntries(
    liveTools().map((t) => [t.id, { href: toolPath(lang, t), name: dict.tools[t.id].navName }]),
  );

  return (
    <PageShell
      locale={lang}
      dict={dict}
      alternateHref={toolPath(other, tool)}
      closeHref="#downloader"
      network={network.id}
      theme={network.theme}
    >
      <section className="hero" data-enter aria-labelledby="tool-h">
        <div className="hero__bg" aria-hidden="true" />
        <div className="wrap">
          <Downloader
            toolId={tool.id}
            labels={dict.downloader}
            toolLinks={toolLinks}
            sample={<SampleWindow kind={tool.kind} withAudio={tool.id === "tiktok-photo"} labels={dict.downloader} />}
          >
            <div className="grid gap-4">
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

      <HowTo network={network.id} networkName={network.name} kind={tool.kind} steps={content.steps} dict={dict} />

      <section className="section" id="faq" style={{ ["--hm" as string]: 2 }} aria-labelledby="faq-h">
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
