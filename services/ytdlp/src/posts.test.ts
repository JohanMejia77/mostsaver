import { describe, expect, test } from "bun:test";
import { MAX_PHOTOS, followShortLink, parsePhotoPost, photoPostOf, postPageUrl, readPhotoPost } from "./posts";

const ID = "7704774145829063967";
const CDN = "https://p16-common-sign.tiktokcdn.com/tos-maliva-i-photomode-us";
const CDN_B = "https://p19-common-sign.tiktokcdn.com/tos-maliva-i-photomode-us";
const SOUND = "https://v77.tiktokcdn.com/abc/6b00f36e/video/tos/sound/?a=1233&mime_type=audio_mpeg";

const image = (...urlList: string[]) => ({ imageURL: { urlList }, imageWidth: 1080, imageHeight: 1920 });

const item = (over: Record<string, unknown> = {}) => ({
  id: ID,
  imagePost: {
    images: [
      image(`${CDN}/a~tplv-photomode-image.jpeg?x-signature=1`, `${CDN_B}/a~tplv-photomode-image.jpeg?x-signature=2`),
      image(`${CDN}/b~tplv-photomode-image.webp?x-signature=3`, `${CDN_B}/b~tplv-photomode-image.jpeg?x-signature=4`),
    ],
  },
  music: { id: "1", title: "original sound", playUrl: SOUND, duration: 28 },
  video: { playAddr: "", duration: 0 },
  ...over,
});

/** A post page as TikTok serves it: the data inside a JSON script, with its slashes escaped. */
function page(detail: unknown): string {
  const json = JSON.stringify({ __DEFAULT_SCOPE__: { "webapp.app-context": {}, "webapp.video-detail": detail } }).replaceAll(
    "/",
    "\\u002F",
  );
  return `<!DOCTYPE html><html><head></head><body><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${json}</script></body></html>`;
}
const post = (over: Record<string, unknown> = {}) => page({ statusCode: 0, itemInfo: { itemStruct: item(over) } });

const CHALLENGE_PAGE =
  '<!DOCTYPE html><html><head></head><body>Please wait... <p id="wci" class="_wafchallengeid"></p><p id="cs" class="eyJ2Ijp7fX0"></p></body></html>';

describe("photoPostOf", () => {
  test("el usuario y el id de una publicación de fotos", () => {
    expect(photoPostOf(`https://www.tiktok.com/@tiktok/photo/${ID}`)).toEqual({ user: "tiktok", id: ID });
    expect(photoPostOf(`https://www.tiktok.com/@some.one_2/photo/${ID}/?is_from_webapp=1`)).toEqual({
      user: "some.one_2",
      id: ID,
    });
    expect(photoPostOf(`https://tiktok.com/@u/photo/1`)).toEqual({ user: "u", id: "1" });
  });

  test("nada que no sea una publicación de fotos de TikTok", () => {
    for (const link of [
      `https://www.tiktok.com/@u/video/${ID}`,
      "https://vm.tiktok.com/ZMabc/",
      `http://www.tiktok.com/@u/photo/${ID}`,
      `https://www.tiktok.com/@u/photo/abc`,
      `https://www.tiktok.com/@u/photo/${ID}/extra`,
      `https://www.tiktok.com/@u/photo/${ID}@evil.com`,
      `https://evil.com/@u/photo/${ID}`,
      "",
    ]) {
      expect(photoPostOf(link), link).toBeNull();
    }
  });

  test("los datos se piden en la dirección /video/ de la publicación", () => {
    expect(postPageUrl({ user: "tiktok", id: ID })).toBe(`https://www.tiktok.com/@tiktok/video/${ID}`);
  });
});

describe("parsePhotoPost", () => {
  test("las fotos en orden, en JPEG cuando TikTok lo ofrece, y el sonido completo", () => {
    expect(parsePhotoPost(post(), ID)).toEqual({
      ok: true,
      post: {
        id: ID,
        photos: [
          { url: `${CDN}/a~tplv-photomode-image.jpeg?x-signature=1`, ext: "jpg" },
          { url: `${CDN_B}/b~tplv-photomode-image.jpeg?x-signature=4`, ext: "jpg" },
        ],
        audio: SOUND,
      },
    });
  });

  test("solo URLs de los servidores de archivos de TikTok", () => {
    const read = parsePhotoPost(
      post({ imagePost: { images: [image("https://evil.example/a.jpeg", `${CDN_B}/a.jpeg?x=1`)] } }),
      ID,
    );
    expect(read).toMatchObject({ ok: true, post: { photos: [{ url: `${CDN_B}/a.jpeg?x=1` }] } });
  });

  test("sin JPEG, la primera copia con su propia extensión", () => {
    const read = parsePhotoPost(post({ imagePost: { images: [image(`${CDN}/a~tplv-photomode-image.webp?x=1`)] } }), ID);
    expect(read).toMatchObject({ ok: true, post: { photos: [{ ext: "webp" }] } });
  });

  test("todas o ninguna: una foto sin copia válida hace fallar la publicación", () => {
    const read = parsePhotoPost(
      post({ imagePost: { images: [image(`${CDN}/a.jpeg`), image("https://evil.example/b.jpeg")] } }),
      ID,
    );
    expect(read).toEqual({ ok: false, code: "error.api.fetch.empty", reason: "photo off cdn" });
  });

  test("sin sonido, o con un sonido fuera de TikTok, la publicación llega sin audio", () => {
    for (const music of [{ id: "0", playUrl: "" }, { playUrl: "https://evil.example/a.mp3" }, undefined]) {
      const read = parsePhotoPost(post({ music }), ID);
      expect(read.ok).toBe(true);
      expect(read.ok && read.post.audio).toBeFalsy();
    }
  });

  test("la página de espera de TikTok → rate, y nunca se intenta resolver", () => {
    expect(parsePhotoPost(CHALLENGE_PAGE, ID)).toEqual({ ok: false, code: "error.api.fetch.rate", reason: "challenge" });
  });

  test("una página sin datos → fetch.fail", () => {
    expect(parsePhotoPost("<html><body>hola</body></html>", ID)).toEqual({
      ok: false,
      code: "error.api.fetch.fail",
      reason: "no post data",
    });
    expect(parsePhotoPost(page(undefined).replace('"webapp.video-detail"', '"otra"'), ID)).toMatchObject({
      code: "error.api.fetch.fail",
    });
    expect(
      parsePhotoPost('<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">{nope</script>', ID),
    ).toEqual({ ok: false, code: "error.api.fetch.fail", reason: "unreadable post data" });
  });

  test("publicaciones borradas o privadas → unavailable con su código de estado", () => {
    expect(parsePhotoPost(page({ statusCode: 10204, statusMsg: "item doesn't exist" }), ID)).toEqual({
      ok: false,
      code: "error.api.content.post.unavailable",
      reason: "status 10204",
    });
    expect(parsePhotoPost(page({ statusCode: 10222 }), ID)).toMatchObject({ code: "error.api.content.post.unavailable" });
  });

  test("otra publicación que la pedida → unavailable", () => {
    expect(parsePhotoPost(post({ id: "123" }), ID)).toMatchObject({ code: "error.api.content.post.unavailable" });
  });

  test("con restricción de edad → content.post.age", () => {
    expect(parsePhotoPost(post({ isContentClassified: true }), ID)).toEqual({
      ok: false,
      code: "error.api.content.post.age",
      reason: "age restricted",
    });
  });

  test("un video, o demasiadas fotos → fetch.empty", () => {
    expect(parsePhotoPost(post({ imagePost: undefined }), ID)).toEqual({
      ok: false,
      code: "error.api.fetch.empty",
      reason: "no photos",
    });
    const many = Array.from({ length: MAX_PHOTOS + 1 }, (_, n) => image(`${CDN}/${n}.jpeg`));
    expect(parsePhotoPost(post({ imagePost: { images: many } }), ID)).toMatchObject({ code: "error.api.fetch.empty" });
  });
});

type Call = { url: string; init?: RequestInit };

function fakeFetch(answer: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const doFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return answer(url, init);
  }) as typeof fetch;
  return { doFetch, calls };
}

const TARGET = { user: "tiktok", id: ID };

describe("readPhotoPost", () => {
  test("pide la página /video/ sin seguir redirecciones por su cuenta, y la lee", async () => {
    const { doFetch, calls } = fakeFetch(() => new Response(post()));
    const read = await readPhotoPost(TARGET, { timeoutMs: 1000, fetch: doFetch });
    expect(read.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://www.tiktok.com/@tiktok/video/${ID}`);
    expect(calls[0].init?.redirect).toBe("manual");
    // Bun's own User-Agent: the service never poses as a browser
    expect(new Headers(calls[0].init?.headers).get("user-agent")).toBeNull();
  });

  test("sigue una redirección dentro de TikTok (un usuario que cambió de nombre)", async () => {
    const { doFetch, calls } = fakeFetch((url) =>
      url.includes("@tiktok/")
        ? new Response(null, { status: 301, headers: { location: `/@nuevo/video/${ID}` } })
        : new Response(post()),
    );
    expect((await readPhotoPost(TARGET, { timeoutMs: 1000, fetch: doFetch })).ok).toBe(true);
    expect(calls.map((call) => call.url)).toEqual([
      `https://www.tiktok.com/@tiktok/video/${ID}`,
      `https://www.tiktok.com/@nuevo/video/${ID}`,
    ]);
  });

  test("una redirección fuera de TikTok no se sigue", async () => {
    const { doFetch, calls } = fakeFetch(
      () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest" } }),
    );
    expect(await readPhotoPost(TARGET, { timeoutMs: 1000, fetch: doFetch })).toEqual({
      ok: false,
      code: "error.api.fetch.fail",
      reason: "redirect off tiktok",
    });
    expect(calls).toHaveLength(1);
  });

  test("una redirección al inicio de sesión → unavailable", async () => {
    const { doFetch } = fakeFetch(
      () => new Response(null, { status: 302, headers: { location: "https://www.tiktok.com/login?redirect_url=x" } }),
    );
    expect(await readPhotoPost(TARGET, { timeoutMs: 1000, fetch: doFetch })).toMatchObject({
      code: "error.api.content.post.unavailable",
      reason: "login",
    });
  });

  test("HTTP 429 → rate; otro error HTTP → fetch.fail", async () => {
    const limited = fakeFetch(() => new Response("", { status: 429 }));
    expect(await readPhotoPost(TARGET, { timeoutMs: 1000, fetch: limited.doFetch })).toEqual({
      ok: false,
      code: "error.api.fetch.rate",
      reason: "HTTP 429",
    });
    const broken = fakeFetch(() => new Response("", { status: 500 }));
    expect(await readPhotoPost(TARGET, { timeoutMs: 1000, fetch: broken.doFetch })).toMatchObject({
      code: "error.api.fetch.fail",
      reason: "HTTP 500",
    });
  });

  test("una página enorme se deja de leer", async () => {
    const huge = new Uint8Array(1024 * 1024);
    let sent = 0;
    const { doFetch } = fakeFetch(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            pull(controller) {
              sent += 1;
              controller.enqueue(huge);
            },
          }),
        ),
    );
    expect(await readPhotoPost(TARGET, { timeoutMs: 1000, fetch: doFetch })).toMatchObject({ reason: "page too large" });
    expect(sent).toBeLessThan(10);
  });

  test("TikTok que no contesta → fetch.fail a tiempo", async () => {
    const { doFetch } = fakeFetch(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const started = Date.now();
    expect(await readPhotoPost(TARGET, { timeoutMs: 50, fetch: doFetch })).toEqual({
      ok: false,
      code: "error.api.fetch.fail",
      reason: "timeout",
    });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  test("un fallo de red → fetch.fail", async () => {
    const { doFetch } = fakeFetch(() => {
      throw new Error("ECONNRESET");
    });
    expect(await readPhotoPost(TARGET, { timeoutMs: 1000, fetch: doFetch })).toMatchObject({ reason: "network" });
  });
});

describe("followShortLink", () => {
  test("lee a dónde redirige el enlace corto con HEAD, sin seguirlo", async () => {
    const { doFetch, calls } = fakeFetch(
      () => new Response(null, { status: 301, headers: { location: `https://www.tiktok.com/@u/photo/${ID}?_r=1` } }),
    );
    expect(await followShortLink("https://vm.tiktok.com/ZMabc/", { timeoutMs: 1000, fetch: doFetch })).toBe(
      `https://www.tiktok.com/@u/photo/${ID}?_r=1`,
    );
    expect(calls[0].init?.method).toBe("HEAD");
    expect(calls[0].init?.redirect).toBe("manual");
  });

  test("null si no redirige, si sale de TikTok o si falla", async () => {
    const answers: Array<() => Response> = [
      () => new Response("ok"),
      () => new Response(null, { status: 302, headers: { location: "https://evil.example/@u/photo/1" } }),
      () => new Response(null, { status: 302 }),
      () => {
        throw new Error("offline");
      },
    ];
    for (const answer of answers) {
      const { doFetch } = fakeFetch(answer);
      expect(await followShortLink("https://vm.tiktok.com/ZMabc/", { timeoutMs: 1000, fetch: doFetch })).toBeNull();
    }
  });
});
