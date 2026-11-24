import { expect, test } from "@playwright/test";

test("/ redirige según Accept-Language", async ({ request }) => {
  const es = await request.get("/", { headers: { "Accept-Language": "es-ES,es;q=0.9" }, maxRedirects: 0 });
  expect(es.status()).toBe(307);
  expect(es.headers().location).toMatch(/\/es$/);
  const fr = await request.get("/", { headers: { "Accept-Language": "fr-FR,fr;q=0.9" }, maxRedirects: 0 });
  expect(fr.headers().location).toMatch(/\/fr$/);
  // Danish is not one of the site's languages, so English is the default.
  const da = await request.get("/", { headers: { "Accept-Language": "da-DK,da;q=0.9" }, maxRedirects: 0 });
  expect(da.headers().location).toMatch(/\/en$/);
});

test("la landing enlaza las 8 herramientas live y ninguna oculta", async ({ page }) => {
  await page.goto("/es");
  const cards = page.locator("#tools a");
  await expect(cards).toHaveCount(8);
  const hrefs = await cards.evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
  // Of the story tools, TikTok's and Instagram's are published; Facebook's stays hidden.
  expect(hrefs.filter((h) => h.includes("historias")).sort()).toEqual([
    "/es/instagram/descargar-historias",
    "/es/tiktok/descargar-historias",
  ]);
  expect(hrefs).toContain("/es/tiktok/descargar-videos");
  expect(hrefs).toContain("/es/tiktok/descargar-fotos");
});

test("la portada lleva a cada red publicada, con el campo y el botón a la vista", async ({ page }) => {
  await page.goto("/es");
  const links = page.getByRole("list", { name: "O elige una red" }).getByRole("link");
  expect(await links.evaluateAll((all) => all.map((a) => a.getAttribute("href")))).toEqual([
    "/es/tiktok",
    "/es/instagram",
    "/es/facebook/descargar-videos",
    "/es/x/descargar-videos",
  ]);
  await expect(links.first()).toHaveAccessibleName("TikTok");
  for (const locator of [page.getByLabel("Pega cualquier enlace"), page.getByRole("button", { name: "Continuar" })]) {
    const box = await locator.boundingBox();
    expect(box!.y + box!.height).toBeLessThanOrEqual(667);
  }
});

test("una herramienta oculta da 404", async ({ page }) => {
  for (const path of ["/es/facebook/descargar-historias", "/en/facebook/story-downloader"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
  }
});

test("las redes con una sola herramienta redirigen a ella", async ({ page }) => {
  await page.goto("/es/x");
  await expect(page).toHaveURL(/\/es\/x\/descargar-videos$/);
  await page.goto("/es/facebook");
  await expect(page).toHaveURL(/\/es\/facebook\/descargar-videos$/);
});

test("TikTok tiene su hub con videos, fotos e historias", async ({ page }) => {
  const response = await page.goto("/es/tiktok");
  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL(/\/es\/tiktok$/);
  const hrefs = await page.locator("main a").evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
  expect(hrefs).toEqual(
    expect.arrayContaining(["/es/tiktok/descargar-videos", "/es/tiktok/descargar-fotos", "/es/tiktok/descargar-historias"]),
  );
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
  // On a phone the header shows only the globe, which opens the list of languages.
  const header = page.locator("header");
  await header.getByRole("button", { name: "Idioma: Español" }).click();
  await header.getByRole("link", { name: "English" }).click();
  await expect(page).toHaveURL(/\/en\/instagram\/reels-downloader$/);
  await expect(page.locator("h1")).toContainText("Download Instagram reels");
});
