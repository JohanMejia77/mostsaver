import { expect, type Page, test } from "@playwright/test";

const field = (page: Page) => page.getByLabel("Enlace para descargar");
const submit = (page: Page) => page.locator('#downloader button[type="submit"]');
const result = (page: Page) => page.locator('.hero-art[data-state="result"]');

test("campo y botón visibles sin desplazarse", async ({ page }) => {
  await page.goto("/es/tiktok/descargar-videos");
  for (const locator of [field(page), submit(page)]) {
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(667);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
});

test("enlace normal → aparece un enlace de descarga", async ({ page }) => {
  await page.goto("/es/tiktok/descargar-videos");
  await field(page).fill("https://www.tiktok.com/@u/video/1");
  await submit(page).click();
  const link = result(page).getByRole("link", { name: "Descargar" });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", "https://media.invalid/tunnel?id=mock");
});

test('enlace "picker" → 3 elementos, seleccionar todo y botón de audio', async ({ page }) => {
  await page.goto("/es/tiktok/descargar-fotos");
  await field(page).fill("https://www.tiktok.com/@u/photo/picker");
  await submit(page).click();
  await expect(result(page).getByRole("checkbox")).toHaveCount(3);
  await expect(result(page).getByRole("button", { name: "Descargar seleccionados (3)" })).toBeVisible();
  await result(page).getByRole("button", { name: "Quitar selección" }).click();
  await expect(result(page).getByRole("button", { name: "Descargar seleccionados (0)" })).toBeVisible();
  await result(page).getByRole("button", { name: "Seleccionar todo" }).click();
  await expect(result(page).getByRole("checkbox", { checked: true })).toHaveCount(3);
  await expect(result(page).getByRole("link", { name: "Descargar audio (MP3)" })).toBeVisible();
});

test("enlace de otra red → error con enlace a la herramienta correcta", async ({ page }) => {
  await page.goto("/es/tiktok/descargar-videos");
  await field(page).fill("https://www.instagram.com/p/Cabc/");
  await submit(page).click();
  const status = page.getByRole("status").filter({ hasText: "Ese enlace es de otra red." });
  await expect(status).toBeVisible();
  await expect(status.getByRole("link", { name: "Ir a Fotos de Instagram" })).toHaveAttribute(
    "href",
    "/es/instagram/descargar-fotos",
  );
});

test('enlace "private" → mensaje de contenido privado o eliminado', async ({ page }) => {
  await page.goto("/es/x/descargar-videos");
  await field(page).fill("https://x.com/private/status/1");
  await submit(page).click();
  await expect(page.getByRole("status").filter({ hasText: "Puede ser privado" })).toBeVisible();
  await expect(result(page)).toHaveCount(0);
});

test("doble toque en Descargar hace una sola petición", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/resolve", async (route) => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.continue();
  });
  await page.goto("/es/tiktok/descargar-videos");
  await field(page).fill("https://www.tiktok.com/@u/video/1");
  await submit(page).dblclick();
  await expect(result(page).getByRole("link", { name: "Descargar" })).toBeVisible();
  expect(calls).toBe(1);
});

test("la landing lleva el enlace pegado a su herramienta y lo resuelve", async ({ page }) => {
  await page.goto("/es");
  await page.getByLabel("Pega cualquier enlace").fill("Mira https://www.instagram.com/reel/Cabc/ 🔥");
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page).toHaveURL(/\/es\/instagram\/descargar-reels$/);
  await expect(field(page)).toHaveValue("https://www.instagram.com/reel/Cabc/");
  await expect(result(page).getByRole("link", { name: "Descargar" })).toBeVisible();
});
