import { describe, expect, test } from "bun:test";
import type { MediaEngine, ResolveResult } from "@/lib/engines/types";
import type { EngineId, ToolId } from "@/lib/tools/types";
import { createRateLimiter } from "./rate-limit";
import { parseDisabledTools, resolveRequest } from "./resolve-request";

function stubEngines(result: ResolveResult) {
  const calls: { url: string; tool: ToolId }[] = [];
  const engine: MediaEngine = {
    async resolve({ url, tool }) {
      calls.push({ url: url.href, tool: tool.id });
      return result;
    },
  };
  // As in production, the browser engine (Instagram and Facebook stories) only says the visitor's browser has to read it.
  const browser: MediaEngine = {
    async resolve({ url, tool }) {
      calls.push({ url: url.href, tool: tool.id });
      return { status: "error", code: "login_required" };
    },
  };
  const engines: Record<EngineId, MediaEngine> = { cobalt: engine, ytdlp: engine, browser };
  return { engines, calls };
}

const video: ResolveResult = {
  status: "single",
  file: { url: "https://m/1", filename: "a.mp4", type: "video" },
};
const photo: ResolveResult = {
  status: "single",
  file: { url: "https://m/1", filename: "a.jpg", type: "photo" },
};
const photos: ResolveResult = {
  status: "picker",
  items: [
    { type: "photo", url: "https://m/1" },
    { type: "photo", url: "https://m/2" },
  ],
};
const mixed: ResolveResult = {
  status: "picker",
  items: [
    { type: "photo", url: "https://m/1" },
    { type: "video", url: "https://m/2" },
  ],
};

function run(
  body: unknown,
  result: ResolveResult = video,
  disabled: ToolId[] = [],
) {
  const { engines, calls } = stubEngines(result);
  return resolveRequest(body, { engines, disabledTools: new Set(disabled) }).then(
    (r) => ({ ...r, calls }),
  );
}

describe("createRateLimiter", () => {
  test("limita a N por ventana y se recupera", () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => now });
    expect(limiter.check("a").allowed).toBe(true);
    expect(limiter.check("a").allowed).toBe(true);
    const third = limiter.check("a");
    expect(third.allowed).toBe(false);
    expect(third.retryAfterSec).toBe(60);
    expect(limiter.check("b").allowed).toBe(true);
    now = 30_000;
    expect(limiter.check("a").retryAfterSec).toBe(30);
    now = 60_000;
    expect(limiter.check("a").allowed).toBe(true);
  });
});

describe("parseDisabledTools", () => {
  test("acepta ids válidos separados por comas e ignora el resto", () => {
    expect([...parseDisabledTools(" tiktok-video, nope ,x-video,")].sort()).toEqual([
      "tiktok-video",
      "x-video",
    ]);
    expect(parseDisabledTools(undefined).size).toBe(0);
  });
});

describe("resolveRequest", () => {
  test("cuerpo mal formado → 422 unsupported", async () => {
    for (const body of [null, "x", {}, { url: 1, tool: "tiktok-video" }, { url: "https://x.com/u/status/1", tool: "nope" }]) {
      const r = await run(body);
      expect(r.http).toBe(422);
      expect(r.result).toEqual({ status: "error", code: "unsupported" });
    }
  });

  test("historia de Instagram → 422 login_required: la lee el navegador del visitante con el botón", async () => {
    const r = await run({ url: "https://www.instagram.com/stories/u/1/", tool: "instagram-story" });
    expect(r.http).toBe(422);
    expect(r.result).toEqual({ status: "error", code: "login_required" });
    expect(r.calls).toEqual([{ url: "https://www.instagram.com/stories/u/1/", tool: "instagram-story" }]);
  });

  test("un reel pegado en historias de Instagram se descarga y lleva a Reels", async () => {
    const r = await run({ url: "https://www.instagram.com/reel/Cabc/", tool: "instagram-story" }, video);
    expect(r.http).toBe(200);
    expect(r.result).toEqual({ ...video, suggestedTool: "instagram-reel" });
    expect(r.calls).toEqual([{ url: "https://www.instagram.com/reel/Cabc/", tool: "instagram-reel" }]);
  });

  test("herramienta apagada → 503 tool_disabled", async () => {
    const r = await run({ url: "https://x.com/u/status/1", tool: "x-video" }, video, ["x-video"]);
    expect(r.http).toBe(503);
    expect(r.result).toEqual({ status: "error", code: "tool_disabled" });
    expect(r.calls).toHaveLength(0);
  });

  test("enlace inválido → 422 invalid_url sin llamar al motor", async () => {
    for (const url of ["hola", "https://evil.com/x", "http://x.com/u/status/1", "x".repeat(3000)]) {
      const r = await run({ url, tool: "x-video" });
      expect(r.http).toBe(422);
      expect(r.result).toEqual({ status: "error", code: "invalid_url" });
      expect(r.calls).toHaveLength(0);
    }
  });

  test("enlace de instagram en x-video → wrong_network + suggestedTool instagram-photo", async () => {
    const r = await run({ url: "https://www.instagram.com/p/Cabc/", tool: "x-video" });
    expect(r.http).toBe(422);
    expect(r.result).toEqual({
      status: "error",
      code: "wrong_network",
      suggestedTool: "instagram-photo",
    });
    expect(r.calls).toHaveLength(0);
  });

  test("fotos en instagram-reel → 200 con suggestedTool instagram-photo", async () => {
    const r = await run({ url: "https://www.instagram.com/p/Cabc/", tool: "instagram-reel" }, photos);
    expect(r.http).toBe(200);
    expect(r.result).toEqual({ ...photos, suggestedTool: "instagram-photo" });
  });

  test("historia de Facebook → 422 login_required: también la lee el navegador del visitante con el botón", async () => {
    const story = "https://www.facebook.com/stories/170300091126641/UzpfSVNDOjE4Mjk5NDg1MDEyODUyMzk=/?view_single=1";
    const r = await run({ url: story, tool: "facebook-story" });
    expect(r.http).toBe(422);
    expect(r.result).toEqual({ status: "error", code: "login_required" });
    expect(r.calls).toEqual([{ url: story, tool: "facebook-story" }]);
  });

  test("historia de Facebook pegada en videos → login_required y lleva a Historias de Facebook", async () => {
    const r = await run({ url: "https://m.facebook.com/stories/170300091126641/", tool: "facebook-video" });
    expect(r.result).toEqual({ status: "error", code: "login_required", suggestedTool: "facebook-story" });
    expect(r.calls).toEqual([{ url: "https://m.facebook.com/stories/170300091126641/", tool: "facebook-story" }]);
  });

  test("enlace /share/ de Facebook que resulta ser una historia → login_required y sugiere Historias de Facebook", async () => {
    const share = "https://www.facebook.com/share/1LzVayN3Yn/?mibextid=wwXIfr";
    const loginErr: ResolveResult = { status: "error", code: "login_required" };
    const inVideos = await run({ url: share, tool: "facebook-video" }, loginErr);
    expect(inVideos.http).toBe(422);
    expect(inVideos.result).toEqual({ status: "error", code: "login_required", suggestedTool: "facebook-story" });
    expect(inVideos.calls).toEqual([{ url: share, tool: "facebook-video" }]);

    const disabled = await run({ url: share, tool: "facebook-video" }, loginErr, ["facebook-story"]);
    expect(disabled.http).toBe(422);
    expect(disabled.result).toEqual({ status: "error", code: "unsupported" });

    const inStories = await run({ url: share, tool: "facebook-story" }, loginErr);
    expect(inStories.http).toBe(422);
    expect(inStories.result).toEqual({ status: "error", code: "login_required" });
  });

  test("un video de Facebook pegado en historias se descarga y lleva a Videos de Facebook", async () => {
    const r = await run({ url: "https://www.facebook.com/nba/videos/1820396745884976/", tool: "facebook-story" }, video);
    expect(r.http).toBe(200);
    expect(r.result).toEqual({ ...video, suggestedTool: "facebook-video" });
    expect(r.calls).toEqual([{ url: "https://www.facebook.com/nba/videos/1820396745884976/", tool: "facebook-video" }]);
  });

  test("fotos de TikTok → el servicio yt-dlp; un video pegado ahí sugiere la herramienta de videos", async () => {
    const r = await run({ url: "https://www.tiktok.com/@u/photo/1", tool: "tiktok-photo" }, photos);
    expect(r.http).toBe(200);
    expect(r.result).toEqual(photos);
    expect(r.calls).toEqual([{ url: "https://www.tiktok.com/@u/photo/1", tool: "tiktok-photo" }]);
    const other = await run({ url: "https://vm.tiktok.com/ZMabc/", tool: "tiktok-photo" }, video);
    expect(other.result).toEqual({ ...video, suggestedTool: "tiktok-video" });
  });

  test("un carrusel de fotos pegado en videos de TikTok se entrega y sugiere la herramienta de fotos", async () => {
    const r = await run({ url: "https://vm.tiktok.com/ZMabc/", tool: "tiktok-video" }, photos);
    expect(r.http).toBe(200);
    expect(r.result).toEqual({ ...photos, suggestedTool: "tiktok-photo" });
  });

  test("un reel en instagram-photo → 200 con suggestedTool instagram-reel", async () => {
    const r = await run({ url: "https://www.instagram.com/p/Cabc/", tool: "instagram-photo" }, video);
    expect(r.result).toEqual({ ...video, suggestedTool: "instagram-reel" });
  });

  test("contenido que coincide o carrusel mixto → sin sugerencia", async () => {
    expect((await run({ url: "https://x.com/u/status/1", tool: "x-video" })).result).toEqual(video);
    expect((await run({ url: "https://www.instagram.com/p/C/", tool: "instagram-photo" }, mixed)).result).toEqual(mixed);
    expect((await run({ url: "https://www.instagram.com/p/C/", tool: "instagram-photo" }, photo)).result).toEqual(photo);
  });

  test("una foto en x-video se entrega sin sugerencia porque X no tiene herramienta de fotos", async () => {
    const r = await run({ url: "https://x.com/u/status/1", tool: "x-video" }, photo);
    expect(r.http).toBe(200);
    expect(r.result).toEqual(photo);
  });

  test("historia de Instagram pegada en fotos → login_required y lleva a Historias de Instagram", async () => {
    const r = await run({ url: "https://www.instagram.com/stories/user/123/", tool: "instagram-photo" });
    expect(r.http).toBe(422);
    expect(r.result).toEqual({ status: "error", code: "login_required", suggestedTool: "instagram-story" });
    expect(r.calls).toEqual([{ url: "https://www.instagram.com/stories/user/123/", tool: "instagram-story" }]);
  });

  test("historia de Instagram con su herramienta apagada → unsupported en fotos, tool_disabled en la suya", async () => {
    const url = "https://www.instagram.com/stories/user/123/";
    const inPhotos = await run({ url, tool: "instagram-photo" }, video, ["instagram-story"]);
    expect(inPhotos.result).toEqual({ status: "error", code: "unsupported" });
    expect(inPhotos.calls).toHaveLength(0);
    const own = await run({ url, tool: "instagram-story" }, video, ["instagram-story"]);
    expect(own.result).toEqual({ status: "error", code: "tool_disabled" });
  });

  test("perfil de Instagram → 422 login_required: su foto la lee el navegador del visitante con el botón", async () => {
    const r = await run({ url: "https://www.instagram.com/nasa/", tool: "instagram-profile" });
    expect(r.http).toBe(422);
    expect(r.result).toEqual({ status: "error", code: "login_required" });
    expect(r.calls).toEqual([{ url: "https://www.instagram.com/nasa/", tool: "instagram-profile" }]);
  });

  test("perfil de Instagram pegado en fotos o en historias → login_required y lleva a Fotos de perfil", async () => {
    for (const tool of ["instagram-photo", "instagram-reel", "instagram-story"]) {
      const r = await run({ url: "https://www.instagram.com/nasa/?igsh=MWx0", tool });
      expect(r.http, tool).toBe(422);
      expect(r.result, tool).toEqual({ status: "error", code: "login_required", suggestedTool: "instagram-profile" });
      expect(r.calls, tool).toEqual([{ url: "https://www.instagram.com/nasa/?igsh=MWx0", tool: "instagram-profile" }]);
    }
  });

  test("una historia pegada en Fotos de perfil lleva a Historias de Instagram", async () => {
    const r = await run({ url: "https://www.instagram.com/stories/nasa/1/", tool: "instagram-profile" });
    expect(r.result).toEqual({ status: "error", code: "login_required", suggestedTool: "instagram-story" });
    expect(r.calls).toEqual([{ url: "https://www.instagram.com/stories/nasa/1/", tool: "instagram-story" }]);
  });

  test("un reel o una publicación pegados en Fotos de perfil se descargan y llevan a su herramienta", async () => {
    const reel = await run({ url: "https://www.instagram.com/reel/Cabc/", tool: "instagram-profile" }, video);
    expect(reel.result).toEqual({ ...video, suggestedTool: "instagram-reel" });
    expect(reel.calls).toEqual([{ url: "https://www.instagram.com/reel/Cabc/", tool: "instagram-reel" }]);
    const post = await run({ url: "https://www.instagram.com/p/Cabc/", tool: "instagram-profile" }, photos);
    expect(post.result).toEqual({ ...photos, suggestedTool: "instagram-photo" });
    expect(post.calls).toEqual([{ url: "https://www.instagram.com/p/Cabc/", tool: "instagram-photo" }]);
  });

  test("con Fotos de perfil apagada, un perfil pegado en fotos → unsupported", async () => {
    const r = await run({ url: "https://www.instagram.com/nasa/", tool: "instagram-photo" }, video, ["instagram-profile"]);
    expect(r.result).toEqual({ status: "error", code: "unsupported" });
    expect(r.calls).toHaveLength(0);
  });

  test("texto compartido con enlace dentro → 200 y el motor recibe el enlace limpio", async () => {
    const r = await run({ url: "Mira esto 😂 https://x.com/u/status/1 #fyp", tool: "x-video" });
    expect(r.http).toBe(200);
    expect(r.calls).toEqual([{ url: "https://x.com/u/status/1", tool: "x-video" }]);
  });

  describe("historias de TikTok: solo el motor sabe si un enlace corto es una historia", () => {
    const SHORT = "https://vt.tiktok.com/ZS9abc/";
    const videoStory: ResolveResult = { ...video, story: true };
    const photoStory: ResolveResult = { ...photo, story: true };

    test("una historia en su herramienta → el servicio yt-dlp y sin sugerencia", async () => {
      for (const result of [videoStory, photoStory, { ...photos, story: true } as ResolveResult]) {
        const r = await run({ url: SHORT, tool: "tiktok-story" }, result);
        expect(r.http).toBe(200);
        expect(r.result).toEqual(result);
      }
      expect((await run({ url: SHORT, tool: "tiktok-story" }, videoStory)).calls).toEqual([
        { url: SHORT, tool: "tiktok-video" },
      ]);
    });

    test("una historia pegada en videos o fotos se entrega y sugiere la herramienta de historias", async () => {
      const inVideos = await run({ url: SHORT, tool: "tiktok-video" }, videoStory);
      expect(inVideos.http).toBe(200);
      expect(inVideos.result).toEqual({ ...videoStory, suggestedTool: "tiktok-story" });
      const inPhotos = await run({ url: SHORT, tool: "tiktok-photo" }, photoStory);
      expect(inPhotos.result).toEqual({ ...photoStory, suggestedTool: "tiktok-story" });
    });

    test("un video o unas fotos que no son historia, pegados en historias, sugieren su herramienta", async () => {
      const notStory = await run({ url: SHORT, tool: "tiktok-story" }, { ...video, story: false });
      expect(notStory.result).toEqual({ ...video, story: false, suggestedTool: "tiktok-video" });
      const carousel = await run({ url: SHORT, tool: "tiktok-story" }, { ...photos, story: false });
      expect(carousel.result).toEqual({ ...photos, story: false, suggestedTool: "tiktok-photo" });
    });

    test("si el motor no dice si es una historia, la herramienta de historias no sugiere nada", async () => {
      expect((await run({ url: SHORT, tool: "tiktok-story" }, video)).result).toEqual(video);
    });

    test("con la herramienta de historias apagada, una historia no se entrega por otra herramienta", async () => {
      const r = await run({ url: SHORT, tool: "tiktok-video" }, videoStory, ["tiktok-story"]);
      expect(r.http).toBe(422);
      expect(r.result).toEqual({ status: "error", code: "unsupported" });
      // A post that is not a story is unaffected.
      expect((await run({ url: SHORT, tool: "tiktok-video" }, { ...video, story: false }, ["tiktok-story"])).result).toEqual({
        ...video,
        story: false,
      });
    });
  });

  test.each([
    ["private_or_gone", 422],
    ["unsupported", 422],
    ["rate_limited", 429],
    ["engine_down", 503],
  ] as const)("error del motor %s → HTTP %i", async (code, http) => {
    const r = await run({ url: "https://x.com/u/status/1", tool: "x-video" }, { status: "error", code });
    expect(r.http).toBe(http);
    expect(r.result).toEqual({ status: "error", code });
  });

  describe("Reels de Instagram en yt-dlp con respaldo automático en Cobalt", () => {
    function splitEngines(ytdlpResult: ResolveResult, cobaltResult: ResolveResult) {
      const calls: { engine: EngineId; url: string; tool: ToolId }[] = [];
      const make = (engine: EngineId, result: ResolveResult): MediaEngine => ({
        async resolve({ url, tool }) {
          calls.push({ engine, url: url.href, tool: tool.id });
          return result;
        },
      });
      const engines: Record<EngineId, MediaEngine> = {
        ytdlp: make("ytdlp", ytdlpResult),
        cobalt: make("cobalt", cobaltResult),
        browser: make("browser", { status: "error", code: "login_required" }),
      };
      return { engines, calls };
    }

    test("un Reel en instagram-reel usa yt-dlp y no toca Cobalt cuando va bien", async () => {
      const { engines, calls } = splitEngines(video, { status: "error", code: "engine_down" });
      const r = await resolveRequest(
        { url: "https://www.instagram.com/instagram/reel/Dfp2916y8mk/", tool: "instagram-reel" },
        { engines, disabledTools: new Set() },
      );
      expect(r.http).toBe(200);
      expect(r.result).toEqual(video);
      expect(calls).toEqual([
        { engine: "ytdlp", url: "https://www.instagram.com/instagram/reel/Dfp2916y8mk/", tool: "instagram-reel" },
      ]);
    });

    test("un enlace /reel/ pegado en instagram-photo pasa por yt-dlp (instagram-reel) y sugiere Reels", async () => {
      const { engines, calls } = splitEngines(video, { status: "error", code: "engine_down" });
      const r = await resolveRequest(
        { url: "https://www.instagram.com/instagram/reel/Dfpi5ubhRsN/", tool: "instagram-photo" },
        { engines, disabledTools: new Set() },
      );
      expect(r.http).toBe(200);
      expect(r.result).toEqual({ ...video, suggestedTool: "instagram-reel" });
      expect(calls).toEqual([
        { engine: "ytdlp", url: "https://www.instagram.com/instagram/reel/Dfpi5ubhRsN/", tool: "instagram-reel" },
      ]);
    });

    test("un carrusel de fotos (/p/) pegado en instagram-reel cae a Cobalt y sugiere Fotos de Instagram", async () => {
      const { engines, calls } = splitEngines({ status: "error", code: "private_or_gone" }, photos);
      const r = await resolveRequest(
        { url: "https://www.instagram.com/natgeo/p/DfqHbNEjC1H/", tool: "instagram-reel" },
        { engines, disabledTools: new Set() },
      );
      expect(r.http).toBe(200);
      expect(r.result).toEqual({ ...photos, suggestedTool: "instagram-photo" });
      expect(calls.map((c) => c.engine)).toEqual(["ytdlp", "cobalt"]);
    });

    test("si yt-dlp falla en un Reel, Cobalt actúa de respaldo; si ambos fallan conserva el error más informativo", async () => {
      const recovered = splitEngines({ status: "error", code: "engine_down" }, video);
      const ok = await resolveRequest(
        { url: "https://www.instagram.com/reel/Cabc/", tool: "instagram-reel" },
        { engines: recovered.engines, disabledTools: new Set() },
      );
      expect(ok.http).toBe(200);
      expect(ok.result).toEqual(video);

      const bothDown = splitEngines(
        { status: "error", code: "private_or_gone" },
        { status: "error", code: "engine_down" },
      );
      const failed = await resolveRequest(
        { url: "https://www.instagram.com/reel/Priv/", tool: "instagram-reel" },
        { engines: bothDown.engines, disabledTools: new Set() },
      );
      expect(failed.http).toBe(422);
      expect(failed.result).toEqual({ status: "error", code: "private_or_gone" });
    });

    test("un video /p/ pegado en instagram-photo se mejora a 1080p mediante yt-dlp (y conserva Cobalt si yt-dlp falla)", async () => {
      const video1080: ResolveResult = {
        status: "single",
        file: { url: "https://m/1080", filename: "instagram-1080.mp4", type: "video", thumb: "https://m/t.jpg" },
      };
      const up = splitEngines(video1080, video);
      const ok = await resolveRequest(
        { url: "https://www.instagram.com/p/VidPost/", tool: "instagram-photo" },
        { engines: up.engines, disabledTools: new Set() },
      );
      expect(ok.http).toBe(200);
      expect(ok.result).toEqual({ ...video1080, suggestedTool: "instagram-reel" });
      expect(up.calls.map((c) => c.engine)).toEqual(["cobalt", "ytdlp"]);

      const keepCobalt = splitEngines({ status: "error", code: "private_or_gone" }, video);
      const fallback = await resolveRequest(
        { url: "https://www.instagram.com/p/VidPost/", tool: "instagram-photo" },
        { engines: keepCobalt.engines, disabledTools: new Set() },
      );
      expect(fallback.http).toBe(200);
      expect(fallback.result).toEqual({ ...video, suggestedTool: "instagram-reel" });
    });
  });
});
