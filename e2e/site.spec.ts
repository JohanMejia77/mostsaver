import { expect, test } from "@playwright/test";

test("/ redirige según Accept-Language", async ({ request }) => {
  const es = await request.get("/", { headers: { "Accept-Language": "es-ES,es;q=0.9" }, maxRedirects: 0 });
  expect(es.status()).toBe(307);
  expect(es.headers().location).toMatch(/\/es$/);
  const fr = await request.get("/", { headers: { "Accept-Language": "fr-FR,fr;q=0.9" }, maxRedirects: 0 });
  expect(fr.headers().location).toMatch(/\/en$/);
});

test("la landing enlaza las 6 herramientas live y ninguna de historias", async ({ page }) => {
  await page.goto("/es");
  const cards = page.locator("#tools a");
  await expect(cards).toHaveCount(6);
  const hrefs = await cards.evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
  expect(hrefs.some((h) => h.includes("historias"))).toBe(false);
});

test("una herramienta oculta da 404", async ({ page }) => {
  const response = await page.goto("/es/facebook/descargar-historias");
  expect(response?.status()).toBe(404);
});

test("/es/x redirige a /es/x/descargar-videos", async ({ page }) => {
  await page.goto("/es/x");
  await expect(page).toHaveURL(/\/es\/x\/descargar-videos$/);
});

test("cabecera SEO de una herramienta", async ({ page }) => {
  await page.goto("/es/tiktok/descargar-videos");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/es\/tiktok\/descargar-videos$/);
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
  await page.goto("/es/tiktok/descargar-videos");
  await page.locator("header").getByRole("link", { name: "English" }).click();
  await expect(page).toHaveURL(/\/en\/tiktok\/video-downloader$/);
  await expect(page.locator("h1")).toContainText("Download TikTok videos");
});
