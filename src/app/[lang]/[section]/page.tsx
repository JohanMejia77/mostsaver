import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Breadcrumbs } from "@/components/site/breadcrumbs";
import { JsonLd } from "@/components/site/json-ld";
import { PageShell } from "@/components/site/page-shell";
import { ToolCard } from "@/components/site/tool-card";
import { isLocale } from "@/lib/i18n/config";
import { formatMessage } from "@/lib/i18n/format";
import { getDictionary } from "@/lib/i18n/get-dictionary";
import type { Dictionary } from "@/lib/i18n/types";
import { breadcrumbLd } from "@/lib/seo/jsonld";
import { pageMetadata } from "@/lib/seo/metadata";
import { absoluteUrl } from "@/lib/seo/site";
import {
  LEGAL_PAGES,
  NETWORKS,
  legalPath,
  liveTools,
  networkHasHub,
  networkPath,
  resolveSection,
  toolPath,
} from "@/lib/tools/registry";
import type { LegalPage, Locale, Network } from "@/lib/tools/types";

export function generateStaticParams({ params }: { params: { lang: string } }) {
  const lang = isLocale(params.lang) ? params.lang : "en";
  return [
    ...NETWORKS.filter((n) => networkHasHub(n.id)).map((n) => ({ section: n.id })),
    ...LEGAL_PAGES.map((page) => ({ section: page.slug[lang] })),
  ];
}

export async function generateMetadata({ params }: PageProps<"/[lang]/[section]">): Promise<Metadata> {
  const { lang, section } = await params;
  if (!isLocale(lang)) return {};
  const resolved = resolveSection(lang, section);
  if (!resolved) return {};
  const dict = await getDictionary(lang);
  if (resolved.type === "network") {
    const content = dict.networks[resolved.network.id];
    return pageMetadata({
      locale: lang,
      title: content.metaTitle,
      description: content.metaDescription,
      paths: { es: networkPath("es", resolved.network.id), en: networkPath("en", resolved.network.id) },
      siteName: dict.site.name,
    });
  }
  const content = resolved.page.id === "terms" ? dict.legal.terms : dict.legal.privacy;
  return pageMetadata({
    locale: lang,
    title: content.metaTitle,
    description: content.metaDescription,
    paths: { es: legalPath("es", resolved.page), en: legalPath("en", resolved.page) },
    siteName: dict.site.name,
  });
}

function Hub({ lang, dict, network }: { lang: Locale; dict: Dictionary; network: Network }) {
  const content = dict.networks[network.id];
  const other: Locale = lang === "es" ? "en" : "es";
  const tools = liveTools(network.id);
  return (
    <PageShell
      locale={lang}
      dict={dict}
      alternateHref={networkPath(other, network.id)}
      closeHref={toolPath(lang, tools[0])}
      network={network.id}
      theme={network.theme}
    >
      <JsonLd
        data={breadcrumbLd([
          { name: dict.common.home, url: absoluteUrl(`/${lang}`) },
          { name: network.name, url: absoluteUrl(networkPath(lang, network.id)) },
        ])}
      />
      <section className="hero" data-enter aria-labelledby="hub-h">
        <div className="hero__bg" aria-hidden="true" />
        <div className="wrap grid content-start gap-10">
          <div className="grid max-w-3xl gap-4" data-rise>
            <Breadcrumbs
              label={dict.common.breadcrumbLabel}
              items={[{ name: dict.common.home, href: `/${lang}` }, { name: network.name }]}
            />
            <h1 id="hub-h" className="t-display" data-enter-whole>
              {content.hubTitle}
            </h1>
            <p className="t-lead max-w-[52ch]">{content.hubLead}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:gap-6" data-rise style={{ ["--rise" as string]: 2 }}>
            {tools.map((tool) => (
              <ToolCard
                key={tool.id}
                href={toolPath(lang, tool)}
                network={network.id}
                networkName={network.name}
                title={dict.tools[tool.id].shortName}
                blurb={dict.tools[tool.id].cardBlurb}
              />
            ))}
          </div>
        </div>
      </section>
    </PageShell>
  );
}

function Legal({ lang, dict, page }: { lang: Locale; dict: Dictionary; page: LegalPage }) {
  const content = page.id === "terms" ? dict.legal.terms : dict.legal.privacy;
  const other: Locale = lang === "es" ? "en" : "es";
  const email = process.env.NEXT_PUBLIC_LEGAL_EMAIL;
  return (
    <PageShell locale={lang} dict={dict} alternateHref={legalPath(other, page)} closeHref={`/${lang}`}>
      <section className="section" aria-labelledby="legal-h" style={{ ["--hm" as string]: 2 }}>
        <div className="wrap grid gap-10 lg:grid-cols-12 lg:gap-6">
          <div className="grid content-start gap-3 lg:col-span-5">
            <h1 id="legal-h" className="t-display">
              {content.title}
            </h1>
            <p className="text-sm text-muted-ink">{dict.legal.updated}</p>
            {email ? (
              <p className="text-[15px] text-ink-soft">
                {formatMessage(dict.legal.contact, { email: "" })}
                <a href={`mailto:${email}`} className="link font-medium text-ink">
                  {email}
                </a>
              </p>
            ) : null}
          </div>
          <div className="grid content-start gap-8 lg:col-span-6 lg:col-start-7">
            {content.sections.map((part) => (
              <div key={part.title} className="grid gap-2">
                <h2 className="t-h3">{part.title}</h2>
                <p className="text-[15px] leading-6 text-ink-soft">{part.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </PageShell>
  );
}

export default async function SectionPage({ params }: PageProps<"/[lang]/[section]">) {
  const { lang, section } = await params;
  if (!isLocale(lang)) notFound();
  const resolved = resolveSection(lang, section);
  if (!resolved) notFound();
  const dict = await getDictionary(lang);

  if (resolved.type === "legal") return <Legal lang={lang} dict={dict} page={resolved.page} />;

  const tools = liveTools(resolved.network.id);
  if (tools.length === 0) notFound();
  // A network with a single live tool has no hub: its tool is the page.
  if (!networkHasHub(resolved.network.id)) redirect(toolPath(lang, tools[0]));
  return <Hub lang={lang} dict={dict} network={resolved.network} />;
}
