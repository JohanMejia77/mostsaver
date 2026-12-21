import { describe, expect, test } from "bun:test";
import { getTool } from "@/lib/tools/registry";
import { createCobaltEngine } from "./cobalt";
import { getEngines } from "./index";
import { createMockEngine } from "./mock";
import type { EngineFailure, ResolveErrorCode } from "./types";

const tool = getTool("tiktok-video");
const url = new URL("https://www.tiktok.com/@u/video/1");

type FakeCall = { input: string; init: RequestInit };

function fakeFetch(
  respond: (call: FakeCall) => Response | Promise<Response>,
  calls: FakeCall[] = [],
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { input: String(input), init: init ?? {} };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

function cobalt(respond: Parameters<typeof fakeFetch>[0], calls?: FakeCall[]) {
  return createCobaltEngine({
    apiUrl: "http://cobalt:9000/",
    apiKey: "k",
    fetch: fakeFetch(respond, calls),
    timeoutMs: 50,
  });
}

describe("cobalt engine", () => {
  test("envía cabeceras y cuerpo correctos", async () => {
    const calls: FakeCall[] = [];
    await cobalt(
      () => json({ status: "tunnel", url: "https://m/t", filename: "a.mp4" }),
      calls,
    ).resolve({ url, tool });

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call.input).toBe("http://cobalt:9000/");
    expect(call.init.method).toBe("POST");
    const headers = new Headers(call.init.headers);
    expect(headers.get("authorization")).toBe("Api-Key k");
    expect(headers.get("accept")).toBe("application/json");
    expect(headers.get("content-type")).toBe("application/json");
    const body = JSON.parse(String(call.init.body));
    expect(body).toMatchObject({
      url: "https://www.tiktok.com/@u/video/1",
      alwaysProxy: true,
      filenameStyle: "basic",
      videoQuality: "max",
      tiktokFullAudio: true,
    });
  });

  test("tunnel → single con el tipo según la extensión, y portada cuando el motor la envía", async () => {
    const result = await cobalt(() =>
      json({ status: "tunnel", url: "https://m/t?id=1", filename: "a.mp4" }),
    ).resolve({ url, tool });
    expect(result).toEqual({
      status: "single",
      file: { url: "https://m/t?id=1", filename: "a.mp4", type: "video" },
    });

    const withThumb = await cobalt(() =>
      json({ status: "tunnel", url: "https://m/t?id=1", filename: "a.mp4", thumb: "https://m/t?id=2" }),
    ).resolve({ url, tool });
    expect(withThumb).toEqual({
      status: "single",
      file: { url: "https://m/t?id=1", filename: "a.mp4", type: "video", thumb: "https://m/t?id=2" },
    });

    const withPrepare = await cobalt(() =>
      json({ status: "tunnel", url: "https://m/t?id=1", filename: "fb.mp4", prepare: true }),
    ).resolve({ url, tool });
    expect(withPrepare).toEqual({
      status: "single",
      file: { url: "https://m/t?id=1", filename: "fb.mp4", type: "video", prepare: true },
    });

    const ignoredPrepare = await cobalt(() =>
      json({ status: "tunnel", url: "https://m/t?id=1", filename: "fb.mp4", prepare: false }),
    ).resolve({ url, tool });
    expect(ignoredPrepare).toEqual({
      status: "single",
      file: { url: "https://m/t?id=1", filename: "fb.mp4", type: "video" },
    });
  });

  test.each([
    ["clip.gif", "gif"],
    ["photo.jpg", "photo"],
    ["sound.mp3", "audio"],
    ["noext", "video"],
  ])("extensión de %s → %s", async (filename, type) => {
    const result = await cobalt(() =>
      json({ status: "redirect", url: "https://m/r", filename }),
    ).resolve({ url, tool });
    expect(result).toMatchObject({ status: "single", file: { type } });
  });

  test("Instagram usa descarga directa al CDN de Meta con dl=1 en redirect y picker, conservando thumb limpio", async () => {
    const calls: FakeCall[] = [];
    const igPhoto = getTool("instagram-photo");
    const photoUrl = "https://scontent-iad3-1.cdninstagram.com/v/t51/photo.jpg?oh=abc&oe=123";
    const videoUrl = "https://video-iad6-1.xx.fbcdn.net/o1/v/clip.mp4?oh=xyz";

    const picker = await cobalt(
      () =>
        json({
          status: "picker",
          picker: [
            { type: "photo", url: photoUrl },
            { type: "video", url: videoUrl, thumb: "https://m/thumb" },
          ],
        }),
      calls,
    ).resolve({ url: new URL("https://www.instagram.com/natgeo/p/DfpvJ5tl7g4/"), tool: igPhoto });

    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ alwaysProxy: false });
    expect(picker).toEqual({
      status: "picker",
      items: [
        { type: "photo", url: `${photoUrl}&dl=1`, thumb: photoUrl },
        { type: "video", url: `${videoUrl}&dl=1`, thumb: "https://m/thumb" },
      ],
    });

    const single = await cobalt(() =>
      json({ status: "redirect", url: `${videoUrl}&dl=1`, filename: "instagram-1.mp4" }),
    ).resolve({ url: new URL("https://www.instagram.com/reel/abc/"), tool: getTool("instagram-reel") });
    expect(single).toEqual({
      status: "single",
      file: { url: `${videoUrl}&dl=1`, filename: "instagram-1.mp4", type: "video" },
    });
  });

  test("picker con audio → picker + audio", async () => {
    const result = await cobalt(() =>
      json({
        status: "picker",
        audio: "https://m/audio",
        audioFilename: "sound.mp3",
        picker: [
          { type: "photo", url: "https://m/1" },
          { type: "video", url: "https://m/2", thumb: "https://m/2.jpg" },
        ],
      }),
    ).resolve({ url, tool });
    expect(result).toEqual({
      status: "picker",
      items: [
        { type: "photo", url: "https://m/1" },
        { type: "video", url: "https://m/2", thumb: "https://m/2.jpg" },
      ],
      audio: { url: "https://m/audio", filename: "sound.mp3", type: "audio" },
    });
  });

  test("picker con el video de la publicación (servicio yt-dlp) → slideshow como video", async () => {
    const result = await cobalt(() =>
      json({
        status: "picker",
        picker: [{ type: "photo", url: "https://m/1" }],
        audio: "https://m/audio",
        audioFilename: "tiktok-1-audio.mp3",
        slideshow: "https://m/ytdlp/tunnel?id=v",
        slideshowFilename: "tiktok-1.mp4",
      }),
    ).resolve({ url, tool });
    expect(result).toEqual({
      status: "picker",
      items: [{ type: "photo", url: "https://m/1" }],
      audio: { url: "https://m/audio", filename: "tiktok-1-audio.mp3", type: "audio" },
      slideshow: { url: "https://m/ytdlp/tunnel?id=v", filename: "tiktok-1.mp4", type: "video" },
    });
  });

  test("el servicio yt-dlp dice si es una historia; Cobalt no dice nada y nada se supone", async () => {
    const tunnel = { status: "tunnel", url: "https://m/ytdlp/tunnel?id=1", filename: "tiktok-1.jpg" };
    expect(await cobalt(() => json({ ...tunnel, story: true })).resolve({ url, tool })).toEqual({
      status: "single",
      file: { url: "https://m/ytdlp/tunnel?id=1", filename: "tiktok-1.jpg", type: "photo" },
      story: true,
    });
    const picker = await cobalt(() =>
      json({ status: "picker", picker: [{ type: "photo", url: "https://m/1" }], story: false }),
    ).resolve({ url, tool });
    expect(picker).toEqual({ status: "picker", items: [{ type: "photo", url: "https://m/1" }], story: false });
    for (const story of [undefined, "yes", 1]) {
      expect(await cobalt(() => json({ ...tunnel, story })).resolve({ url, tool })).not.toHaveProperty("story");
    }
  });

  test("picker sin audio no incluye audio", async () => {
    const result = await cobalt(() =>
      json({ status: "picker", picker: [{ type: "photo", url: "https://m/1" }] }),
    ).resolve({ url, tool });
    expect(result).toEqual({
      status: "picker",
      items: [{ type: "photo", url: "https://m/1" }],
    });
  });

  test.each([
    ["error.api.content.story.login_required", "login_required"],
    ["error.api.content.post.private", "private_or_gone"],
    ["error.api.content.video.unavailable", "private_or_gone"],
    ["error.api.fetch.empty", "private_or_gone"],
    ["error.api.link.unsupported", "unsupported"],
    ["error.api.service.unsupported", "unsupported"],
    ["error.api.rate_exceeded", "rate_limited"],
    ["error.api.fetch.rate", "rate_limited"],
    ["error.api.fetch.fail", "engine_down"],
    ["error.api.auth.jwt.missing", "engine_down"],
  ])("%s → %s", async (code, expected) => {
    const result = await cobalt(() =>
      json({ status: "error", error: { code } }, 400),
    ).resolve({ url, tool });
    expect(result).toEqual({
      status: "error",
      code: expected as ResolveErrorCode,
    });
  });

  test("fetch que rechaza → engine_down", async () => {
    const result = await cobalt(() => {
      throw new TypeError("connect ECONNREFUSED");
    }).resolve({ url, tool });
    expect(result).toEqual({ status: "error", code: "engine_down" });
  });

  test("respuesta HTML 502 → engine_down", async () => {
    const result = await cobalt(
      () => new Response("<html>Bad gateway</html>", { status: 502 }),
    ).resolve({ url, tool });
    expect(result).toEqual({ status: "error", code: "engine_down" });
  });

  test("estado desconocido → engine_down", async () => {
    const result = await cobalt(() =>
      json({ status: "local-processing", tunnel: [] }),
    ).resolve({ url, tool });
    expect(result).toEqual({ status: "error", code: "engine_down" });
  });

  test("tiempo agotado → engine_down", async () => {
    const started = Date.now();
    const result = await createCobaltEngine({
      apiUrl: "http://cobalt:9000/",
      apiKey: "k",
      fetch: (() => new Promise(() => {})) as unknown as typeof fetch,
      timeoutMs: 10,
    }).resolve({ url, tool });
    expect(result).toEqual({ status: "error", code: "engine_down" });
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("por qué un motor no da respuesta (avisos de error)", () => {
  async function failureOf(respond: Parameters<typeof fakeFetch>[0], timeoutMs = 50) {
    const failures: EngineFailure[] = [];
    const result = await createCobaltEngine({
      apiUrl: "http://cobalt:9000/",
      apiKey: "k",
      fetch: fakeFetch(respond),
      timeoutMs,
      onFailure: (failure) => failures.push(failure),
    }).resolve({ url, tool });
    return { result, failures };
  }

  test("caído, lento, una respuesta que no es JSON o un JSON desconocido", async () => {
    const refused = await failureOf(() => {
      throw new TypeError("connect ECONNREFUSED");
    });
    expect(refused.failures).toEqual([{ reason: "unreachable", tool: "tiktok-video" }]);
    const html = await failureOf(() => new Response("<html>Bad gateway</html>", { status: 502 }));
    expect(html.failures).toEqual([{ reason: "bad_response", status: 502, tool: "tiktok-video" }]);
    expect((await failureOf(() => json({ status: "local-processing" }))).failures).toEqual([
      { reason: "unexpected_answer", tool: "tiktok-video" },
    ]);
    expect((await failureOf(() => json({ status: "tunnel" }))).failures).toEqual([{ reason: "unexpected_answer", tool: "tiktok-video" }]);
    expect((await failureOf(() => json("ok"))).failures).toEqual([{ reason: "unexpected_answer", tool: "tiktok-video" }]);
    const slow = await failureOf(() => new Promise<Response>(() => {}), 10);
    expect(slow).toEqual({ result: { status: "error", code: "engine_down" }, failures: [{ reason: "timeout", tool: "tiktok-video" }] });
  });

  test("el código del motor cuando no pudo leer la publicación o lo limitan", async () => {
    const error = (code: unknown) => () => json({ status: "error", error: { code } }, 400);
    expect((await failureOf(error("error.api.fetch.fail"))).failures).toEqual([
      { reason: "engine_error", code: "error.api.fetch.fail", tool: "tiktok-video" },
    ]);
    expect((await failureOf(error("error.api.fetch.rate"))).failures).toEqual([
      { reason: "rate_limited", code: "error.api.fetch.rate", tool: "tiktok-video" },
    ]);
    // Never words of the answer outside Cobalt's vocabulary.
    expect((await failureOf(error("error.api.<b>https://x.com</b>"))).failures[0].code).toBe("unknown");
    expect((await failureOf(error(42))).failures).toEqual([{ reason: "engine_error", code: "unknown", tool: "tiktok-video" }]);
  });

  test("nada cuando la publicación no está o el enlace no vale, ni cuando todo va bien", async () => {
    for (const code of [
      "error.api.content.story.login_required",
      "error.api.content.post.private",
      "error.api.fetch.empty",
      "error.api.link.unsupported",
    ]) {
      expect((await failureOf(() => json({ status: "error", error: { code } }, 400))).failures, code).toEqual([]);
    }
    expect((await failureOf(() => json({ status: "picker", picker: [] }))).failures).toEqual([]);
    expect((await failureOf(() => json({ status: "tunnel", url: "https://m/t", filename: "a.mp4" }))).failures).toEqual([]);
  });

  test("getEngines dice qué motor falló, también si le falta configuración", async () => {
    const heard: [string, EngineFailure][] = [];
    const engines = getEngines({}, { onFailure: (engine, failure) => heard.push([engine, failure]) });
    await engines.cobalt.resolve({ url, tool });
    await engines.ytdlp.resolve({ url, tool });
    expect(heard).toEqual([
      ["cobalt", { reason: "not_configured", tool: "tiktok-video" }],
      ["ytdlp", { reason: "not_configured", tool: "tiktok-video" }],
    ]);
    const mock = getEngines({ MEDIA_ENGINE: "mock" }, { onFailure: (engine, failure) => heard.push([engine, failure]) });
    await mock.cobalt.resolve({ url: new URL("https://www.tiktok.com/@down/video/1"), tool });
    expect(heard).toHaveLength(2);
  });
});

describe("mock engine", () => {
  const mock = createMockEngine();
  const at = (href: string) => mock.resolve({ url: new URL(href), tool });

  test("por defecto, un video", async () => {
    expect(await at("https://www.tiktok.com/@u/video/1")).toMatchObject({
      status: "single",
      file: { type: "video", url: "https://media.invalid/tunnel?id=mock" },
    });
  });

  test("picker → tres fotos con audio", async () => {
    const result = await at("https://www.tiktok.com/@u/photo/picker");
    expect(result.status).toBe("picker");
    if (result.status !== "picker") return;
    expect(result.items).toHaveLength(3);
    expect(result.items.every((i) => i.type === "photo")).toBe(true);
    expect(result.audio?.type).toBe("audio");
    // On TikTok the photo post also comes as one video, as the yt-dlp service sends it.
    expect(result.slideshow).toEqual({
      url: "https://media.invalid/tunnel?id=mock-slideshow",
      filename: "mock-slideshow.mp4",
      type: "video",
    });
    const instagram = await at("https://www.instagram.com/p/picker/");
    expect(instagram.status === "picker" && instagram.slideshow).toBeFalsy();
  });

  test("private y down", async () => {
    expect(await at("https://www.tiktok.com/@private/video/1")).toEqual({
      status: "error",
      code: "private_or_gone",
    });
    expect(await at("https://www.tiktok.com/@down/video/1")).toEqual({
      status: "error",
      code: "engine_down",
    });
  });
});

describe("getEngines con yt-dlp", () => {
  test("YTDLP_* llama al servicio con su clave, con el formato de Cobalt", async () => {
    const original = globalThis.fetch;
    const calls: { input: string; auth: string | null }[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ input: String(input), auth: new Headers(init?.headers).get("authorization") });
      return new Response(JSON.stringify({ status: "tunnel", url: "https://m/ytdlp/tunnel?id=1", filename: "tiktok-1.mp4" }));
    }) as typeof fetch;
    try {
      const engines = getEngines({ YTDLP_API_URL: "http://ytdlp:9100/", YTDLP_API_KEY: "yk" });
      expect(await engines.ytdlp.resolve({ url, tool })).toEqual({
        status: "single",
        file: { url: "https://m/ytdlp/tunnel?id=1", filename: "tiktok-1.mp4", type: "video" },
      });
      expect(calls).toEqual([{ input: "http://ytdlp:9100/", auth: "Api-Key yk" }]);
    } finally {
      globalThis.fetch = original;
    }
  });

  test("sin YTDLP_* el motor responde engine_down", async () => {
    expect(await getEngines({}).ytdlp.resolve({ url, tool })).toEqual({ status: "error", code: "engine_down" });
  });

  test("MEDIA_ENGINE=mock también simula yt-dlp", async () => {
    expect(await getEngines({ MEDIA_ENGINE: "mock" }).ytdlp.resolve({ url, tool })).toMatchObject({ status: "single" });
  });
});

describe("audio MP3 en videos individuales", () => {
  test("tunnel/redirect con audio y audioFilename incluye audio en el resultado single", async () => {
    const engine = createCobaltEngine({
      apiUrl: "http://ytdlp:9100/",
      apiKey: "k",
      fetch: (async () =>
        json({
          status: "tunnel",
          url: "https://m/ytdlp/tunnel?id=v1",
          filename: "tiktok-1.mp4",
          audio: "https://m/ytdlp/tunnel?id=a1",
          audioFilename: "tiktok-1-audio.mp3",
        })) as unknown as typeof fetch,
    });
    expect(await engine.resolve({ url, tool })).toEqual({
      status: "single",
      file: { url: "https://m/ytdlp/tunnel?id=v1", filename: "tiktok-1.mp4", type: "video" },
      audio: { url: "https://m/ytdlp/tunnel?id=a1", filename: "tiktok-1-audio.mp3", type: "audio" },
    });
  });

  test("fetchAudio pide audio MP3 a Cobalt en paralelo para videos (como X) y lo adjunta", async () => {
    const xTool = getTool("x-video");
    const xUrl = new URL("https://x.com/user/status/12345");
    const bodies: Record<string, unknown>[] = [];
    const engine = createCobaltEngine({
      apiUrl: "http://cobalt:9000/",
      apiKey: "k",
      fetchAudio: true,
      fetch: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        bodies.push(body);
        if (body.downloadMode === "audio") {
          return json({
            status: "tunnel",
            url: "https://m/tunnel?id=x-audio",
            filename: "twitter_12345.mp3",
          });
        }
        return json({
          status: "tunnel",
          url: "https://m/tunnel?id=x-video",
          filename: "twitter_12345.mp4",
        });
      }) as typeof fetch,
    });
    const result = await engine.resolve({ url: xUrl, tool: xTool });
    expect(result).toEqual({
      status: "single",
      file: { url: "https://m/tunnel?id=x-video", filename: "twitter_12345.mp4", type: "video" },
      audio: { url: "https://m/tunnel?id=x-audio", filename: "twitter_12345.mp3", type: "audio" },
    });
    expect(bodies.some((b) => b.downloadMode === "audio" && b.audioFormat === "mp3" && b.alwaysProxy === true)).toBe(true);
  });

  test("fetchAudio ignora fallos del audio sin romper el video ni reportar error", async () => {
    const xTool = getTool("x-video");
    const xUrl = new URL("https://x.com/user/status/12345");
    const failures: EngineFailure[] = [];
    const engine = createCobaltEngine({
      apiUrl: "http://cobalt:9000/",
      apiKey: "k",
      fetchAudio: true,
      onFailure: (f) => failures.push(f),
      fetch: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (body.downloadMode === "audio") {
          return json({ status: "error", error: { code: "error.api.fetch.fail" } }, 400);
        }
        return json({
          status: "tunnel",
          url: "https://m/tunnel?id=x-video",
          filename: "twitter_12345.mp4",
        });
      }) as typeof fetch,
    });
    const result = await engine.resolve({ url: xUrl, tool: xTool });
    expect(result).toEqual({
      status: "single",
      file: { url: "https://m/tunnel?id=x-video", filename: "twitter_12345.mp4", type: "video" },
    });
    expect(failures).toEqual([]);
  });
});

describe("getEngines", () => {
  test("MEDIA_ENGINE=mock usa el mock en los motores del servidor; el del navegador sigue pidiendo el botón", async () => {
    const engines = getEngines({ MEDIA_ENGINE: "mock" });
    expect(await engines.cobalt.resolve({ url, tool })).toMatchObject({
      status: "single",
    });
    expect(await engines.browser.resolve({ url, tool })).toEqual({
      status: "error",
      code: "login_required",
    });
  });

  test("sin configuración de Cobalt responde engine_down", async () => {
    const engines = getEngines({});
    expect(await engines.cobalt.resolve({ url, tool })).toEqual({
      status: "error",
      code: "engine_down",
    });
  });

  test("las historias de Instagram y Facebook las lee el navegador del visitante: el servidor solo lo dice", async () => {
    const engines = getEngines({ COBALT_API_URL: "http://c/", COBALT_API_KEY: "k" });
    expect(Object.keys(engines).sort()).toEqual(["browser", "cobalt", "ytdlp"]);
    expect(await engines.browser.resolve({ url, tool: getTool("facebook-story") })).toEqual({
      status: "error",
      code: "login_required",
    });
  });
});
