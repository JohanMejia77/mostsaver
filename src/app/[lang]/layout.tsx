import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import { notFound } from "next/navigation";
import { KitMotion } from "@/components/site/kit-motion";
import { isLocale, localeDir } from "@/lib/i18n/config";
import { getDictionary } from "@/lib/i18n/get-dictionary";
import { siteUrl } from "@/lib/seo/site";
import { LOCALES } from "@/lib/tools/registry";
import "../globals.css";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
  display: "swap",
});

export function generateStaticParams() {
  return LOCALES.map((lang) => ({ lang }));
}

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  applicationName: "MostSaver",
  formatDetection: { telephone: false, email: false, address: false },
};

export const viewport: Viewport = {
  themeColor: "#fcf8ff",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children, params }: LayoutProps<"/[lang]">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const dict = await getDictionary(lang);

  return (
    // motion.js adds classes to <html> after React hydrates.
    <html lang={lang} dir={localeDir(lang)} className={jakarta.variable} data-type="software" data-motion="" suppressHydrationWarning>
      <head>
        <meta name="page-type" content="software" />
        <meta name="site-kind" content="software" />
      </head>
      <body>
        <a
          href="#main"
          className="fixed start-4 top-2 z-30 -translate-y-24 rounded-full bg-inverse px-5 py-3 text-sm font-medium text-on-inverse focus-visible:translate-y-0"
        >
          {dict.common.skipToContent}
        </a>
        {children}
        <KitMotion />
      </body>
    </html>
  );
}
