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

test("la landing enlaza las 10 herramientas live", async ({ page }) => {
  await page.goto("/es");
  const cards = page.locator("#tools a");
  await expect(cards).toHaveCount(10);
  const hrefs = await cards.evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
  // The three story tools are published: TikTok's, Instagram's and Facebook's.
  expect(hrefs.filter((h) => h.includes("historias")).sort()).toEqual([
    "/es/facebook/descargar-historias",
    "/es/instagram/descargar-historias",
    "/es/tiktok/descargar-historias",
  ]);
  expect(hrefs).toContain("/es/tiktok/descargar-videos");
  expect(hrefs).toContain("/es/tiktok/descargar-fotos");
  expect(hrefs).toContain("/es/instagram/descargar-foto-de-perfil");
});

test("la portada lleva a cada red publicada, con el campo y el botón a la vista", async ({ page }) => {
  await page.goto("/es");
  const links = page.getByRole("list", { name: "O elige una red" }).getByRole("link");
  expect(await links.evaluateAll((all) => all.map((a) => a.getAttribute("href")))).toEqual([
    "/es/tiktok",
    "/es/instagram",
    "/es/facebook",
    "/es/x/descargar-videos",
  ]);
  await expect(links.first()).toHaveAccessibleName("TikTok");
  for (const locator of [page.getByLabel("Pega cualquier enlace"), page.getByRole("button", { name: "Continuar" })]) {
    const box = await locator.boundingBox();
    expect(box!.y + box!.height).toBeLessThanOrEqual(667);
  }
});

test("una herramienta que no existe da 404", async ({ page }) => {
  for (const path of ["/es/facebook/descargar-fotos", "/en/x/story-downloader", "/es/facebook/story-downloader"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
  }
});

test("las redes con una sola herramienta redirigen a ella", async ({ page }) => {
  await page.goto("/es/x");
  await expect(page).toHaveURL(/\/es\/x\/descargar-videos$/);
});

test("Facebook tiene su hub con videos e historias", async ({ page }) => {
  const response = await page.goto("/es/facebook");
  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL(/\/es\/facebook$/);
  const hrefs = await page.locator("main a").evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
  expect(hrefs).toEqual(expect.arrayContaining(["/es/facebook/descargar-videos", "/es/facebook/descargar-historias"]));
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

test("el modo oscuro sigue automáticamente a prefers-color-scheme", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/es");
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute("content", "light dark");
  await expect(page.locator('meta[name="theme-color"][media="(prefers-color-scheme: light)"]')).toHaveAttribute(
    "content",
    "#fcf8ff",
  );
  await expect(page.locator('meta[name="theme-color"][media="(prefers-color-scheme: dark)"]')).toHaveAttribute(
    "content",
    "#12101f",
  );

  const lightHome = await page.evaluate(() => ({
    bg: getComputedStyle(document.body).backgroundColor,
    ink: getComputedStyle(document.body).color,
    gradient: getComputedStyle(document.querySelector(".t-gradient")!).backgroundImage,
  }));
  expect(lightHome.bg).toBe("rgb(252, 248, 255)");
  expect(lightHome.ink).toBe("rgb(27, 24, 49)");

  await page.emulateMedia({ colorScheme: "dark" });
  const darkHome = await page.evaluate(() => ({
    bg: getComputedStyle(document.body).backgroundColor,
    ink: getComputedStyle(document.body).color,
    gradient: getComputedStyle(document.querySelector(".t-gradient")!).backgroundImage,
  }));
  expect(darkHome.bg).toBe("rgb(18, 16, 31)");
  expect(darkHome.ink).toBe("rgb(236, 232, 255)");
  expect(darkHome.gradient).not.toBe(lightHome.gradient);

  await page.goto("/es/x/descargar-videos");
  const darkXAccent = await page.locator(".text-accent-fg").first().evaluate((el) => getComputedStyle(el).color);
  await page.emulateMedia({ colorScheme: "light" });
  const lightXAccent = await page.locator(".text-accent-fg").first().evaluate((el) => getComputedStyle(el).color);
  expect(lightXAccent).toBe("rgb(47, 51, 54)");
  expect(darkXAccent).not.toBe(lightXAccent);
});

test("el botón de tema cambia el modo, persiste al recargar y vuelve al sistema", async ({ page }) => {
  // Start with OS light: button offers switching to dark mode.
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/es");
  const toDark = page.getByRole("button", { name: "Cambiar a modo oscuro" });
  await expect(toDark).toBeVisible();
  await toDark.click();

  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute("content", "dark");
  expect(await page.evaluate(() => localStorage.getItem("color-scheme"))).toBe("dark");
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(18, 16, 31)");
  const toLight = page.getByRole("button", { name: "Cambiar a modo claro" });
  await expect(toLight).toBeVisible();

  // Persists across reload with no flash back to light.
  await page.reload();
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute("content", "dark");
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(18, 16, 31)");

  // Switching back to the OS preference clears storage and restores "light dark".
  await toLight.click();
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute("content", "light dark");
  expect(await page.evaluate(() => localStorage.getItem("color-scheme"))).toBeNull();
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(252, 248, 255)");

  // With OS dark, clicking pins light mode and overrides prefers-color-scheme.
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(toLight).toBeVisible();
  await toLight.click();
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute("content", "light");
  expect(await page.evaluate(() => localStorage.getItem("color-scheme"))).toBe("light");
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(252, 248, 255)");
});

test("el degradado de los botones se anima suavemente y respeta prefers-reduced-motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/es/instagram/descargar-reels");

  const cta = page.locator("#downloader button[type='submit']");
  const active = await cta.evaluate((el) => {
    const before = getComputedStyle(el, "::before");
    const after = getComputedStyle(el, "::after");
    return {
      overflow: getComputedStyle(el).overflow,
      beforeContent: before.content,
      beforeBg: before.backgroundImage,
      beforeAnim: before.animationName,
      beforeState: before.animationPlayState,
      afterContent: after.content,
    };
  });
  expect(active.overflow).toBe("clip");
  expect(active.beforeContent).toBe('""');
  expect(active.beforeBg).toContain("linear-gradient(");
  expect(active.beforeAnim).toBe("btn-accent-flow");
  expect(active.beforeState).toBe("running");
  expect(active.afterContent).toBe('""');

  // Decorative .btn-accent badges (without .btn) stay static.
  const decorative = await page.locator("#how .btn-accent").first().evaluate((el) => ({
    beforeContent: getComputedStyle(el, "::before").content,
    beforeAnim: getComputedStyle(el, "::before").animationName,
  }));
  expect(decorative.beforeContent).toBe("none");
  expect(decorative.beforeAnim).toBe("none");

  // Under prefers-reduced-motion: reduce, buttons fall back cleanly to the static gradient.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const reduced = await cta.evaluate((el) => ({
    bg: getComputedStyle(el).backgroundImage,
    beforeContent: getComputedStyle(el, "::before").content,
    beforeAnim: getComputedStyle(el, "::before").animationName,
  }));
  expect(reduced.bg).toContain("linear-gradient(");
  expect(reduced.beforeContent).toBe("none");
  expect(reduced.beforeAnim).toBe("none");
});

test("el degradado de los fondos se anima suavemente y respeta prefers-reduced-motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/es/instagram/descargar-historias");

  const inspectBg = (locator: ReturnType<typeof page.locator>) =>
    locator.evaluate((el) => {
      const style = getComputedStyle(el);
      const before = getComputedStyle(el, "::before");
      const after = getComputedStyle(el, "::after");
      return {
        overflow: style.overflow,
        isolation: style.isolation,
        bg: style.backgroundImage,
        beforeContent: before.content,
        beforeBg: before.backgroundImage,
        beforeAnim: before.animationName,
        beforeState: before.animationPlayState,
        afterContent: after.content,
        afterBg: after.backgroundImage,
        afterAnim: after.animationName,
        afterState: after.animationPlayState,
      };
    });

  const heroBg = page.locator(".hero__bg");
  const panelBg = page.locator('.hero-art[data-state="button"].ground-bg');
  const howBg = page.locator("#how .mo-pc__visual--lit.ground-bg").first();

  for (const target of [heroBg, panelBg, howBg]) {
    const active = await inspectBg(target);
    expect(active.overflow).toBe("clip");
    expect(active.bg).toContain("linear-gradient(");
    expect(active.bg).not.toContain("radial-gradient(");
    expect(active.beforeContent).toBe('""');
    expect(active.beforeBg).toContain("radial-gradient(");
    expect(active.beforeAnim).toBe("bg-glow-a");
    expect(active.beforeState).toBe("running");
    expect(active.afterContent).toBe('""');
    expect(active.afterBg).toContain("radial-gradient(");
    expect(active.afterAnim).toBe("bg-glow-b");
    expect(active.afterState).toBe("running");
  }
  expect((await inspectBg(panelBg)).isolation).toBe("isolate");
  expect((await inspectBg(howBg)).isolation).toBe("isolate");

  // Under prefers-reduced-motion: reduce, backgrounds fall back cleanly to static glows.
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const target of [heroBg, panelBg, howBg]) {
    const reduced = await inspectBg(target);
    expect(reduced.bg).toContain("radial-gradient(");
    expect(reduced.bg).toContain("linear-gradient(");
    expect(reduced.beforeContent).toBe("none");
    expect(reduced.beforeAnim).toBe("none");
    expect(reduced.afterContent).toBe("none");
    expect(reduced.afterAnim).toBe("none");
  }

  // With html[data-motion="off"], backgrounds also stay static.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => document.documentElement.setAttribute("data-motion", "off"));
  for (const target of [heroBg, panelBg, howBg]) {
    const off = await inspectBg(target);
    expect(off.bg).toContain("radial-gradient(");
    expect(off.beforeContent).toBe("none");
    expect(off.afterContent).toBe("none");
  }
});

test("el pie de página muestra el crédito de desarrollo localizado", async ({ page }) => {
  await page.goto("/es");
  await expect(page.locator("footer")).toContainText("Desarrollado por Johan Mejia desde Colombia 🇨🇴");
  await page.goto("/en");
  await expect(page.locator("footer")).toContainText("Developed by Johan Mejia in Colombia 🇨🇴");
});
