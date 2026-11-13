import { defineConfig } from "@playwright/test";

const PORT = 3100;

/** End-to-end checks on a phone-sized screen, against the offline mock engine. */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  reporter: "list",
  timeout: 30_000,
  use: {
    baseURL: `http://localhost:${PORT}`,
    browserName: "chromium",
    viewport: { width: 375, height: 667 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    locale: "es-ES",
  },
  webServer: {
    command: `bun run build && bun run start -p ${PORT}`,
    url: `http://localhost:${PORT}/en`,
    env: { MEDIA_ENGINE: "mock" },
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
  },
});
