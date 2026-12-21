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

test("PWA: manifiesto localizado, íconos, cabeceras del Service Worker y metadatos Apple", async ({ page, request }) => {
  await page.goto("/es");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/es/manifest.webmanifest");
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  await expect(page.locator('meta[name="mobile-web-app-capable"]')).toHaveAttribute("content", "yes");
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute("content", "yes");
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "MostSaver");
  await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute("content", "default");
  await expect(page.locator('link[rel="apple-touch-startup-image"]')).toHaveCount(76);
  await expect(page.locator('link[rel="apple-touch-startup-image"][media*="prefers-color-scheme: light"]')).toHaveCount(38);
  await expect(page.locator('link[rel="apple-touch-startup-image"][media*="prefers-color-scheme: dark"]')).toHaveCount(38);

  for (const splash of [
    "/splash/apple-splash-1179x2556-light.png",
    "/splash/apple-splash-1179x2556-dark.png",
    "/splash/apple-splash-2556x1179-dark.png",
  ]) {
    const splashRes = await request.get(splash);
    expect(splashRes.status(), splash).toBe(200);
    expect(splashRes.headers()["content-type"], splash).toContain("image/png");
  }

  const esManifestRes = await request.get("/es/manifest.webmanifest");
  expect(esManifestRes.status()).toBe(200);
  expect(esManifestRes.headers()["content-type"]).toContain("application/manifest+json");
  const esManifest = await esManifestRes.json();
  expect(esManifest).toMatchObject({
    id: "/",
    scope: "/",
    start_url: "/es",
    name: "MostSaver",
    short_name: "MostSaver",
    lang: "es",
    dir: "ltr",
    display: "standalone",
    share_target: {
      action: "/es",
      method: "GET",
      params: { url: "share_url", text: "share_text", title: "share_title" },
    },
  });
  for (const icon of esManifest.icons) {
    const iconRes = await request.get(icon.src);
    expect(iconRes.status(), icon.src).toBe(200);
    expect(iconRes.headers()["content-type"], icon.src).toContain("image/png");
  }

  const arManifest = await (await request.get("/ar/manifest.webmanifest")).json();
  expect(arManifest.dir).toBe("rtl");
  expect(arManifest.start_url).toBe("/ar");
  expect(arManifest.id).toBe("/");

  const rootManifestRes = await request.get("/manifest.webmanifest");
  expect(rootManifestRes.status()).toBe(200);

  const swRes = await request.get("/sw.js");
  expect(swRes.status()).toBe(200);
  expect(swRes.headers()["content-type"]).toContain("application/javascript");
  expect(swRes.headers()["cache-control"]).toBe("no-cache, no-store, must-revalidate");
  expect(swRes.headers()["service-worker-allowed"]).toBe("/");

  const offlineRes = await request.get("/offline.html");
  expect(offlineRes.status()).toBe(200);

  // Service worker registers after page load.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const reg = await navigator.serviceWorker?.getRegistration("/");
        return reg?.active?.scriptURL ?? reg?.installing?.scriptURL ?? reg?.waiting?.scriptURL ?? "";
      }),
    )
    .toMatch(/\/sw\.js$/);
});

test("PWA: compartir un enlace por Web Share Target lleva directo a la herramienta y limpia la URL", async ({ page }) => {
  await page.goto("/es?share_text=" + encodeURIComponent("Mira este video https://www.tiktok.com/@autor/video/123456"));
  await expect(page).toHaveURL(/\/es\/tiktok\/descargar-videos$/);
  await expect(page.locator('.hero-art[data-state="result"]')).toBeVisible();
});

test("PWA: botón de instalación con beforeinstallprompt, guía iOS y aviso sin conexión", async ({ page }) => {
  await page.goto("/es");
  // Hidden on desktop/Android until beforeinstallprompt fires.
  await expect(page.getByRole("button", { name: "Instalar app" })).toHaveCount(0);

  // Simulate browser beforeinstallprompt event and verify prompt invocation + hide after accept.
  await page.evaluate(() => {
    const event = new Event("beforeinstallprompt", { cancelable: true }) as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: "accepted"; platform: string }>;
    };
    (window as unknown as { __prompted?: boolean }).__prompted = false;
    event.prompt = async () => {
      (window as unknown as { __prompted?: boolean }).__prompted = true;
    };
    event.userChoice = Promise.resolve({ outcome: "accepted", platform: "web" });
    window.dispatchEvent(event);
  });

  const installBtn = page.locator("header").getByRole("button", { name: "Instalar app" });
  await expect(installBtn).toBeVisible();
  await installBtn.click();
  expect(await page.evaluate(() => (window as unknown as { __prompted?: boolean }).__prompted)).toBe(true);
  await expect(installBtn).toHaveCount(0);

  // Offline banner appears when offline event fires and disappears when back online.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    window.dispatchEvent(new Event("offline"));
  });
  await expect(page.getByRole("status").filter({ hasText: "Sin conexión" })).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
    window.dispatchEvent(new Event("online"));
  });
  await expect(page.getByRole("status").filter({ hasText: "Sin conexión" })).toHaveCount(0);
});

test("PWA: en iOS abre el diálogo nativo con pasos para añadir a pantalla de inicio", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 375, height: 667 },
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    locale: "es-ES",
  });
  const page = await context.newPage();
  await page.goto("/es");

  const installBtn = page.locator("header").getByRole("button", { name: "Instalar app" });
  await expect(installBtn).toBeVisible();
  await installBtn.click();

  const dialog = page.locator("dialog.pwa-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Instalar MostSaver");
  await expect(dialog.locator("ol li")).toHaveCount(3);

  await dialog.getByRole("button", { name: "Entendido" }).click();
  await expect(dialog).toBeHidden();

  // Reopen from the mobile menu row and verify backdrop light-dismiss works.
  await page.locator("header").getByRole("button", { name: "Abrir menú" }).click();
  await page.locator("#site-menu").getByRole("button", { name: "Instalar app" }).click();
  await expect(dialog).toBeVisible();
  await page.mouse.click(4, 4);
  await expect(dialog).toBeHidden();
  await context.close();
});

test("PWA: splash screen solo aparece al abrir en modo standalone una vez por sesión", async ({ page }) => {
  // Normal browser visit: splash stays hidden and data-pwa-splash is never set.
  await page.goto("/es");
  expect(await page.evaluate(() => document.documentElement.dataset.pwaSplash ?? null)).toBeNull();
  expect(await page.locator(".pwa-splash").evaluate((el) => getComputedStyle(el).display)).toBe("none");

  // Simulate standalone cold launch on a fresh session.
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "standalone", { configurable: true, get: () => true });
  });
  await page.evaluate(() => sessionStorage.clear());
  await page.goto("/es", { waitUntil: "domcontentloaded" });

  // Session storage marks the splash as shown, and the overlay cleans up once the CSS fade ends.
  expect(await page.evaluate(() => sessionStorage.getItem("mostsaver:splash-shown"))).toBe("1");
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.pwaSplash ?? null))
    .toBeNull();
  expect(await page.locator(".pwa-splash").evaluate((el) => getComputedStyle(el).display)).toBe("none");

  // Navigating to another page in the same standalone session never re-shows the splash.
  await page.goto("/es/tiktok", { waitUntil: "domcontentloaded" });
  expect(await page.evaluate(() => document.documentElement.dataset.pwaSplash ?? null)).toBeNull();
});
