import type { CSSProperties } from "react";
import { formatMessage } from "@/lib/i18n/format";
import type { Dictionary } from "@/lib/i18n/types";
import type { NavNetwork } from "@/lib/site/nav";
import { LEGAL_PAGES, legalPath } from "@/lib/tools/registry";
import type { Locale } from "@/lib/tools/types";
import { LanguageMenu } from "./language-menu";
import { NetworkIcon } from "./network-icon";

const YEAR = process.env.BUILD_YEAR ?? "2026";
const AUTHOR = "Johan Mejia";

/**
 * Renders the localised developer credit while isolating the proper nouns for
 * RTL scripts and giving them subtle typographic emphasis.
 */
function DeveloperCredit({ template, location }: { template: string; location: string }) {
  return (
    <>
      {template.split(/(\{(?:author|location)\})/g).map((part, index) => {
        if (part === "{author}") {
          return (
            <bdi key={index} className="font-medium text-ink-soft">
              {AUTHOR}
            </bdi>
          );
        }
        if (part === "{location}") {
          return (
            <bdi key={index} className="font-medium text-ink-soft">
              {location}
            </bdi>
          );
        }
        return part;
      })}
    </>
  );
}

/**
 * The page's last section (`footer.closing`): row 1 the close, a statement
 * set large with one action; row 2 the directory and the legal row.
 */
export function SiteFooter({
  locale,
  dict,
  networks,
  paths,
  closeHref,
  style,
}: {
  locale: Locale;
  dict: Dictionary;
  networks: NavNetwork[];
  /** The same page in every language. */
  paths: Record<Locale, string>;
  /** Where the close's button goes: the page's own input. */
  closeHref: string;
  style?: CSSProperties;
}) {
  return (
    <footer className="closing section" style={style} aria-labelledby="close-h">
      <div className="wrap grid h-full content-between gap-16 lg:gap-24">
        <div className="grid max-w-3xl gap-8">
          <h2 id="close-h" className="t-display">
            {dict.close.title}
          </h2>
          <div>
            <a href={closeHref} className="btn btn-accent inline-flex min-h-12 items-center rounded-full px-7 text-[15px] font-medium">
              {dict.close.button}
            </a>
          </div>
        </div>

        <div className="grid gap-10">
          <div className="grid grid-cols-2 gap-x-3 gap-y-8 md:grid-cols-4 lg:grid-cols-6 lg:gap-x-6">
            {networks.map((network) => (
              <div key={network.id}>
                <p className="mb-2 flex items-center gap-2 text-sm font-medium text-ink">
                  <NetworkIcon network={network.id} size={16} />
                  {network.name}
                </p>
                <ul className="grid">
                  {network.tools.map((tool) => (
                    <li key={tool.id}>
                      <a href={tool.href} className="m-link m-link--bare flex min-h-11 items-center text-sm text-ink-soft">
                        {tool.name}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <div>
              <p className="mb-2 text-sm font-medium text-ink">{dict.footer.legalTitle}</p>
              <ul className="grid">
                {LEGAL_PAGES.map((page) => (
                  <li key={page.id}>
                    <a href={legalPath(locale, page)} className="m-link m-link--bare flex min-h-11 items-center text-sm text-ink-soft">
                      {page.id === "terms" ? dict.footer.terms : dict.footer.privacy}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <p className="mb-2 text-sm font-medium text-ink">{dict.footer.languageTitle}</p>
              <LanguageMenu
                id="lang-menu-foot"
                locale={locale}
                paths={paths}
                label={dict.footer.languageTitle}
                closeLabel={dict.common.menuClose}
              />
            </div>
          </div>
          <div className="grid gap-3 border-t border-[var(--line)] pt-6 text-[0.8125rem] leading-[1.55] text-muted-ink lg:grid-cols-12 lg:gap-6">
            <div className="grid content-start gap-1 lg:col-span-5">
              <p className="font-medium text-ink-soft">
                {formatMessage(dict.footer.copyright, { year: YEAR })}
              </p>
              <p>
                <DeveloperCredit template={dict.footer.credit} location={dict.footer.location} />
                {"\u00A0"}
                <span aria-hidden="true">🇨🇴</span>
              </p>
            </div>
            <p className="lg:col-span-6 lg:col-start-7">
              {dict.footer.disclaimer} {dict.footer.trademarks}
            </p>
          </div>
        </div>
      </div>
    </footer>
  );
}
