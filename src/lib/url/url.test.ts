import { describe, expect, test } from "bun:test";
import { classifyUrl } from "./classify";
import { extractUrl } from "./extract";
import { pickToolForUrl } from "./pick-tool";

describe("extractUrl", () => {
  test("extrae el enlace de un texto compartido", () => {
    expect(extractUrl("  Mira esto https://vm.tiktok.com/ZMabc/ 😂 ")).toBe(
      "https://vm.tiktok.com/ZMabc/",
    );
  });

  test("corta el enlace en un emoji pegado y en la puntuación final", () => {
    expect(extractUrl("https://x.com/u/status/1😂")).toBe(
      "https://x.com/u/status/1",
    );
    expect(extractUrl("(ver https://www.instagram.com/reel/Cabc/).")).toBe(
      "https://www.instagram.com/reel/Cabc/",
    );
  });

  test("devuelve el primer enlace si hay varios", () => {
    expect(
      extractUrl("https://www.tiktok.com/@u/video/1 y https://x.com/u/status/2"),
    ).toBe("https://www.tiktok.com/@u/video/1");
  });

  test("añade https a un dominio conocido", () => {
    expect(extractUrl("www.instagram.com/p/Cabc/")).toBe(
      "https://www.instagram.com/p/Cabc/",
    );
    expect(extractUrl("vm.tiktok.com/ZMabc/")).toBe(
      "https://vm.tiktok.com/ZMabc/",
    );
  });

  test("no inventa https para dominios desconocidos", () => {
    expect(extractUrl("evil.com/tiktok.com")).toBeNull();
  });

  test("sin enlace devuelve null", () => {
    expect(extractUrl("hola")).toBeNull();
    expect(extractUrl("")).toBeNull();
  });
});

describe("classifyUrl", () => {
  test.each([
    ["https://www.tiktok.com/@u/video/1", "tiktok", "video"],
    ["https://www.tiktok.com/@u/photo/1", "tiktok", "photo"],
    ["https://vm.tiktok.com/ZMabc/", "tiktok", "unknown"],
    ["https://www.instagram.com/reel/Cabc/", "instagram", "video"],
    ["https://www.instagram.com/reels/Cabc/", "instagram", "video"],
    ["https://www.instagram.com/someone/reel/Cabc/", "instagram", "video"],
    ["https://www.instagram.com/p/Cabc/", "instagram", "unknown"],
    ["https://www.instagram.com/stories/user/123/", "instagram", "story"],
    ["https://www.facebook.com/stories/123/abc/", "facebook", "story"],
    ["https://www.facebook.com/reel/123", "facebook", "video"],
    ["https://fb.watch/abc/", "facebook", "video"],
    ["https://x.com/u/status/1", "x", "video"],
    ["https://twitter.com/u/status/1", "x", "video"],
    ["https://WWW.TIKTOK.COM/@u/video/1", "tiktok", "video"],
  ])("clasifica %s", (u, network, kind) => {
    expect(classifyUrl(u)).toMatchObject({ ok: true, network, kind });
  });

  test.each([
    "http://www.tiktok.com/@u/video/1",
    "https://tiktok.com.evil.com/x",
    "https://tiktok.com@evil.com/x",
    "https://user:pass@www.tiktok.com/@u/video/1",
    "https://www.tiktok.com:8443/x",
    "https://127.0.0.1/x",
    "https://evil.com/?u=tiktok.com",
    "https://eviltiktok.com/x",
    "ftp://tiktok.com/x",
    "javascript:alert(1)",
    "",
    "no es un enlace",
  ])("rechaza %s", (u) => {
    expect(classifyUrl(u).ok).toBe(false);
  });
});

describe("pickToolForUrl", () => {
  const pick = (u: string) => {
    const c = classifyUrl(u);
    if (!c.ok) throw new Error(`no clasifica: ${u}`);
    return pickToolForUrl(c)?.id;
  };

  test("elige herramienta por tipo y red", () => {
    expect(pick("https://www.instagram.com/p/Cabc/")).toBe("instagram-photo");
    expect(pick("https://www.instagram.com/reel/Cabc/")).toBe("instagram-reel");
    expect(pick("https://fb.watch/abc/")).toBe("facebook-video");
    expect(pick("https://x.com/u/status/1")).toBe("x-video");
  });

  test("TikTok: videos y enlaces cortos a videos; las fotos, a su herramienta", () => {
    expect(pick("https://www.tiktok.com/@u/video/1")).toBe("tiktok-video");
    expect(pick("https://vm.tiktok.com/ZMabc/")).toBe("tiktok-video");
    expect(pick("https://www.tiktok.com/@u/photo/1")).toBe("tiktok-photo");
  });

  test("las historias de Instagram y de Facebook van a su herramienta", () => {
    expect(pick("https://www.instagram.com/stories/user/123/")).toBe("instagram-story");
    expect(pick("https://www.facebook.com/stories/123/abc/")).toBe("facebook-story");
    expect(pick("https://m.facebook.com/stories/123/")).toBe("facebook-story");
  });
});
