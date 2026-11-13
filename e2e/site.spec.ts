import { expect, test } from "@playwright/test";

test("/ redirige según Accept-Language", async ({ request }) => {
  const es = await request.get("/", { headers: { "Accept-Language": "es-ES,es;q=0.9" }, maxRedirects: 0 });
  expect(es.status()).toBe(307);
  expect(es.headers().location).toMatch(/\/es$/);
  const fr = await request.get("/", { headers: { "Accept-Language": "fr-FR,fr;q=0.9" }, maxRedirects: 0 });
  expect(fr.headers().location).toMatch(/\/en$/);
});

test("la landing enlaza las 4 herramientas live y ninguna oculta", async ({ page }) => {
  await page.goto("/es");
  const cards = page.locator("#tools a");
  await expect(cards).toHaveCount(4);
  const hrefs = await cards.evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
  expect(hrefs.some((h) => h.includes("historias") || h.includes("tiktok"))).toBe(false);
});

test("una herramienta oculta da 404", async ({ page }) => {
  for (const path of ["/es/facebook/descargar-historias", "/es/tiktok/descargar-videos", "/es/tiktok"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
  }
});

test("/es/x redirige a /es/x/descargar-videos", async ({ page }) => {
  await page.goto("/es/x");
  await expect(page).toHaveURL(/\/es\/x\/descargar-videos$/);
});

test("cabecera SEO de una herramienta", async ({ page }) => {
  await page.goto("/es/instagram/descargar-reels");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/es\/instagram\/descargar-reels$/);
  for (const lang of ["es", "en", "x-default"]) {
    await expect(page.locator(`link[rel="alternate"][hreflang="${lang}"]`)).toHaveCount(1);
  }
  const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
  const types = blocks.flatMap((text) => {
    const data = JSON.parse(text);
    return (data["@graph"] ?? [data]).map((node: { "@type": string }) => node["@type"]);
  });
  expect(types).toEqual(expect.arrayContaining(["FAQPage", "WebApplication", "BreadcrumbList"]));
});

test("el cambio de idioma lleva a la misma herramienta en inglés", async ({ page }) => {
  await page.goto("/es/instagram/descargar-reels");
  await page.locator("header").getByRole("link", { name: "English" }).click();
  await expect(page).toHaveURL(/\/en\/instagram\/reels-downloader$/);
  await expect(page.locator("h1")).toContainText("Download Instagram reels");
});
