import { afterEach, describe, expect, test } from "bun:test";
import sitemap from "@/app/sitemap";
import en from "@/lib/i18n/dictionaries/en.json";
import es from "@/lib/i18n/dictionaries/es.json";
import { LOCALES, getTool, perLocale, toolPath } from "@/lib/tools/registry";
import { alternatesFor } from "./alternates";
import { breadcrumbLd, faqLd, serializeJsonLd, webApplicationLd } from "./jsonld";
import { toolMetadata } from "./metadata";
import { siteUrl } from "./site";

const ORIGINAL = process.env.NEXT_PUBLIC_SITE_URL;
afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
  else process.env.NEXT_PUBLIC_SITE_URL = ORIGINAL;
});

describe("siteUrl", () => {
  test("quita la barra final y usa localhost por defecto", () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://mostsaver.example/";
    expect(siteUrl()).toBe("https://mostsaver.example");
    delete process.env.NEXT_PUBLIC_SITE_URL;
    expect(siteUrl()).toBe("http://localhost:3000");
  });
});

describe("alternatesFor", () => {
  test("x-default apunta al inglés y canonical al idioma actual", () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://mostsaver.example";
    const a = alternatesFor(perLocale((l) => toolPath(l, getTool("x-video"))), "es");
    expect(a.canonical).toBe("https://mostsaver.example/es/x/descargar-videos");
    expect(Object.keys(a.languages)).toHaveLength(31);
    expect(a.languages).toMatchObject({
      es: "https://mostsaver.example/es/x/descargar-videos",
      en: "https://mostsaver.example/en/x/video-downloader",
      "zh-TW": "https://mostsaver.example/zh-TW/x/video-downloader",
      "x-default": "https://mostsaver.example/en/x/video-downloader",
    });
  });
});

describe("JSON-LD", () => {
  test("faqLd genera FAQPage con una Question por entrada", () => {
    const ld = faqLd([
      { q: "¿A?", a: "Sí." },
      { q: "¿B?", a: "No." },
    ]) as { "@type": string; mainEntity: { "@type": string; name: string; acceptedAnswer: { text: string } }[] };
    expect(ld["@type"]).toBe("FAQPage");
    expect(ld.mainEntity).toHaveLength(2);
    expect(ld.mainEntity[0]).toMatchObject({ "@type": "Question", name: "¿A?", acceptedAnswer: { "@type": "Answer", text: "Sí." } });
  });

  test("breadcrumbLd numera posiciones desde 1", () => {
    const ld = breadcrumbLd([
      { name: "Inicio", url: "https://t.example/es" },
      { name: "TikTok", url: "https://t.example/es/tiktok" },
    ]) as { itemListElement: { position: number; name: string; item: string }[] };
    expect(ld.itemListElement.map((i) => i.position)).toEqual([1, 2]);
    expect(ld.itemListElement[1]).toMatchObject({ name: "TikTok", item: "https://t.example/es/tiktok" });
  });

  test("webApplicationLd es gratuita y multiplataforma", () => {
    const ld = webApplicationLd({ name: "N", description: "D", url: "https://t.example/es", locale: "es" });
    expect(ld).toMatchObject({
      "@type": "WebApplication",
      applicationCategory: "MultimediaApplication",
      operatingSystem: "Any",
      inLanguage: "es",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: "0" },
    });
  });

  test("serializeJsonLd escapa < para que nada cierre el script", () => {
    expect(serializeJsonLd({ a: "</script><b>" })).not.toContain("<");
  });
});

describe("toolMetadata", () => {
  test("usa metaTitle y metaDescription del diccionario, con canonical y hreflang", () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://mostsaver.example";
    const tool = getTool("tiktok-video");
    const meta = toolMetadata("es", tool, es);
    expect(meta.title).toEqual({ absolute: es.tools["tiktok-video"].metaTitle });
    expect(meta.description).toBe(es.tools["tiktok-video"].metaDescription);
    expect(meta.alternates?.canonical).toBe("https://mostsaver.example/es/tiktok/descargar-videos");
    expect(meta.openGraph).toMatchObject({ url: "https://mostsaver.example/es/tiktok/descargar-videos", locale: "es_ES" });
    expect((meta.openGraph as { alternateLocale: string[] }).alternateLocale).toHaveLength(29);
    expect(meta.twitter).toMatchObject({ card: "summary_large_image" });
    expect(toolMetadata("en", tool, en).alternates?.canonical).toBe("https://mostsaver.example/en/tiktok/video-downloader");
  });
});

describe("sitemap", () => {
  test("no incluye redes sin hub, y todo lleva alternativas", () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://mostsaver.example";
    const entries = sitemap();
    const urls = entries.map((e) => e.url);
    // The three story tools are published: TikTok's, Instagram's and Facebook's.
    const stories = urls.filter((u) => u.includes("historias") || u.includes("story"));
    expect(stories).toHaveLength(90);
    expect(stories).toContain("https://mostsaver.example/es/tiktok/descargar-historias");
    expect(stories).toContain("https://mostsaver.example/ja/tiktok/story-downloader");
    expect(stories).toContain("https://mostsaver.example/es/instagram/descargar-historias");
    expect(stories).toContain("https://mostsaver.example/ja/instagram/story-downloader");
    expect(stories).toContain("https://mostsaver.example/es/facebook/descargar-historias");
    expect(stories).toContain("https://mostsaver.example/ja/facebook/story-downloader");
    expect(urls).not.toContain("https://mostsaver.example/es/x");
    expect(urls).toContain("https://mostsaver.example/es/facebook");
    expect(urls).toContain("https://mostsaver.example/es");
    expect(urls).toContain("https://mostsaver.example/en/instagram");
    expect(urls).toContain("https://mostsaver.example/es/tiktok/descargar-videos");
    expect(urls).toContain("https://mostsaver.example/es/tiktok/descargar-fotos");
    expect(urls).toContain("https://mostsaver.example/en/tiktok");
    expect(urls).toContain("https://mostsaver.example/es/terminos");
    // per language: 1 landing + 3 hubs (TikTok, Instagram, Facebook) + 10 tools + 2 legal pages
    expect(entries).toHaveLength(16 * 30);
    expect(urls).toContain("https://mostsaver.example/es/instagram/descargar-foto-de-perfil");
    expect(urls).toContain("https://mostsaver.example/ar/instagram/profile-picture-downloader");
    for (const entry of entries) {
      expect(Object.keys(entry.alternates?.languages ?? {}).sort()).toEqual([...LOCALES, "x-default"].sort());
    }
  });
});
