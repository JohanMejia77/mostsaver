import { expect, type Page, test } from "@playwright/test";

const field = (page: Page) => page.getByLabel("Enlace para descargar");
const submit = (page: Page) => page.locator('#downloader button[type="submit"]');
const result = (page: Page) => page.locator('.hero-art[data-state="result"]');

// The site resolves 20 links a minute per visitor, and this file pastes a few more than that in one run:
// each test is a visitor of its own. (A test that mocks /api/resolve itself keeps the shared one.)
test.beforeEach(async ({ page }, { testId }) => {
  await page.route("**/api/resolve", (route) =>
    route.continue({ headers: { ...route.request().headers(), "x-forwarded-for": testId } }),
  );
});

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
const FB_STORY_TOOL = "/es/facebook/descargar-historias";
const PROFILE_TOOL = "/es/instagram/descargar-foto-de-perfil";
const CDN = "https://instagram.fmad1-1.fna.fbcdn.net";
const FB_CDN = "https://scontent.fmad1-1.fna.fbcdn.net";
const PROFILE_CDN = "https://scontent-mad1-1.cdninstagram.com";
/**
 * What the MostSaver button hands back to the tool in the fragment; a button
 * saved before 2026-12-01 says `v: 1`, one saved before 2026-12-02 `v: 2`.
 */
const handOver = (data: object) => `${STORY_TOOL}#ig=${encodeURIComponent(JSON.stringify({ v: 3, ...data }))}`;
const fbHandOver = (data: object) => `${FB_STORY_TOOL}#fb=${encodeURIComponent(JSON.stringify({ v: 3, ...data }))}`;
const profileHandOver = (data: object) =>
  `${PROFILE_TOOL}#igp=${encodeURIComponent(JSON.stringify({ v: 3, ...data }))}`;
/** A Facebook story card's id, as its links write it. */
const FB_CARD = "UzpfSVNDOjE4Mjk5NDg1MDEyODUyMzk=";
const FB_BUCKET = "170300091126641";
const steps = (page: Page) => page.locator('.hero-art[data-state="button"]');
/** The button's explainer on screen: the phone flow on a touch screen, the computer flow elsewhere. */
const explainer = (page: Page) => page.locator(".hero video:visible");
const explainers = (page: Page) => page.locator(".hero video");
/** A story link pasted on the landing, which hands it over to the story tool. */
async function pasteOnLanding(page: Page, link: string) {
  await page.goto("/es");
  await page.getByLabel("Pega cualquier enlace").fill(link);
  await page.getByRole("button", { name: "Continuar" }).click();
}
// A 1 × 2 PNG: a vertical picture, as a story's.
const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAIAAAAW4yFwAAAADklEQVR4nGM4aNrCAMQADFIC9T5AMpkAAAAASUVORK5CYII=",
  "base64",
);

test("historias de Instagram → sin campo: el video del botón y sus pasos; una historia pegada pide iniciar sesión", async ({ page }) => {
  await page.goto(STORY_TOOL);
  // A pasted link cannot read a story: the button's explainer takes the field's place,
  // on a phone the one that shows the phone flow.
  await expect(field(page)).toHaveCount(0);
  await expect(explainers(page)).toHaveCount(2);
  await expect(explainer(page)).toHaveCount(1);
  await expect(explainer(page)).toHaveAttribute("src", "/videos/story-button/instagram-es-phone.mp4");
  await expect(explainer(page)).toHaveAttribute("poster", "/videos/story-button/instagram-es-phone.webp");
  await expect(explainer(page)).toHaveAttribute("aria-label", "Cómo se descarga");
  const top = (await explainer(page).boundingBox())!.y;
  expect(top).toBeLessThan(667);
  await expect(steps(page).getByRole("heading", { name: "Instagram pide iniciar sesión" })).toBeVisible();
  const button = steps(page).getByRole("link", { name: "MostSaver" });
  await expect(button).toHaveAttribute("href", /^javascript:void%20\(\(backs%2C%20home\)/);
  // The same button reads Facebook stories and Instagram profile pictures too, and comes back to each one's tool.
  const code = decodeURIComponent((await button.getAttribute("href"))!);
  expect(code).toContain(`"instagram-story":"http://localhost:3100${STORY_TOOL}"`);
  expect(code).toContain(`"instagram-profile":"http://localhost:3100${PROFILE_TOOL}"`);
  expect(code).toContain(`"facebook-story":"http://localhost:3100${FB_STORY_TOOL}"`);
  // On a phone the button is copied into a bookmark.
  await expect(steps(page).getByText("En el teléfono: copia el código")).toBeVisible();
  await expect(steps(page).getByRole("button", { name: "Copiar código" })).toBeVisible();

  const story = "https://www.instagram.com/stories/natgeo/3489000000000000001/";
  await pasteOnLanding(page, story);
  await expect(page).toHaveURL(new RegExp(`${STORY_TOOL}$`));
  await expect(
    page.getByRole("status").filter({ hasText: "Instagram solo muestra las historias a cuentas con la sesión iniciada" }),
  ).toBeVisible();
  await expect(steps(page).getByRole("link", { name: "Abrir esta historia en Instagram" })).toHaveAttribute("href", story);
  await expect(steps(page).getByRole("heading", { name: "Instagram pide iniciar sesión" })).toBeFocused();
  await expect(result(page)).toHaveCount(0);
});

test("historias en otros idiomas → sin campo, con los videos en inglés", async ({ page }) => {
  await page.goto("/en/instagram/story-downloader");
  await expect(page.locator('input[inputmode="url"]')).toHaveCount(0);
  await expect(explainer(page)).toHaveAttribute("src", "/videos/story-button/instagram-en-phone.mp4");
  await expect(explainer(page)).toHaveAttribute("aria-label", "How to download");
  await expect(steps(page).getByRole("heading", { name: "Instagram asks you to sign in" })).toBeVisible();
  // A language without its own videos shows the English ones.
  await page.goto("/fr/facebook/story-downloader");
  await expect(page.locator('input[inputmode="url"]')).toHaveCount(0);
  await expect(explainer(page)).toHaveAttribute("src", "/videos/story-button/facebook-en-phone.mp4");
  await expect(explainer(page)).toHaveAttribute("poster", "/videos/story-button/facebook-en-phone.webp");
});

test("fotos de perfil en otros idiomas → con sus videos en inglés", async ({ page }) => {
  for (const [lang, label] of [["en", "How to download"], ["fr", "Comment télécharger"]] as const) {
    await page.goto(`/${lang}/instagram/profile-picture-downloader`);
    await expect(explainer(page)).toHaveAttribute("src", "/videos/story-button/instagram-profile-en-phone.mp4");
    await expect(explainer(page)).toHaveAttribute("poster", "/videos/story-button/instagram-profile-en-phone.webp");
    await expect(explainer(page)).toHaveAttribute("aria-label", label);
  }
});

test.describe("en una computadora", () => {
  test.use({ isMobile: false, hasTouch: false, viewport: { width: 1280, height: 800 } });

  for (const [name, tool, video] of [
    ["historias de Instagram", STORY_TOOL, "instagram-es-desktop"],
    ["fotos de perfil de Instagram", PROFILE_TOOL, "instagram-profile-es-desktop"],
  ] as const) {
    test(`${name} → el video del flujo de escritorio, horizontal y en la primera pantalla`, async ({ page }) => {
      await page.goto(tool);
      await expect(explainer(page)).toHaveCount(1);
      await expect(explainer(page)).toHaveAttribute("src", `/videos/story-button/${video}.mp4`);
      await expect(explainer(page)).toHaveAttribute("poster", `/videos/story-button/${video}.webp`);
      const box = (await explainer(page).boundingBox())!;
      expect(box.width / box.height).toBeCloseTo(16 / 9, 1);
      expect(box.y + box.height).toBeLessThanOrEqual(800);
      await expect(steps(page).getByText("Arrástralo a la barra de marcadores")).toBeVisible();
    });
  }
});

test.describe("en Safari en teléfono", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  });

  for (const [name, tool, video] of [
    ["historias de Instagram", STORY_TOOL, "instagram-es-phone-safari"],
    ["historias de Facebook", FB_STORY_TOOL, "facebook-es-phone-safari"],
    ["fotos de perfil de Instagram", PROFILE_TOOL, "instagram-profile-es-phone-safari"],
    ["historias en otro idioma (fallback inglés)", "/fr/instagram/story-downloader", "instagram-en-phone-safari"],
  ] as const) {
    test(`${name} → detecta Safari y muestra el video de Safari para teléfono`, async ({ page }) => {
      const mp4Requests: string[] = [];
      page.on("request", (req) => {
        if (req.url().endsWith(".mp4")) mp4Requests.push(new URL(req.url()).pathname);
      });
      await page.goto(tool);
      await expect(explainer(page)).toHaveCount(1);
      await expect(explainer(page)).toHaveAttribute("src", `/videos/story-button/${video}.mp4`);
      await expect(explainer(page)).toHaveAttribute("poster", `/videos/story-button/${video}.webp`);
      // Never downloads the Chrome MP4 when Safari is detected.
      expect(mp4Requests.every((path) => path.endsWith("-safari.mp4"))).toBe(true);
    });
  }
});

test.describe("en Safari en computadora", () => {
  test.use({
    isMobile: false,
    hasTouch: false,
    viewport: { width: 1280, height: 800 },
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  });

  for (const [name, tool, video] of [
    ["historias de Instagram", STORY_TOOL, "instagram-es-desktop-safari"],
    ["historias de Facebook", FB_STORY_TOOL, "facebook-es-desktop-safari"],
    ["fotos de perfil de Instagram", PROFILE_TOOL, "instagram-profile-es-desktop-safari"],
  ] as const) {
    test(`${name} → detecta Safari y muestra el video de Safari para escritorio`, async ({ page }) => {
      const mp4Requests: string[] = [];
      page.on("request", (req) => {
        if (req.url().endsWith(".mp4")) mp4Requests.push(new URL(req.url()).pathname);
      });
      await page.goto(tool);
      await expect(explainer(page)).toHaveCount(1);
      await expect(explainer(page)).toHaveAttribute("src", `/videos/story-button/${video}.mp4`);
      await expect(explainer(page)).toHaveAttribute("poster", `/videos/story-button/${video}.webp`);
      const box = (await explainer(page).boundingBox())!;
      expect(box.width / box.height).toBeCloseTo(16 / 9, 1);
      expect(box.y).toBeLessThan(800);
      expect(mp4Requests.every((path) => path.endsWith("-safari.mp4"))).toBe(true);
    });
  }
});

test.describe("Chrome en iOS (CriOS) mantiene el video de Chrome por defecto", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
  });

  test("historias de Instagram en Chrome de iOS → video de Chrome", async ({ page }) => {
    await page.goto(STORY_TOOL);
    await expect(explainer(page)).toHaveAttribute("src", "/videos/story-button/instagram-es-phone.mp4");
  });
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
  await expect(steps(page)).toHaveCount(0);
  await expect(explainer(page)).toBeVisible();
  await result(page).getByRole("button", { name: "Descargar otro" }).click();
  await expect(steps(page).getByRole("heading", { name: "Instagram pide iniciar sesión" })).toBeFocused();
});

test("el botón MostSaver vuelve sin sesión o con un enlace ajeno → lo dice y no muestra nada más", async ({ page }) => {
  await page.goto(handOver({ e: "signed_out" }));
  await expect(page.getByRole("status").filter({ hasText: "Instagram no te ve con la sesión iniciada" })).toBeVisible();
  await expect(steps(page)).toBeVisible();
  await page.goto(handOver({ u: "natgeo", i: [{ t: "video", u: "https://evil.example/a.mp4", id: "1" }] }));
  await expect(page.getByRole("status").filter({ hasText: "Instagram no respondió como esperábamos" })).toBeVisible();
  await expect(result(page)).toHaveCount(0);
});

test("el botón MostSaver vuelve de una cuenta que la del visitante no puede ver → lo dice", async ({ page }) => {
  await page.goto(handOver({ e: "private" }));
  await expect(page.getByRole("status").filter({ hasText: "Tu cuenta no puede ver las historias de esa cuenta" })).toBeVisible();
  await expect(steps(page)).toBeVisible();
});

test("un botón guardado cuando solo traía historias públicas → pide guardarlo de nuevo, en las dos redes", async ({ page }) => {
  const outdated = "Tu marcador MostSaver es de una versión anterior";
  await page.goto(`${STORY_TOOL}#ig=${encodeURIComponent(JSON.stringify({ v: 1, e: "private" }))}`);
  await expect(page.getByRole("status").filter({ hasText: outdated })).toBeVisible();
  await expect(steps(page).getByRole("link", { name: "MostSaver" })).toBeVisible();
  await page.goto(`${FB_STORY_TOOL}#fb=${encodeURIComponent(JSON.stringify({ v: 1, e: "private" }))}`);
  await expect(page.getByRole("status").filter({ hasText: outdated })).toBeVisible();
  await expect(steps(page).getByRole("link", { name: "MostSaver" })).toBeVisible();
});

test("un botón de antes de las fotos de perfil, pulsado fuera de una historia → pide guardarlo de nuevo y lleva a Fotos de perfil", async ({ page }) => {
  await page.goto(`${STORY_TOOL}#ig=${encodeURIComponent(JSON.stringify({ v: 2, e: "not_story" }))}`);
  const status = page.getByRole("status");
  await expect(status.filter({ hasText: "Para las fotos de perfil, tu marcador es de una versión anterior" })).toBeVisible();
  await expect(status.getByRole("link", { name: "Ir a Fotos de perfil de Instagram" })).toHaveAttribute("href", PROFILE_TOOL);
  await expect(steps(page).getByRole("link", { name: "MostSaver" })).toBeVisible();
  // Today's button sends profiles to their own tool: off a story and a profile, it only asks for a story.
  await page.goto(handOver({ e: "not_story" }));
  await expect(status.filter({ hasText: "Pulsa el botón con una historia abierta en instagram.com." })).toBeVisible();
  await expect(status.filter({ hasText: "versión anterior" })).toHaveCount(0);
  await expect(status.getByRole("link")).toHaveCount(0);
});

test("una historia de Instagram pegada en Reels lleva a Historias de Instagram", async ({ page }) => {
  await page.goto("/es/instagram/descargar-reels");
  await field(page).fill("https://www.instagram.com/stories/natgeo/3489000000000000001/");
  await submit(page).click();
  const status = page.getByRole("status");
  await expect(status.filter({ hasText: "se descargan con el botón MostSaver" })).toBeVisible();
  await expect(status.getByRole("link", { name: "Ir a Historias de Instagram" })).toHaveAttribute("href", STORY_TOOL);
});

test("fotos de perfil de Instagram → sin campo: su video y los pasos del mismo botón; un perfil pegado pide iniciar sesión", async ({ page }) => {
  await page.goto(PROFILE_TOOL);
  // As on the story tools, the button's explainer takes the field's place: here, its phone flow.
  await expect(field(page)).toHaveCount(0);
  await expect(explainers(page)).toHaveCount(2);
  await expect(explainer(page)).toHaveCount(1);
  await expect(explainer(page)).toHaveAttribute("src", "/videos/story-button/instagram-profile-es-phone.mp4");
  await expect(explainer(page)).toHaveAttribute("poster", "/videos/story-button/instagram-profile-es-phone.webp");
  await expect(explainer(page)).toHaveAttribute("aria-label", "Cómo se descarga");
  expect((await explainer(page).boundingBox())!.y).toBeLessThan(667);
  await expect(steps(page).getByRole("heading", { name: "Instagram pide iniciar sesión" })).toBeVisible();
  await expect(steps(page).getByText("Instagram solo muestra los perfiles a cuentas con la sesión iniciada.")).toBeVisible();
  await expect(steps(page).getByText("Abre el perfil en instagram.com, con tu sesión iniciada.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Púlsalo en el perfil", level: 3 })).toBeVisible();
  const code = decodeURIComponent((await steps(page).getByRole("link", { name: "MostSaver" }).getAttribute("href"))!);
  expect(code).toContain(`"instagram-profile":"http://localhost:3100${PROFILE_TOOL}"`);
  expect(code).toContain(`"instagram-story":"http://localhost:3100${STORY_TOOL}"`);
  expect(code).toContain(`"facebook-story":"http://localhost:3100${FB_STORY_TOOL}"`);
  expect(code.endsWith(`, "instagram-profile");`)).toBe(true);
  await expect(steps(page).getByText("Abre el perfil en el navegador, no en la app")).toBeVisible();

  const profile = "https://www.instagram.com/nasa/";
  await pasteOnLanding(page, profile);
  await expect(page).toHaveURL(new RegExp(`${PROFILE_TOOL}$`));
  await expect(
    page.getByRole("status").filter({ hasText: "Instagram solo muestra los perfiles a cuentas con la sesión iniciada, así que" }),
  ).toBeVisible();
  await expect(steps(page).getByRole("link", { name: "Abrir este perfil en Instagram" })).toHaveAttribute("href", profile);
  await expect(steps(page).getByRole("heading", { name: "Instagram pide iniciar sesión" })).toBeFocused();
  await expect(result(page)).toHaveCount(0);
});

test("el botón vuelve con una foto de perfil → la foto grande se descarga del CDN, sin el fragmento", async ({ page }) => {
  await page.route(`${PROFILE_CDN}/**`, (route) =>
    route.fulfill({ status: 200, headers: { "content-type": "image/png" }, body: PICTURE }),
  );
  const picture = `${PROFILE_CDN}/v/t51.2885-19/487000000_1080_n.jpg?stp=dst-jpg_s1080x1080_tt6&_nc_ht=x&oh=00_sig&oe=6B126C5F`;
  await page.goto(profileHandOver({ u: "nasa", p: picture }));
  const link = result(page).getByRole("link", { name: "Descargar" });
  await expect(link).toHaveAttribute("href", `${picture}&dl=1`);
  await expect(result(page).getByRole("img", { name: "Miniatura: 487000000_1080_n.jpg" })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${PROFILE_TOOL}$`));
  await expect(steps(page)).toHaveCount(0);
  await result(page).getByRole("button", { name: "Descargar otro" }).click();
  await expect(steps(page).getByRole("heading", { name: "Instagram pide iniciar sesión" })).toBeFocused();
});

test("el botón vuelve de un perfil que no existe o con un enlace ajeno → lo dice y no muestra nada más", async ({ page }) => {
  await page.goto(profileHandOver({ e: "gone" }));
  await expect(page.getByRole("status").filter({ hasText: "Instagram no muestra ese perfil" })).toBeVisible();
  await expect(steps(page)).toBeVisible();
  await page.goto(profileHandOver({ u: "nasa", p: "https://evil.example/a.jpg" }));
  await expect(page.getByRole("status").filter({ hasText: "Vuelve a pulsar el botón en el perfil" })).toBeVisible();
  await expect(result(page)).toHaveCount(0);
  // A story hand-over is not read on the profile pictures' tool.
  await page.goto(`${PROFILE_TOOL}#ig=${encodeURIComponent(JSON.stringify({ v: 3, e: "private" }))}`);
  await expect(page.getByRole("status").filter({ hasText: "Tu cuenta no puede ver" })).toHaveCount(0);
});

test("un perfil de Instagram pegado en Fotos lleva a Fotos de perfil", async ({ page }) => {
  await page.goto("/es/instagram/descargar-fotos");
  await field(page).fill("https://www.instagram.com/nasa/");
  await submit(page).click();
  const status = page.getByRole("status");
  await expect(status.filter({ hasText: "las fotos de perfil se descargan con el botón MostSaver" })).toBeVisible();
  await expect(status.getByRole("link", { name: "Ir a Fotos de perfil de Instagram" })).toHaveAttribute("href", PROFILE_TOOL);
});

test("historias de Facebook → sin campo: su video y los pasos del mismo botón; una historia pegada pide iniciar sesión", async ({ page }) => {
  await page.goto(FB_STORY_TOOL);
  await expect(field(page)).toHaveCount(0);
  await expect(explainer(page)).toHaveAttribute("src", "/videos/story-button/facebook-es-phone.mp4");
  await expect(steps(page).getByRole("heading", { name: "Facebook pide iniciar sesión" })).toBeVisible();
  const code = decodeURIComponent((await steps(page).getByRole("link", { name: "MostSaver" }).getAttribute("href"))!);
  expect(code).toContain(`"facebook-story":"http://localhost:3100${FB_STORY_TOOL}"`);
  expect(code).toContain(`"instagram-story":"http://localhost:3100${STORY_TOOL}"`);
  expect(code.endsWith(`, "facebook-story");`)).toBe(true);
  // On a phone, Facebook's own site for phones carries no story: the hint asks for the desktop site.
  await expect(steps(page).getByText("Activa el sitio de escritorio")).toBeVisible();

  const story = `https://www.facebook.com/stories/${FB_BUCKET}/${FB_CARD}/?view_single=1&source=shared_permalink`;
  await pasteOnLanding(page, story);
  await expect(page).toHaveURL(new RegExp(`${FB_STORY_TOOL}$`));
  await expect(
    page.getByRole("status").filter({ hasText: "Facebook solo muestra las historias a cuentas con la sesión iniciada" }),
  ).toBeVisible();
  await expect(steps(page).getByRole("link", { name: "Abrir esta historia en Facebook" })).toHaveAttribute("href", story);
  await expect(result(page)).toHaveCount(0);
});

test("el botón vuelve con una historia de Facebook → el video HD se descarga del CDN, con su miniatura", async ({ page }) => {
  await page.route(`${FB_CDN}/**`, (route) =>
    route.fulfill({ status: 200, headers: { "content-type": "image/png" }, body: PICTURE }),
  );
  const video = `${FB_CDN}/o1/v/t2/f2/m366/AQMhd-story.mp4?_nc_cat=109&oh=00_sig&oe=6B126C5F`;
  const frame = `${FB_CDN}/v/t15.5256-10/thumb_n.jpg?stp=dst-jpg_tt6&oh=00_sig`;
  await page.goto(fbHandOver({ b: FB_BUCKET, i: [{ t: "video", u: video, p: frame, id: FB_CARD }] }));
  const link = result(page).getByRole("link", { name: "Descargar" });
  await expect(link).toHaveAttribute("href", `${video}&dl=1`);
  await expect(result(page).getByRole("img", { name: "Miniatura: AQMhd-story.mp4" })).toHaveAttribute("src", frame);
  await expect(page).toHaveURL(new RegExp(`${FB_STORY_TOOL}$`));
  await expect(steps(page)).toHaveCount(0);
});

test("el botón vuelve del sitio de Facebook para teléfonos → pide el sitio de escritorio", async ({ page }) => {
  await page.goto(fbHandOver({ e: "desktop_site" }));
  await expect(page.getByRole("status").filter({ hasText: "Facebook abrió su sitio para teléfonos" })).toBeVisible();
  await expect(steps(page).getByRole("heading", { name: "Facebook pide iniciar sesión" })).toBeVisible();
  // An Instagram hand-over is not read on Facebook's tool.
  await page.goto(`${FB_STORY_TOOL}#ig=${encodeURIComponent(JSON.stringify({ v: 3, e: "private" }))}`);
  await expect(page.getByRole("status").filter({ hasText: "Tu cuenta no puede ver" })).toHaveCount(0);
});

test("una historia de Facebook pegada en Videos lleva a Historias de Facebook", async ({ page }) => {
  await page.goto("/es/facebook/descargar-videos");
  await field(page).fill(`https://www.facebook.com/stories/${FB_BUCKET}/${FB_CARD}/`);
  await submit(page).click();
  const status = page.getByRole("status");
  await expect(status.filter({ hasText: "Facebook solo muestra las historias" })).toBeVisible();
  await expect(status.getByRole("link", { name: "Ir a Historias de Facebook" })).toHaveAttribute("href", FB_STORY_TOOL);
});

test("un enlace /share/ de historia de Facebook pegado en Videos lleva a Historias y conserva el enlace", async ({ page }) => {
  const share = "https://www.facebook.com/share/1storyMock/?mibextid=wwXIfr";
  await page.goto("/es/facebook/descargar-videos");
  await field(page).fill(share);
  await submit(page).click();
  const status = page.getByRole("status");
  await expect(status.filter({ hasText: "Facebook solo muestra las historias" })).toBeVisible();
  const go = status.getByRole("link", { name: "Ir a Historias de Facebook" });
  await expect(go).toHaveAttribute("href", FB_STORY_TOOL);
  await go.click();
  await expect(page).toHaveURL(new RegExp(`${FB_STORY_TOOL}$`));
  await expect(steps(page).getByRole("link", { name: "Abrir esta historia en Facebook" })).toHaveAttribute("href", share);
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
