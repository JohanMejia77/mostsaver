import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Collage } from "@/components/landing/collage";
import { UniversalInput } from "@/components/landing/universal-input";
import { FaqList } from "@/components/site/faq";
import { JsonLd } from "@/components/site/json-ld";
import { PageShell } from "@/components/site/page-shell";
import { ToolCard } from "@/components/site/tool-card";
import { isLocale } from "@/lib/i18n/config";
import { getDictionary } from "@/lib/i18n/get-dictionary";
import { faqLd, websiteLd } from "@/lib/seo/jsonld";
import { pageMetadata } from "@/lib/seo/metadata";
import { withNetworks } from "@/lib/site/networks-copy";
import { absoluteUrl } from "@/lib/seo/site";
import { NETWORKS, liveTools, toolPath } from "@/lib/tools/registry";
import type { Locale } from "@/lib/tools/types";

export async function generateMetadata({ params }: PageProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  if (!isLocale(lang)) return {};
  const dict = await getDictionary(lang);
  return pageMetadata({
    locale: lang,
    title: withNetworks(dict.site.metaTitle, lang),
    description: withNetworks(dict.site.metaDescription, lang),
    paths: { es: "/es", en: "/en" },
    siteName: dict.site.name,
  });
}

export default async function LandingPage({ params }: PageProps<"/[lang]">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const dict = await getDictionary(lang);
  const other: Locale = lang === "es" ? "en" : "es";
  const tools = NETWORKS.flatMap((network) =>
    liveTools(network.id).map((tool) => ({ tool, network })),
  );
  const toolHrefs = Object.fromEntries(tools.map(({ tool }) => [tool.id, toolPath(lang, tool)]));

  return (
    <PageShell locale={lang} dict={dict} alternateHref={`/${other}`} closeHref="#paste">
      <JsonLd
        data={[
          websiteLd({ name: dict.site.name, description: withNetworks(dict.site.metaDescription, lang), url: absoluteUrl(`/${lang}`), locale: lang }),
          faqLd(dict.landing.faq),
        ]}
      />
      {/* triptych: the headline, the results people take away, the one field */}
      <section className="hero" data-enter aria-labelledby="home-h">
        <div className="hero__bg" aria-hidden="true" />
        <div className="wrap hero-grid grid gap-6 lg:grid-cols-12">
          <div className="grid content-start gap-4 lg:col-span-3 lg:content-center" data-rise>
            <h1 id="home-h" className="t-display lg:text-[3.25rem]" data-enter-whole>
              {dict.landing.h1}
            </h1>
            <p className="text-base leading-6 text-ink-soft">{withNetworks(dict.landing.subline, lang)}</p>
          </div>
          <div className="lg:col-span-6 lg:col-start-4">
            <Collage types={dict.downloader.types} />
          </div>
          <div className="grid content-end lg:col-span-3 lg:col-start-10 lg:content-center" data-rise style={{ ["--rise" as string]: 2 }}>
            <UniversalInput
              toolHrefs={toolHrefs}
              labels={{
                inputLabel: dict.landing.inputLabel,
                placeholder: withNetworks(dict.landing.inputPlaceholder, lang),
                submit: dict.landing.inputSubmit,
                paste: dict.downloader.paste,
                hint: dict.landing.inputHint,
                invalid: dict.downloader.errors.invalid_url,
                unsupported: dict.downloader.errors.unsupported,
              }}
            />
          </div>
        </div>
      </section>

      <section className="section" id="tools" aria-labelledby="tools-h">
        <div className="wrap grid gap-10">
          <div className="grid max-w-3xl gap-4">
            <h2 id="tools-h" className="t-h2">
              {dict.landing.toolsTitle}
            </h2>
            <p className="t-lead">{withNetworks(dict.landing.lead, lang)}</p>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 lg:gap-6">
            {tools.map(({ tool, network }) => (
              <li key={tool.id}>
                <ToolCard
                  href={toolPath(lang, tool)}
                  network={network.id}
                  networkName={network.name}
                  title={dict.tools[tool.id].shortName}
                  blurb={dict.tools[tool.id].cardBlurb}
                />
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* the page's dealt moment, liquid-type: the statement ripples under a pointer */}
      <section className="section" id="promise" data-moment="liquid-type" aria-labelledby="promise-h">
        <div className="wrap grid h-full content-center gap-8">
          <h2 id="promise-h" className="mo-lt__type t-gradient text-[clamp(3rem,1.6rem+7vw,8.5rem)] font-normal leading-[0.98] tracking-[-0.045em]">
            {dict.landing.statement}
          </h2>
          <p className="t-lead max-w-[46ch]">{withNetworks(dict.site.metaDescription, lang)}</p>
          <ul className="grid gap-6 border-t border-[var(--line)] pt-8 sm:grid-cols-3 lg:gap-6">
            {dict.landing.facts.map((fact) => (
              <li key={fact.title} className="grid content-start gap-2">
                <h3 className="t-h3">{fact.title}</h3>
                <p className="text-[15px] leading-6 text-ink-soft">{fact.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="section" id="faq" aria-labelledby="faq-h">
        <div className="wrap grid gap-10 lg:grid-cols-12 lg:gap-6">
          <h2 id="faq-h" className="t-h2 lg:col-span-5">
            {dict.landing.faqTitle}
          </h2>
          <div className="lg:col-span-6 lg:col-start-7">
            <FaqList items={dict.landing.faq} />
          </div>
        </div>
      </section>
    </PageShell>
  );
}
