import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Page not found · MostSaver",
  robots: { index: false },
};

/** For URLs that match no route at all; both languages, since none is known. */
export default function GlobalNotFound() {
  return (
    <html lang="en" className={jakarta.variable}>
      <head>
        <meta name="color-scheme" content="light dark" />
        <meta name="theme-color" content="#fcf8ff" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#12101f" media="(prefers-color-scheme: dark)" />
      </head>
      <body>
        <main className="section">
          <div className="wrap grid max-w-3xl gap-6">
            <h1 className="t-display">Page not found</h1>
            <p className="t-lead">The page you were looking for doesn&apos;t exist.</p>
            <p className="flex flex-wrap gap-3">
              <a href="/en" className="btn btn-accent inline-flex min-h-12 items-center rounded-full px-6 text-[15px] font-medium">
                Back to all tools
              </a>
              <a href="/es" lang="es" hrefLang="es" className="btn btn-glass inline-flex min-h-12 items-center rounded-full px-6 text-[15px] font-medium">
                Volver al inicio
              </a>
            </p>
          </div>
        </main>
      </body>
    </html>
  );
}
