import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { UniversalInput } from "@/components/landing/universal-input";
import { FaqList } from "@/components/site/faq";
import { JsonLd } from "@/components/site/json-ld";
import { NetworkIcon } from "@/components/site/network-icon";
import { PageShell } from "@/components/site/page-shell";
import { ToolCard } from "@/components/site/tool-card";
import { isLocale } from "@/lib/i18n/config";
import { getDictionary } from "@/lib/i18n/get-dictionary";
import { faqLd, websiteLd } from "@/lib/seo/jsonld";
import { pageMetadata } from "@/lib/seo/metadata";
import { navNetworks } from "@/lib/site/nav";
import { withNetworks } from "@/lib/site/networks-copy";
import { absoluteUrl } from "@/lib/seo/site";
import { NETWORKS, liveTools, perLocale, toolPath } from "@/lib/tools/registry";

export async function generateMetadata({ params }: PageProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  if (!isLocale(lang)) return {};
  const dict = await getDictionary(lang);
  return pageMetadata({
    locale: lang,
    title: withNetworks(dict.site.metaTitle, lang),
    description: withNetworks(dict.site.metaDescription, lang),
    paths: perLocale((l) => `/${l}`),
    siteName: dict.site.name,
  });
}

/** The headline with its last words set in the accent gradient (DESIGN.md: emphasis by colour, not weight). */
function Headline({ text, highlight }: { text: string; highlight: string }) {
  const at = highlight ? text.lastIndexOf(highlight) : -1;
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <span className="t-gradient box-decoration-clone">{highlight}</span>
      {text.slice(at + highlight.length)}
    </>
  );
}

export default async function LandingPage({ params }: PageProps<"/[lang]">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const dict = await getDictionary(lang);
  const tools = NETWORKS.flatMap((network) =>
    liveTools(network.id).map((tool) => ({ tool, network })),
  );
  const toolHrefs = Object.fromEntries(tools.map(({ tool }) => [tool.id, toolPath(lang, tool)]));
  const networks = navNetworks(lang, dict);

  return (
    <PageShell locale={lang} dict={dict} paths={perLocale((l) => `/${l}`)} closeHref="#paste">
      <JsonLd
        data={[
          websiteLd({ name: dict.site.name, description: withNetworks(dict.site.metaDescription, lang), url: absoluteUrl(`/${lang}`), locale: lang }),
          faqLd(dict.landing.faq),
        ]}
      />
      {/* the headline, then the one field and a way into each network; on a phone
          the field and the tiles sit centred in what the headline leaves */}
      <section className="hero hero--grow" data-enter aria-labelledby="home-h">
        <div className="hero__bg" aria-hidden="true" />
        <div className="wrap hero-grid grid gap-7 lg:grid-cols-12 lg:gap-6">
          <div className="grid content-start gap-5 lg:col-span-7 lg:content-center" data-rise>
            <h1
              id="home-h"
              className="t-display text-balance text-[clamp(2.5rem,min(15vw,7svh),4.5rem)] lg:text-[clamp(3.75rem,1.5rem+4.4vw,5.5rem)]"
              data-enter-whole
            >
              <Headline text={dict.landing.h1} highlight={dict.landing.h1Highlight} />
            </h1>
            <p className="t-lead max-w-[40ch]">{withNetworks(dict.landing.subline, lang)}</p>
          </div>
          <div className="grid content-center gap-6 lg:col-span-5 lg:col-start-8" data-rise style={{ ["--rise" as string]: 2 }}>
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
            {networks.length > 0 ? (
              <div className="grid gap-2.5">
                <p id="home-networks" className="text-sm font-medium text-ink-soft">
                  {dict.landing.networksLabel}
                </p>
                {/* one tile per network with a live tool, in one row: the icon shows,
                    the name is there for screen readers */}
                <ul
                  aria-labelledby="home-networks"
                  className="grid grid-cols-[repeat(var(--n),minmax(0,1fr))] gap-2.5"
                  style={{ ["--n" as string]: networks.length }}
                >
                  {networks.map((network) => (
                    <li key={network.id}>
                      <a href={network.href} className="btn btn-glass flex h-16 items-center justify-center rounded-3xl">
                        <NetworkIcon network={network.id} size={32} />
                        <span className="sr-only">{network.name}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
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

      {/* the page's dealt moment, liquid-type: the statement ripples under a pointer.
          From 1024px it is a screen with the statement centred; below, a section is
          only at least a screen and the statement would sit on top of an empty band,
          so there it is as tall as what it holds */}
      <section className="section max-lg:min-h-0" id="promise" data-moment="liquid-type" aria-labelledby="promise-h">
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
