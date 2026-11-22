import { afterEach, describe, expect, test } from "bun:test";
import sitemap from "@/app/sitemap";
import en from "@/lib/i18n/dictionaries/en.json";
import es from "@/lib/i18n/dictionaries/es.json";
import { getTool } from "@/lib/tools/registry";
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
    process.env.NEXT_PUBLIC_SITE_URL = "https://todosaver.example/";
    expect(siteUrl()).toBe("https://todosaver.example");
    delete process.env.NEXT_PUBLIC_SITE_URL;
    expect(siteUrl()).toBe("http://localhost:3000");
  });
});

describe("alternatesFor", () => {
  test("x-default apunta al inglés y canonical al idioma actual", () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://todosaver.example";
    const a = alternatesFor({ es: "/es/x/descargar-videos", en: "/en/x/video-downloader" }, "es");
    expect(a.canonical).toBe("https://todosaver.example/es/x/descargar-videos");
    expect(a.languages).toEqual({
      es: "https://todosaver.example/es/x/descargar-videos",
      en: "https://todosaver.example/en/x/video-downloader",
      "x-default": "https://todosaver.example/en/x/video-downloader",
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
    process.env.NEXT_PUBLIC_SITE_URL = "https://todosaver.example";
    const tool = getTool("tiktok-video");
    const meta = toolMetadata("es", tool, es);
    expect(meta.title).toEqual({ absolute: es.tools["tiktok-video"].metaTitle });
    expect(meta.description).toBe(es.tools["tiktok-video"].metaDescription);
    expect(meta.alternates?.canonical).toBe("https://todosaver.example/es/tiktok/descargar-videos");
    expect(meta.openGraph).toMatchObject({ url: "https://todosaver.example/es/tiktok/descargar-videos", locale: "es_ES" });
    expect(meta.twitter).toMatchObject({ card: "summary_large_image" });
    expect(toolMetadata("en", tool, en).alternates?.canonical).toBe("https://todosaver.example/en/tiktok/video-downloader");
  });
});

describe("sitemap", () => {
  test("no incluye herramientas ocultas ni redes sin hub, y todo lleva alternativas", () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://todosaver.example";
    const entries = sitemap();
    const urls = entries.map((e) => e.url);
    // Of the story tools, only TikTok's is published.
    expect(urls.filter((u) => u.includes("historias") || u.includes("story"))).toEqual([
      "https://todosaver.example/es/tiktok/descargar-historias",
      "https://todosaver.example/en/tiktok/story-downloader",
    ]);
    expect(urls).not.toContain("https://todosaver.example/es/x");
    expect(urls).not.toContain("https://todosaver.example/es/facebook");
    expect(urls).toContain("https://todosaver.example/es");
    expect(urls).toContain("https://todosaver.example/en/instagram");
    expect(urls).toContain("https://todosaver.example/es/tiktok/descargar-videos");
    expect(urls).toContain("https://todosaver.example/es/tiktok/descargar-fotos");
    expect(urls).toContain("https://todosaver.example/en/tiktok");
    expect(urls).toContain("https://todosaver.example/es/terminos");
    // 2 landings + 4 hubs (Instagram, TikTok) + 14 tools + 4 legal pages
    expect(entries).toHaveLength(24);
    for (const entry of entries) {
      expect(Object.keys(entry.alternates?.languages ?? {}).sort()).toEqual(["en", "es", "x-default"]);
    }
  });
});
