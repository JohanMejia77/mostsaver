import { describe, expect, test } from "bun:test";
import {
  LEGAL_PAGES,
  LOCALES,
  NETWORKS,
  TOOLS,
  findTool,
  getTool,
  legalPath,
  liveTools,
  networkHasHub,
  networkPath,
  resolveSection,
  slugFor,
  toolPath,
} from "./registry";

describe("registry", () => {
  test("hay 10 herramientas, todas live", () => {
    expect(TOOLS).toHaveLength(10);
    expect(liveTools()).toHaveLength(10);
  });

  test("TikTok, videos de Facebook y Reels de Instagram usan el servicio yt-dlp; fotos de Instagram y X siguen en Cobalt", () => {
    expect(getTool("tiktok-video").engine).toBe("ytdlp");
    expect(getTool("tiktok-photo").engine).toBe("ytdlp");
    expect(getTool("tiktok-story").engine).toBe("ytdlp");
    expect(getTool("facebook-video").engine).toBe("ytdlp");
    expect(getTool("instagram-photo").engine).toBe("cobalt");
    expect(getTool("instagram-reel").engine).toBe("ytdlp");
    expect(getTool("x-video").engine).toBe("cobalt");
  });

  test("las historias de Instagram y de Facebook y las fotos de perfil de Instagram las lee el navegador del visitante, con el botón MostSaver", () => {
    expect(getTool("instagram-story")).toMatchObject({ engine: "browser", status: "live" });
    expect(getTool("facebook-story")).toMatchObject({ engine: "browser", status: "live" });
    expect(getTool("instagram-profile")).toMatchObject({ engine: "browser", status: "live", kind: "profile" });
    expect(TOOLS.filter((t) => t.engine === "browser").map((t) => t.id)).toEqual([
      "facebook-story",
      "instagram-story",
      "instagram-profile",
    ]);
  });

  test("TikTok: videos, fotos e historias activos", () => {
    expect(liveTools("tiktok").map((t) => t.id)).toEqual(["tiktok-video", "tiktok-photo", "tiktok-story"]);
  });

  test("las tres herramientas de historias están publicadas", () => {
    const stories = TOOLS.filter((t) => t.kind === "story");
    expect(stories.map((t) => t.id).sort()).toEqual([
      "facebook-story",
      "instagram-story",
      "tiktok-story",
    ]);
    expect(stories.every((t) => t.status === "live")).toBe(true);
  });

  test("rutas localizadas", () => {
    expect(toolPath("es", getTool("tiktok-video"))).toBe(
      "/es/tiktok/descargar-videos",
    );
    expect(toolPath("en", getTool("instagram-reel"))).toBe(
      "/en/instagram/reels-downloader",
    );
    expect(toolPath("es", getTool("x-video"))).toBe("/es/x/descargar-videos");
    expect(networkPath("en", "facebook")).toBe("/en/facebook");
    expect(legalPath("es", LEGAL_PAGES[0])).toBe("/es/terminos");
    expect(legalPath("en", LEGAL_PAGES[1])).toBe("/en/privacy");
  });

  test("findTool encuentra cada herramienta live por su slug en el idioma", () => {
    expect(findTool("es", "instagram", "descargar-fotos")?.id).toBe(
      "instagram-photo",
    );
    expect(findTool("es", "tiktok", "descargar-videos")?.id).toBe("tiktok-video");
    expect(findTool("en", "tiktok", "photo-downloader")?.id).toBe("tiktok-photo");
    expect(findTool("es", "tiktok", "descargar-historias")?.id).toBe("tiktok-story");
    expect(findTool("en", "tiktok", "story-downloader")?.id).toBe("tiktok-story");
    expect(findTool("en", "instagram", "reels-downloader")?.id).toBe(
      "instagram-reel",
    );
    expect(findTool("es", "instagram", "descargar-historias")?.id).toBe("instagram-story");
    expect(findTool("en", "instagram", "story-downloader")?.id).toBe("instagram-story");
    expect(findTool("es", "facebook", "descargar-historias")?.id).toBe("facebook-story");
    expect(findTool("en", "facebook", "story-downloader")?.id).toBe("facebook-story");
    expect(findTool("es", "instagram", "descargar-foto-de-perfil")?.id).toBe("instagram-profile");
    expect(findTool("en", "instagram", "profile-picture-downloader")?.id).toBe("instagram-profile");
    expect(findTool("de", "instagram", "profile-picture-downloader")?.id).toBe("instagram-profile");
    expect(findTool("en", "instagram", "descargar-foto-de-perfil")).toBeUndefined();
    expect(findTool("es", "facebook", "story-downloader")).toBeUndefined();
    expect(findTool("en", "instagram", "descargar-fotos")).toBeUndefined();
    expect(findTool("es", "nope", "descargar-fotos")).toBeUndefined();
  });

  test("los slugs no chocan dentro de una red e idioma", () => {
    for (const locale of LOCALES) {
      for (const network of NETWORKS) {
        const slugs = TOOLS.filter((t) => t.network === network.id).map(
          (t) => slugFor(t.slug, locale),
        );
        expect(new Set(slugs).size).toBe(slugs.length);
      }
      const sections = [
        ...NETWORKS.map((n) => n.id as string),
        ...LEGAL_PAGES.map((p) => slugFor(p.slug, locale)),
      ];
      expect(new Set(sections).size).toBe(sections.length);
    }
  });

  test("hub solo con 2+ herramientas live", () => {
    expect(networkHasHub("tiktok")).toBe(true);
    expect(networkHasHub("instagram")).toBe(true);
    expect(networkHasHub("facebook")).toBe(true);
    expect(networkHasHub("x")).toBe(false);
  });

  test("resolveSection distingue red y legal", () => {
    expect(resolveSection("es", "terminos")?.type).toBe("legal");
    expect(resolveSection("en", "privacy")?.type).toBe("legal");
    expect(resolveSection("en", "tiktok")?.type).toBe("network");
    expect(resolveSection("en", "terminos")).toBeUndefined();
    expect(resolveSection("es", "nope")).toBeUndefined();
  });

  test("cada red tiene dominios y tema", () => {
    expect(NETWORKS.map((n) => n.id)).toEqual([
      "tiktok",
      "instagram",
      "facebook",
      "x",
    ]);
    for (const n of NETWORKS) {
      expect(n.hosts.length).toBeGreaterThan(0);
      expect(n.theme.ink).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  test("getTool falla con un id desconocido", () => {
    // @ts-expect-error id inexistente a propósito
    expect(() => getTool("myspace-video")).toThrow();
  });
});
