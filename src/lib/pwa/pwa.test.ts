import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "bun:test";
import ar from "@/lib/i18n/dictionaries/ar.json";
import en from "@/lib/i18n/dictionaries/en.json";
import es from "@/lib/i18n/dictionaries/es.json";
import { isIosDevice, isStandaloneDisplay, resolveInstallCapability } from "./install";
import { buildManifest } from "./manifest";
import { extractSharedInput, parseShareFromLocation } from "./share";
import { APPLE_STARTUP_IMAGES, IOS_SPLASH_ASSETS, IOS_SPLASH_SPECS, SPLASH_INIT_SCRIPT } from "./splash";

describe("buildManifest", () => {
  test("manifiesto raíz usa inglés por defecto con id y scope en /", () => {
    const m = buildManifest(null, en);
    expect(m.id).toBe("/");
    expect(m.scope).toBe("/");
    expect(m.start_url).toBe("/");
    expect(m.name).toBe("MostSaver");
    expect(m.short_name).toBe("MostSaver");
    expect(m.lang).toBe("en");
    expect(m.dir).toBe("ltr");
    expect(m.display).toBe("standalone");
    expect(m.share_target).toEqual({
      action: "/",
      method: "GET",
      params: {
        url: "share_url",
        text: "share_text",
        title: "share_title",
      },
    });
  });

  test("manifiesto localizado apunta al idioma actual, mantiene id único y respeta RTL", () => {
    const esManifest = buildManifest("es", es);
    expect(esManifest.id).toBe("/");
    expect(esManifest.scope).toBe("/");
    expect(esManifest.start_url).toBe("/es");
    expect(esManifest.lang).toBe("es");
    expect(esManifest.dir).toBe("ltr");
    expect(esManifest.share_target?.action).toBe("/es");
    expect(esManifest.shortcuts?.map((s) => s.url)).toEqual([
      "/es/tiktok",
      "/es/instagram",
      "/es/facebook",
      "/es/x/descargar-videos",
    ]);

    const arManifest = buildManifest("ar", ar);
    expect(arManifest.id).toBe("/");
    expect(arManifest.start_url).toBe("/ar");
    expect(arManifest.lang).toBe("ar");
    expect(arManifest.dir).toBe("rtl");
  });

  test("separa íconos any y maskable en 192 y 512 px", () => {
    const m = buildManifest("en", en);
    expect(m.icons).toEqual([
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ]);
  });
});

describe("Web Share Target", () => {
  test("extrae enlaces embebidos en el texto compartido por redes sociales", () => {
    expect(
      extractSharedInput({
        title: "TikTok",
        text: "Mira este video https://vm.tiktok.com/ZM8abc123/ #fyp",
      }),
    ).toBe("https://vm.tiktok.com/ZM8abc123/");

    expect(
      extractSharedInput({
        url: "https://www.instagram.com/reel/ABC123/",
        text: "Post",
      }),
    ).toBe("https://www.instagram.com/reel/ABC123/");

    expect(extractSharedInput({ text: "solo texto sin enlace" })).toBe("solo texto sin enlace");
    expect(extractSharedInput({ url: "   ", text: "" })).toBeNull();
  });

  test("lee el enlace desde #share= (Service Worker) o ?share_* (respaldo)", () => {
    const fromHash = parseShareFromLocation(
      `#share=${encodeURIComponent("Mira https://x.com/user/status/123")}`,
      "",
    );
    expect(fromHash).toEqual({
      input: "https://x.com/user/status/123",
      hasShareParams: true,
    });

    const fromQuery = parseShareFromLocation(
      "",
      "?share_text=Video+https%3A%2F%2Fwww.tiktok.com%2F%40u%2Fvideo%2F1",
    );
    expect(fromQuery).toEqual({
      input: "https://www.tiktok.com/@u/video/1",
      hasShareParams: true,
    });

    expect(parseShareFromLocation("", "?utm_source=google")).toBeNull();
    expect(parseShareFromLocation("#tools", "")).toBeNull();
    expect(parseShareFromLocation("#share=%E0%A4%A", "")).toEqual({
      input: "",
      hasShareParams: true,
    });
  });
});

describe("detección de instalación PWA", () => {
  test("detecta modo standalone en display-mode o navigator.standalone", () => {
    expect(isStandaloneDisplay({ standaloneMedia: true, navigatorStandalone: false })).toBe(true);
    expect(isStandaloneDisplay({ standaloneMedia: false, navigatorStandalone: true })).toBe(true);
    expect(isStandaloneDisplay({ standaloneMedia: false, navigatorStandalone: false })).toBe(false);
  });

  test("detecta iPhone, iPad y iPadOS en modo escritorio", () => {
    expect(
      isIosDevice({
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15",
      }),
    ).toBe(true);
    expect(
      isIosDevice({
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
        platform: "MacIntel",
        maxTouchPoints: 5,
      }),
    ).toBe(true);
    expect(
      isIosDevice({
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
        platform: "MacIntel",
        maxTouchPoints: 0,
      }),
    ).toBe(false);
    expect(
      isIosDevice({
        userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0",
      }),
    ).toBe(false);
  });

  test("resuelve la capacidad de instalación correcta según plataforma y estado", () => {
    const android = {
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0.0.0",
      standaloneMedia: false,
      navigatorStandalone: false,
    };
    const ios = {
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1",
      standaloneMedia: false,
      navigatorStandalone: false,
    };

    expect(resolveInstallCapability(android, false)).toBe("hidden");
    expect(resolveInstallCapability(android, true)).toBe("prompt");
    expect(resolveInstallCapability({ ...android, standaloneMedia: true }, true)).toBe("hidden");
    expect(resolveInstallCapability(ios, false)).toBe("ios");
    expect(resolveInstallCapability({ ...ios, navigatorStandalone: true }, false)).toBe("hidden");
  });
});

describe("splash screen PWA", () => {
  test("cubre todos los dispositivos iOS en vertical y horizontal, claro y oscuro, y cada PNG existe en public/", () => {
    expect(IOS_SPLASH_ASSETS).toHaveLength(IOS_SPLASH_SPECS.length * 4);
    expect(APPLE_STARTUP_IMAGES).toHaveLength(IOS_SPLASH_ASSETS.length);

    const urls = new Set<string>();
    const publicDir = resolve(import.meta.dir, "../../../public");
    for (const asset of IOS_SPLASH_ASSETS) {
      urls.add(asset.url);
      expect(asset.media).toContain(`orientation: ${asset.orientation}`);
      expect(asset.media).toContain(`prefers-color-scheme: ${asset.scheme}`);
      expect(existsSync(resolve(publicDir, asset.url.slice(1))), asset.url).toBe(true);
    }
    expect(urls.size).toBe(IOS_SPLASH_ASSETS.length);
  });

  test("SPLASH_INIT_SCRIPT solo activa data-pwa-splash en modo standalone y una vez por sesión", () => {
    expect(SPLASH_INIT_SCRIPT).toContain("(display-mode: standalone)");
    expect(SPLASH_INIT_SCRIPT).toContain("navigator.standalone");
    expect(SPLASH_INIT_SCRIPT).toContain("mostsaver:splash-shown");
    expect(SPLASH_INIT_SCRIPT).toContain("pwaSplash");
  });
});
