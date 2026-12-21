import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import { notFound } from "next/navigation";
import { PwaSplash } from "@/components/site/pwa-splash";
import { ThemeSync } from "@/components/site/theme-toggle";
import { isLocale, localeDir } from "@/lib/i18n/config";
import { getDictionary } from "@/lib/i18n/get-dictionary";
import { APPLE_STARTUP_IMAGES, SPLASH_INIT_SCRIPT } from "@/lib/pwa/splash";
import { siteUrl } from "@/lib/seo/site";
import { THEME_INIT_SCRIPT } from "@/lib/theme/color-scheme";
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

export async function generateMetadata({ params }: LayoutProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  const manifest = isLocale(lang) ? `/${lang}/manifest.webmanifest` : "/manifest.webmanifest";
  return {
    metadataBase: new URL(siteUrl()),
    applicationName: "MostSaver",
    manifest,
    appleWebApp: {
      capable: true,
      title: "MostSaver",
      statusBarStyle: "default",
      startupImage: APPLE_STARTUP_IMAGES,
    },
    other: {
      "apple-mobile-web-app-capable": "yes",
    },
    formatDetection: { telephone: false, email: false, address: false },
  };
}

// The browser bar and first paint follow the visitor's light or dark setting
// (globals.css holds both palettes). `<meta name="color-scheme">` itself is
// rendered right before the blocking init script in `<head>` so any stored
// override applies before first paint with no duplicate meta tag.
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fcf8ff" },
    { media: "(prefers-color-scheme: dark)", color: "#12101f" },
  ],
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
        <meta name="color-scheme" content="light dark" />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: SPLASH_INIT_SCRIPT }} />
        <meta name="page-type" content="software" />
        <meta name="site-kind" content="software" />
      </head>
      <body>
        <ThemeSync />
        <PwaSplash />
        <a
          href="#main"
          className="fixed start-4 top-2 z-30 -translate-y-24 rounded-full bg-inverse px-5 py-3 text-sm font-medium text-on-inverse focus-visible:translate-y-0"
        >
          {dict.common.skipToContent}
        </a>
        {children}
      </body>
    </html>
  );
}
