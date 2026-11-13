import { notFound } from "next/navigation";
import { PageShell } from "@/components/site/page-shell";
import { isLocale } from "@/lib/i18n/config";
import { getDictionary } from "@/lib/i18n/get-dictionary";

// Placeholder until Task 9 builds the landing.
export default async function LandingPage({ params }: PageProps<"/[lang]">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const dict = await getDictionary(lang);
  return (
    <PageShell
      locale={lang}
      dict={dict}
      alternateHref={lang === "es" ? "/en" : "/es"}
      closeHref="#main"
    >
      <section className="hero" data-enter>
        <div className="hero__bg" aria-hidden="true" />
        <div className="wrap">
          <h1 className="t-display" data-enter-whole>
            {dict.landing.h1}
          </h1>
        </div>
      </section>
    </PageShell>
  );
}
