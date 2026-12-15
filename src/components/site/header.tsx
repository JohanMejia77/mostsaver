import type { Dictionary } from "@/lib/i18n/types";
import type { NavNetwork } from "@/lib/site/nav";
import type { Locale, NetworkId } from "@/lib/tools/types";
import { LanguageMenu } from "./language-menu";
import { MobileMenu } from "./mobile-menu";
import { ThemeToggle } from "./theme-toggle";

export function SiteHeader({
  locale,
  dict,
  networks,
  paths,
  current,
}: {
  locale: Locale;
  dict: Dictionary;
  networks: NavNetwork[];
  /** The same page in every language. */
  paths: Record<Locale, string>;
  current?: NetworkId;
}) {
  return (
    <header className="nav fixed inset-x-0 top-0 z-10 h-[var(--nav)] border-b border-[var(--line)] bg-surface">
      <div className="wrap flex h-full items-center justify-between gap-6">
        <a href={`/${locale}`} className="flex min-h-11 items-center text-xl font-medium tracking-[-0.02em] text-ink">
          MostSaver
        </a>
        <nav aria-label={dict.common.navLabel} className="hidden items-center gap-7 md:flex">
          {networks.map((network) => (
            <a
              key={network.id}
              href={network.href}
              aria-current={network.id === current ? "page" : undefined}
              className="m-link m-link--bare flex min-h-11 items-center text-[15px] font-medium text-ink-soft aria-[current=page]:text-ink"
            >
              {network.name}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-1 sm:gap-2">
          <ThemeToggle labels={{ toDark: dict.common.themeToDark, toLight: dict.common.themeToLight }} />
          <LanguageMenu
            id="lang-menu-top"
            locale={locale}
            paths={paths}
            label={dict.common.languageLabel}
            closeLabel={dict.common.menuClose}
            compact
          />
          <MobileMenu
            networks={networks}
            labels={{ open: dict.common.menuOpen, close: dict.common.menuClose, nav: dict.common.navLabel }}
          />
        </div>
      </div>
    </header>
  );
}
