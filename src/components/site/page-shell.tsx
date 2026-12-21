import type { ReactNode } from "react";
import type { Dictionary } from "@/lib/i18n/types";
import { navNetworks } from "@/lib/site/nav";
import { themeStyle } from "@/lib/theme/style";
import type { Locale, NetworkId, NetworkTheme } from "@/lib/tools/types";
import { SiteFooter } from "./footer";
import { SiteHeader } from "./header";
import { OfflineBanner } from "./install-pwa";
import { KitMotion } from "./kit-motion";

/**
 * The body every page renders: the fixed header, `main` with the page's
 * sections, the closing footer, and the design kit's motion, started once all
 * of them are hydrated. A network's theme recolours the accent of main and the
 * footer.
 */
export function PageShell({
  locale,
  dict,
  paths,
  closeHref,
  network,
  theme,
  children,
}: {
  locale: Locale;
  dict: Dictionary;
  /** The current page in every language, for the language menu. */
  paths: Record<Locale, string>;
  closeHref: string;
  network?: NetworkId;
  theme?: NetworkTheme;
  children: ReactNode;
}) {
  const networks = navNetworks(locale, dict);
  const style = theme ? themeStyle(theme, network) : undefined;
  return (
    <>
      <SiteHeader
        locale={locale}
        dict={dict}
        networks={networks}
        paths={paths}
        current={network}
      />
      <main id="main" tabIndex={-1} style={style} className="outline-none">
        {children}
      </main>
      <SiteFooter
        locale={locale}
        dict={dict}
        networks={networks}
        paths={paths}
        closeHref={closeHref}
        style={style}
      />
      <OfflineBanner label={dict.pwa.offline} />
      <KitMotion />
    </>
  );
}
