import { expect, type Page, test } from "@playwright/test";

// Usage statistics (src/lib/stats): what the page sends to /api/stats, and
// that the server takes it (204). The test server has no Umami, so nothing is
// counted; with one, Umami would still drop these hits, as it drops every
// HeadlessChrome.

const X_TOOL = "/es/x/descargar-videos";
const STORY_TOOL = "/es/instagram/descargar-historias";
const CDN = "https://instagram.fmad1-1.fna.fbcdn.net";
const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAIAAAAW4yFwAAAADklEQVR4nGM4aNrCAMQADFIC9T5AMpkAAAAASUVORK5CYII=",
  "base64",
);

type Sent = { body: Record<string, unknown>; status?: number };

/** Every hit the page sends, with the server's answer once it comes. */
function watchStats(page: Page): Sent[] {
  const sent: Sent[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/stats")) sent.push({ body: request.postDataJSON() });
  });
  page.on("response", (response) => {
    if (!response.url().endsWith("/api/stats")) return;
    const entry = sent.find((s) => s.status === undefined);
    if (entry) entry.status = response.status();
  });
  return sent;
}

/** Playwright's browser says it is driven by a program, which the statistics leave out: here it is a visitor. */
async function asVisitor(page: Page) {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }));
}

test.beforeEach(async ({ page }, { testId }) => {
  // Each test is a visitor of its own for the rate limits.
  for (const path of ["**/api/resolve", "**/api/stats"]) {
    await page.route(path, (route) =>
      route.continue({ headers: { ...route.request().headers(), "x-forwarded-for": testId } }),
    );
  }
});

test("estadísticas: la vista, el enlace resuelto y la descarga, sin el enlace", async ({ page }) => {
  await asVisitor(page);
  const sent = watchStats(page);
  // The mock file lives on an invalid host: answered as a download, the page stays.
  await page.route("https://media.invalid/**", (route) =>
    route.fulfill({ status: 200, headers: { "content-disposition": "attachment; filename=mock.mp4" }, body: "" }),
  );
  await page.goto(X_TOOL);
  await expect.poll(() => sent.length).toBe(1);
  await page.getByLabel("Enlace para descargar").fill("https://x.com/u/status/1");
  await page.locator('#downloader button[type="submit"]').click();
  const link = page.locator('.hero-art[data-state="result"]').getByRole("link", { name: "Descargar" });
  await expect(link).toBeVisible();
  await link.click();
  await expect.poll(() => sent.filter((s) => s.status !== undefined).length).toBe(3);

  const screen = { language: "es-ES", screen: "375x667" };
  expect(sent.map((s) => s.body)).toEqual([
    { v: 1, type: "page", path: X_TOOL, ...screen },
    { v: 1, type: "event", path: X_TOOL, name: "resolve", data: { tool: "x-video", result: "ok" }, ...screen },
    { v: 1, type: "event", path: X_TOOL, name: "download", data: { tool: "x-video", file: "video" }, ...screen },
  ]);
  expect(sent.map((s) => s.status)).toEqual([204, 204, 204]);
  expect(JSON.stringify(sent)).not.toContain("x.com");
});

test("estadísticas: el botón MostSaver vuelve → la ruta sin el fragmento y cómo le fue, nada de lo que leyó", async ({ page }) => {
  await asVisitor(page);
  const sent = watchStats(page);
  await page.route(`${CDN}/**`, (route) =>
    route.fulfill({ status: 200, headers: { "content-type": "image/png" }, body: PICTURE }),
  );
  const story = { u: "natgeo", i: [{ t: "photo", u: `${CDN}/v/t51.2885-15/story_n.jpg?oh=sig`, id: "3489000000000000001" }] };
  await page.goto(`${STORY_TOOL}#ig=${encodeURIComponent(JSON.stringify({ v: 3, ...story }))}`);
  await expect.poll(() => sent.filter((s) => s.status !== undefined).length).toBe(2);

  const bodies = sent.map((s) => s.body);
  expect(bodies).toContainEqual(
    expect.objectContaining({ type: "event", path: STORY_TOOL, name: "button", data: { tool: "instagram-story", result: "ok" } }),
  );
  expect(bodies).toContainEqual(expect.objectContaining({ type: "page", path: STORY_TOOL }));
  expect(sent.map((s) => s.status)).toEqual([204, 204]);
  for (const leak of ["natgeo", "fbcdn", "#", "ig="]) expect(JSON.stringify(bodies)).not.toContain(leak);
});

test("estadísticas: una navegación dentro del sitio cuenta su página, sin decir de dónde viene", async ({ page }) => {
  await asVisitor(page);
  const sent = watchStats(page);
  await page.goto("/es/tiktok");
  await expect.poll(() => sent.length).toBe(1);
  await page.locator('main a[href="/es/tiktok/descargar-videos"]').first().click();
  await expect(page).toHaveURL(/\/es\/tiktok\/descargar-videos$/);
  await expect.poll(() => sent.filter((s) => s.status !== undefined).length).toBe(2);
  expect(sent.map((s) => s.body.path)).toEqual(["/es/tiktok", "/es/tiktok/descargar-videos"]);
  expect(sent.every((s) => !("referrer" in s.body) && s.status === 204)).toBe(true);
});

test("estadísticas: un navegador manejado por un programa no envía nada", async ({ page }) => {
  const sent = watchStats(page);
  await page.goto(X_TOOL);
  await page.waitForLoadState("load");
  await page.waitForTimeout(500);
  expect(sent).toHaveLength(0);
});
