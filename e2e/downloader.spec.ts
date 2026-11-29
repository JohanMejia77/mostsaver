import { expect, type Page, test } from "@playwright/test";

const field = (page: Page) => page.getByLabel("Enlace para descargar");
const submit = (page: Page) => page.locator('#downloader button[type="submit"]');
const result = (page: Page) => page.locator('.hero-art[data-state="result"]');

test("campo y botón visibles sin desplazarse", async ({ page }) => {
  await page.goto("/es/x/descargar-videos");
  for (const locator of [field(page), submit(page)]) {
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(667);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
});

test("enlace normal → aparece un enlace de descarga", async ({ page }) => {
  await page.goto("/es/x/descargar-videos");
  await field(page).fill("https://x.com/u/status/1");
  await submit(page).click();
  const link = result(page).getByRole("link", { name: "Descargar" });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", "https://media.invalid/tunnel?id=mock");
});

test('enlace "picker" → 3 elementos, seleccionar todo y botón de audio', async ({ page }) => {
  await page.goto("/es/instagram/descargar-fotos");
  await field(page).fill("https://www.instagram.com/p/picker/");
  await submit(page).click();
  await expect(result(page).getByRole("checkbox")).toHaveCount(3);
  await expect(result(page).getByRole("button", { name: "Descargar seleccionados (3)" })).toBeVisible();
  await result(page).getByRole("button", { name: "Quitar selección" }).click();
  await expect(result(page).getByRole("button", { name: "Descargar seleccionados (0)" })).toBeVisible();
  await result(page).getByRole("button", { name: "Seleccionar todo" }).click();
  await expect(result(page).getByRole("checkbox", { checked: true })).toHaveCount(3);
  await expect(result(page).getByRole("link", { name: "Descargar audio (MP3)" })).toBeVisible();
});

test("fotos de TikTok → cada foto con su descarga y el audio completo en MP3", async ({ page }) => {
  await page.goto("/es/tiktok/descargar-fotos");
  await field(page).fill("https://www.tiktok.com/@u/photo/picker");
  await submit(page).click();
  await expect(result(page).getByRole("checkbox", { checked: true })).toHaveCount(3);
  await expect(result(page).getByRole("link", { name: /^Descargar\s?Elemento \d$/ })).toHaveCount(3);
  const audio = result(page).getByRole("link", { name: "Descargar audio (MP3)" });
  await expect(audio).toBeVisible();
  await expect(audio).toHaveAttribute("download", "mock-audio.mp3");
});

test("fotos de TikTok → por defecto, un video con el sonido: se prepara y se descarga solo", async ({ page }) => {
  const asked: string[] = [];
  await page.route("https://media.invalid/**", (route) => {
    const url = route.request().url();
    asked.push(url);
    if (url.includes("prepare=1")) {
      return route.fulfill({
        status: 200,
        headers: { "content-type": "application/x-ndjson", "access-control-allow-origin": "*" },
        body: '{"progress":0}\n{"progress":0.5}\n{"ready":true,"size":4}\n',
      });
    }
    return route.fulfill({
      status: 200,
      headers: { "content-type": "video/mp4", "content-disposition": 'attachment; filename="mock-slideshow.mp4"' },
      body: "mp4!",
    });
  });
  await page.goto("/es/tiktok/descargar-fotos");
  await field(page).fill("https://www.tiktok.com/@u/photo/picker");
  await submit(page).click();
  const video = result(page).getByRole("button", { name: "Descargar video (MP4)" });
  await expect(video).toBeVisible();
  await expect(result(page).getByText("Todas las fotos en un solo video, con el sonido completo de fondo.")).toBeVisible();
  // the video comes first and is the main action; picking photos is second
  await expect(video).toHaveClass(/btn-accent/);
  await expect(result(page).getByRole("button", { name: /Descargar seleccionados/ })).toHaveClass(/btn-glass/);
  const box = await video.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);

  const download = page.waitForEvent("download");
  await video.click();
  expect((await download).suggestedFilename()).toBe("mock-slideshow.mp4");
  await expect(page.getByRole("status").filter({ hasText: "El video está listo y la descarga ha empezado." })).toBeVisible();
  // Back to its own label: the button holds both, and names itself by the one shown.
  await expect(video).toHaveAccessibleName("Descargar video (MP4)");
  expect(asked).toEqual([
    "https://media.invalid/tunnel?id=mock-slideshow&prepare=1",
    "https://media.invalid/tunnel?id=mock-slideshow",
  ]);
});

test("una sola foto con sonido → sin casilla ni botones de selección: el video, la foto y el audio", async ({ page }) => {
  await page.goto("/es/tiktok/descargar-fotos");
  await field(page).fill("https://www.tiktok.com/@u/photo/one-photo");
  await submit(page).click();
  await expect(result(page).getByRole("button", { name: "Descargar video (MP4)" })).toBeVisible();
  await expect(result(page).getByText("La foto en un video, con el sonido completo de fondo.")).toBeVisible();
  await expect(result(page).getByRole("link", { name: /^Descargar\s?Elemento 1$/ })).toBeVisible();
  await expect(result(page).getByRole("link", { name: "Descargar audio (MP3)" })).toBeVisible();
  await expect(result(page).getByRole("checkbox")).toHaveCount(0);
  await expect(result(page).getByRole("button", { name: /seleccionados|Seleccionar todo|Quitar selección/ })).toHaveCount(0);
});

test("una sola foto en escritorio → el video y el audio al lado de la foto, sin columnas vacías", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/es/tiktok/descargar-fotos");
  await field(page).fill("https://www.tiktok.com/@u/photo/one-photo");
  await submit(page).click();
  const photo = (await result(page).getByRole("img", { name: "Elemento 1" }).boundingBox())!;
  for (const action of [
    result(page).getByRole("button", { name: "Descargar video (MP4)" }),
    result(page).getByRole("link", { name: "Descargar audio (MP3)" }),
  ]) {
    const box = (await action.boundingBox())!;
    expect(box.x).toBeGreaterThan(photo.x + photo.width);
    expect(box.y).toBeLessThan(photo.y + photo.height);
    // On one line: the column fits its widest button.
    expect(box.height).toBeLessThanOrEqual(48);
  }
});

test("fotos de TikTok → si hay demasiados videos preparándose, se dice junto al botón", async ({ page }) => {
  await page.route("https://media.invalid/**", (route) =>
    route.fulfill({
      status: 200,
      headers: { "content-type": "application/x-ndjson", "access-control-allow-origin": "*" },
      body: '{"progress":0}\n{"error":"busy"}\n',
    }),
  );
  await page.goto("/es/tiktok/descargar-fotos");
  await field(page).fill("https://www.tiktok.com/@u/photo/picker");
  await submit(page).click();
  await result(page).getByRole("button", { name: "Descargar video (MP4)" }).click();
  await expect(result(page).getByText("Ahora mismo se están preparando muchos videos.", { exact: false })).toBeVisible();
});

test("enlace de otra red → error con enlace a la herramienta correcta", async ({ page }) => {
  await page.goto("/es/x/descargar-videos");
  await field(page).fill("https://www.instagram.com/p/Cabc/");
  await submit(page).click();
  const status = page.getByRole("status").filter({ hasText: "Ese enlace es de otra red." });
  await expect(status).toBeVisible();
  await expect(status.getByRole("link", { name: "Ir a Fotos de Instagram" })).toHaveAttribute(
    "href",
    "/es/instagram/descargar-fotos",
  );
});

test("historias de TikTok → la historia se descarga, con el campo y el botón a la vista", async ({ page }) => {
  await page.goto("/es/tiktok/descargar-historias");
  for (const locator of [field(page), submit(page)]) {
    const box = await locator.boundingBox();
    expect(box!.y + box!.height).toBeLessThanOrEqual(667);
  }
  await field(page).fill("https://vt.tiktok.com/ZSstory/");
  await submit(page).click();
  await expect(result(page).getByRole("link", { name: "Descargar" })).toHaveAttribute(
    "href",
    "https://media.invalid/tunnel?id=mock",
  );
  // A story in its own tool: no note pointing elsewhere.
  await expect(page.getByRole("status").getByRole("link")).toHaveCount(0);
});

test("una historia pegada en videos de TikTok se descarga y lleva a Historias de TikTok", async ({ page }) => {
  await page.goto("/es/tiktok/descargar-videos");
  await field(page).fill("https://vt.tiktok.com/ZSstory/");
  await submit(page).click();
  await expect(result(page).getByRole("link", { name: "Descargar" })).toBeVisible();
  await expect(page.getByRole("status").getByRole("link", { name: "Ir a Historias de TikTok" })).toHaveAttribute(
    "href",
    "/es/tiktok/descargar-historias",
  );
});

const STORY_TOOL = "/es/instagram/descargar-historias";
const CDN = "https://instagram.fmad1-1.fna.fbcdn.net";
/** What the MostSaver button hands back to the tool in the fragment. */
const handOver = (data: object) => `${STORY_TOOL}#ig=${encodeURIComponent(JSON.stringify({ v: 1, ...data }))}`;
const steps = (page: Page) => page.locator('.hero-art[data-state="button"]');
// A 1 × 2 PNG: a vertical picture, as a story's.
const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAIAAAAW4yFwAAAADklEQVR4nGM4aNrCAMQADFIC9T5AMpkAAAAASUVORK5CYII=",
  "base64",
);

test("historias de Instagram → los pasos del botón MostSaver; una historia pegada pide iniciar sesión", async ({ page }) => {
  await page.goto(STORY_TOOL);
  for (const locator of [field(page), submit(page)]) {
    const box = await locator.boundingBox();
    expect(box!.y + box!.height).toBeLessThanOrEqual(667);
  }
  await expect(steps(page).getByRole("heading", { name: "Instagram pide iniciar sesión" })).toBeVisible();
  const button = steps(page).getByRole("link", { name: "MostSaver" });
  await expect(button).toHaveAttribute("href", /^javascript:void%20\(async/);
  expect(decodeURIComponent((await button.getAttribute("href"))!)).toContain(`"http://localhost:3100${STORY_TOOL}"`);
  // On a phone the button is copied into a bookmark.
  await expect(steps(page).getByText("En el teléfono: copia el código")).toBeVisible();
  await expect(steps(page).getByRole("button", { name: "Copiar código" })).toBeVisible();

  const story = "https://www.instagram.com/stories/natgeo/3489000000000000001/";
  await field(page).fill(story);
  await submit(page).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Instagram solo muestra las historias a cuentas con la sesión iniciada" }),
  ).toBeVisible();
  await expect(steps(page).getByRole("link", { name: "Abrir esta historia en Instagram" })).toHaveAttribute("href", story);
  await expect(result(page)).toHaveCount(0);
});

test("el botón MostSaver vuelve con una historia → lista para descargar del CDN, sin el fragmento", async ({ page }) => {
  await page.route(`${CDN}/**`, (route) =>
    route.fulfill({ status: 200, headers: { "content-type": "image/png" }, body: PICTURE }),
  );
  const video = `${CDN}/o1/v/t2/f2/m86/AQNstory.mp4?_nc_ht=x&oh=sig`;
  const frame = `${CDN}/v/t51.2885-15/frame_n.jpg?stp=a&oh=sig`;
  await page.goto(handOver({ u: "natgeo", i: [{ t: "video", u: video, p: frame, id: "3489000000000000001" }] }));
  const link = result(page).getByRole("link", { name: "Descargar" });
  await expect(link).toHaveAttribute("href", `${video}&dl=1`);
  await expect(result(page).getByRole("img", { name: "Miniatura: AQNstory.mp4" })).toHaveAttribute("src", frame);
  await expect(page).toHaveURL(new RegExp(`${STORY_TOOL}$`));
  await expect(field(page)).toHaveValue("https://www.instagram.com/stories/natgeo/3489000000000000001/");
  await expect(steps(page)).toHaveCount(0);
  await result(page).getByRole("button", { name: "Descargar otro" }).click();
  await expect(steps(page).getByRole("heading", { name: "Instagram pide iniciar sesión" })).toBeVisible();
});

test("el botón MostSaver vuelve sin sesión o con un enlace ajeno → lo dice y no muestra nada más", async ({ page }) => {
  await page.goto(handOver({ e: "signed_out" }));
  await expect(page.getByRole("status").filter({ hasText: "Instagram no te ve con la sesión iniciada" })).toBeVisible();
  await expect(steps(page)).toBeVisible();
  await page.goto(handOver({ u: "natgeo", i: [{ t: "video", u: "https://evil.example/a.mp4", id: "1" }] }));
  await expect(page.getByRole("status").filter({ hasText: "Instagram no respondió como esperábamos" })).toBeVisible();
  await expect(result(page)).toHaveCount(0);
});

test("una historia de Instagram pegada en Reels lleva a Historias de Instagram", async ({ page }) => {
  await page.goto("/es/instagram/descargar-reels");
  await field(page).fill("https://www.instagram.com/stories/natgeo/3489000000000000001/");
  await submit(page).click();
  const status = page.getByRole("status");
  await expect(status.filter({ hasText: "se descargan con el botón MostSaver" })).toBeVisible();
  await expect(status.getByRole("link", { name: "Ir a Historias de Instagram" })).toHaveAttribute("href", STORY_TOOL);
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
  await page.goto("/es/x/descargar-videos");
  await field(page).fill("https://x.com/u/status/1");
  await submit(page).dblclick();
  await expect(result(page).getByRole("link", { name: "Descargar" })).toBeVisible();
  expect(calls).toBe(1);
});

test("enlace caducado: doble toque en Descargar hace una sola actualización", async ({ page }) => {
  await page.clock.install();
  let calls = 0;
  await page.route("**/api/resolve", async (route) => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.continue();
  });
  await page.route("https://media.invalid/**", (route) =>
    route.fulfill({
      status: 200,
      headers: { "content-type": "video/mp4", "content-disposition": 'attachment; filename="a.mp4"' },
      body: "x",
    }),
  );
  await page.goto("/es/x/descargar-videos");
  await field(page).fill("https://x.com/u/status/1");
  await submit(page).click();
  const link = result(page).getByRole("link", { name: "Descargar" });
  await expect(link).toBeVisible();
  expect(calls).toBe(1);
  await page.clock.fastForward("09:00");
  await link.dblclick();
  await expect.poll(() => calls).toBe(2);
  await page.waitForTimeout(1200);
  expect(calls).toBe(2);
});

test("enlace caducado: si la actualización falla, se ve el aviso", async ({ page }) => {
  await page.clock.install();
  let calls = 0;
  await page.route("**/api/resolve", async (route) => {
    calls += 1;
    if (calls === 1) return route.continue();
    return route.fulfill({ status: 502, contentType: "text/html", body: "<html>Bad gateway</html>" });
  });
  await page.goto("/es/x/descargar-videos");
  await field(page).fill("https://x.com/u/status/1");
  await submit(page).click();
  const link = result(page).getByRole("link", { name: "Descargar" });
  await expect(link).toBeVisible();
  await page.clock.fastForward("09:00");
  await link.click();
  await expect(page.getByRole("status").filter({ hasText: "no responde" })).toBeVisible();
});

test("la landing lleva el enlace pegado a su herramienta y lo resuelve", async ({ page }) => {
  await page.goto("/es");
  await page.getByLabel("Pega cualquier enlace").fill("Mira https://www.instagram.com/reel/Cabc/ 🔥");
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page).toHaveURL(/\/es\/instagram\/descargar-reels$/);
  await expect(field(page)).toHaveValue("https://www.instagram.com/reel/Cabc/");
  await expect(result(page).getByRole("link", { name: "Descargar" })).toBeVisible();
});

test("un video listo muestra su miniatura con la forma del video", async ({ page }) => {
  await page.route("https://media.invalid/**", (route) =>
    route.fulfill({
      status: 200,
      headers: { "content-type": "video/webm", "access-control-allow-origin": "*" },
      path: "e2e/fixtures/preview.webm",
    }),
  );
  await page.goto("/es/x/descargar-videos");
  await field(page).fill("https://x.com/u/status/1");
  await submit(page).click();
  const thumbnail = result(page).getByRole("img", { name: "Miniatura: mock-video.mp4" });
  await expect(thumbnail).toHaveAttribute("src", /^blob:/);
  await expect(result(page).locator("video")).toHaveCount(0);
  // The fixture is 64 × 36: once the file says so, the frame morphs to its 16:9 shape.
  await expect
    .poll(async () => {
      const box = await thumbnail.boundingBox();
      return box ? Math.round((box.width / box.height) * 100) / 100 : 0;
    })
    .toBe(1.78);
  // No length, size or format under the file.
  await expect(result(page).locator("dl")).toHaveCount(0);
  const link = result(page).getByRole("link", { name: "Descargar" });
  const box = await link.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
});

test("sin miniatura disponible, el archivo se ofrece igual", async ({ page }) => {
  await page.route("https://media.invalid/**", (route) => route.abort());
  await page.goto("/es/x/descargar-videos");
  await field(page).fill("https://x.com/u/status/1");
  await submit(page).click();
  await expect(result(page).getByText("mock-video.mp4")).toBeVisible();
  await expect(result(page).getByText("Cargando la miniatura…")).toHaveCount(0);
  await expect(result(page).getByRole("img")).toHaveCount(0);
  await expect(result(page).getByRole("link", { name: "Descargar" })).toBeVisible();
});
