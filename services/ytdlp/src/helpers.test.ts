import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NETWORKS } from "../../../src/lib/tools/registry";
import { cookieHeader } from "./cookies";
import { errorCodeFor, failureClass, isTransient } from "./errors";
import {
  type YtdlpDashAudio,
  type YtdlpFormat,
  estimatedDashBytes,
  mirrorUrlsFor,
  pickFormat,
  pickMetaFormat,
  pickThumbnail,
  pickTikTokDashAudio,
} from "./formats";
import {
  INSTAGRAM_HOSTS,
  TIKTOK_HOSTS,
  isInstagramCdnUrl,
  isInstagramUrl,
  isTikTokCdnUrl,
  isTikTokCookieHost,
  isTikTokUrl,
  isTikTokVideoUrl,
} from "./hosts";
import { createSlots } from "./slots";
import { createTunnelStore } from "./tunnels";
import { INSTAGRAM_EXTRACTORS, PHOTO_EXTRACTOR, POST_EXTRACTOR, SIZE_PREFIX, runYtdlp, startDownload } from "./ytdlp";

describe("isTikTokUrl", () => {
  test("acepta solo TikTok por https", () => {
    expect(isTikTokUrl("https://www.tiktok.com/@u/video/1")).toBe(true);
    expect(isTikTokUrl("https://vm.tiktok.com/ZMabc/")).toBe(true);
    for (const url of [
      "http://www.tiktok.com/@u/video/1",
      "https://tiktok.com.evil.com/x",
      "https://tiktok.com@evil.com/x",
      "https://www.tiktok.com:8443/x",
      "https://x.com/u/status/1",
      "-o /etc/passwd",
      "",
    ]) {
      expect(isTikTokUrl(url), url).toBe(false);
    }
  });

  test("los dominios coinciden con el registro de la web", () => {
    const tiktok = NETWORKS.find((n) => n.id === "tiktok");
    expect([...TIKTOK_HOSTS].sort()).toEqual([...(tiktok?.hosts ?? [])].sort());
    const instagram = NETWORKS.find((n) => n.id === "instagram");
    expect([...INSTAGRAM_HOSTS].sort()).toEqual([...(instagram?.hosts ?? [])].sort());
    expect(isInstagramUrl("https://www.instagram.com/reel/Dfp2916y8mk/")).toBe(true);
    expect(isInstagramUrl("https://instagram.com/p/Cabc/")).toBe(true);
    expect(isInstagramUrl("http://www.instagram.com/reel/1/")).toBe(false);
    expect(isInstagramCdnUrl("https://scontent-iad3-1.cdninstagram.com/v/a.mp4")).toBe(true);
    expect(isInstagramCdnUrl("https://video.fna.fbcdn.net/v/a.mp4")).toBe(true);
    expect(isInstagramCdnUrl("https://cdninstagram.com/a.mp4")).toBe(false);
    expect(isInstagramCdnUrl("https://evil.example/a.mp4")).toBe(false);
  });
});

describe("pickFormat", () => {
  const f = (over: Partial<YtdlpFormat>): YtdlpFormat => ({ format_id: "x", url: "https://v/x", ...over });

  test("sin marca de agua: prioriza siempre la resolución máxima (H.264 desempata); sin transcode prioriza H.264/HEVC directos sobre AV1", () => {
    const formats = [
      f({ format_id: "audio", vcodec: "none" }),
      f({ format_id: "download", vcodec: "h264", format_note: "watermarked" }),
      f({ format_id: "wm", vcodec: "h264", height: 1080, format_note: "Watermark" }),
      f({ format_id: "av01_1440", vcodec: "av01.0.08M.08", height: 1440 }),
      f({ format_id: "h265_1080", vcodec: "h265", height: 1080 }),
      f({ format_id: "h264_540", vcodec: "h264", height: 1024, tbr: 400 }),
      f({ format_id: "h264_540_hi", vcodec: "h264", height: 1024, tbr: 900 }),
      f({ format_id: "h264_360", vcodec: "avc1.4d", height: 640 }),
    ];
    expect(pickFormat(formats)?.format_id).toBe("av01_1440");
    // Without transcode, directly playable 1080p HEVC (hvc1) is never downgraded to 540p H.264.
    expect(pickFormat(formats, { allowTranscode: false })?.format_id).toBe("h265_1080");
    // Equal resolution: H.264 wins over HEVC.
    expect(
      pickFormat([
        f({ format_id: "h265_1080", vcodec: "h265", height: 1080, tbr: 2000 }),
        f({ format_id: "h264_1080", vcodec: "h264", height: 1080, tbr: 1500 }),
      ])?.format_id,
    ).toBe("h264_1080");
  });

  test("sin H.264 usa el mejor formato sin marca de agua", () => {
    expect(
      pickFormat([
        f({ format_id: "h265_720", vcodec: "h265", height: 720 }),
        f({ format_id: "bytevc1_1024", vcodec: "bytevc1", height: 1024 }),
      ])?.format_id,
    ).toBe("bytevc1_1024");
  });

  test("sin video utilizable → null", () => {
    expect(pickFormat([f({ vcodec: "none" }), f({ format_id: "download", vcodec: "h264" })])).toBeNull();
    expect(pickFormat([])).toBeNull();
  });

  test("solo ids de formato sencillos: nunca operadores ni palabras de selección de yt-dlp", () => {
    const tall = { vcodec: "h264", height: 1080 };
    const formats = [
      f({ ...tall, format_id: "h264_1080p+bestaudio" }),
      f({ ...tall, format_id: "bv*[height<=1080]" }),
      f({ ...tall, format_id: "best" }),
      f({ ...tall, format_id: "b.2" }),
      f({ ...tall, format_id: "mp4" }),
      f({ ...tall, format_id: undefined as unknown as string }),
      f({ format_id: "h264_720p_1-0", vcodec: "h264", height: 720 }),
    ];
    expect(pickFormat(formats)?.format_id).toBe("h264_720p_1-0");
    expect(pickFormat(formats.slice(0, 6))).toBeNull();
  });

  test("video solo-DASH (acodec: none): solo compite si hay audio DASH disponible; sin él, prioriza un formato con audio", () => {
    const V16 = "https://v16-webapp-prime.tiktok.com/video/tos/alisg/1080/media-video-hvc1/?a=1988";
    const P540 = "https://v16-webapp-prime.tiktok.com/video/tos/alisg/540/?a=1988";
    const dashFormats: YtdlpFormat[] = [
      { format_id: "h264_540p_492616-0", url: P540, vcodec: "h264", acodec: "aac", width: 576, height: 1024, tbr: 492 },
      { format_id: "bytevc1_1080p_1253035-0", url: V16, vcodec: "h265", acodec: "none", width: 1080, height: 1920, tbr: 1253 },
    ];
    // With DASH audio available, 1080p HEVC DASH wins (both with and without transcode).
    expect(pickFormat(dashFormats, { hasDashAudio: true })?.format_id).toBe("bytevc1_1080p_1253035-0");
    expect(pickFormat(dashFormats, { allowTranscode: false, hasDashAudio: true })?.format_id).toBe(
      "bytevc1_1080p_1253035-0",
    );
    // Without DASH audio, never deliver a silent 1080p video when 540p with audio exists.
    expect(pickFormat(dashFormats, { hasDashAudio: false })?.format_id).toBe("h264_540p_492616-0");
    // Equal resolution & codec: progressive beats split DASH.
    expect(
      pickFormat(
        [
          { format_id: "bytevc1_1080p_dash-0", url: V16, vcodec: "h265", acodec: "none", width: 1080, height: 1920, tbr: 2000 },
          { format_id: "bytevc1_1080p_prog-0", url: P540, vcodec: "h265", acodec: "aac", width: 1080, height: 1920, tbr: 1200 },
        ],
        { hasDashAudio: true },
      )?.format_id,
    ).toBe("bytevc1_1080p_prog-0");
    // Truly silent video (only video-only formats exist): still picks highest resolution.
    expect(pickFormat([dashFormats[1]], { hasDashAudio: false })?.format_id).toBe("bytevc1_1080p_1253035-0");
  });

  test("pickTikTokDashAudio empareja por fileId o mayor tasa AAC, ordena espejos por host y descarta music.playUrl", () => {
    const A16_LOW = "https://v16-webapp-prime.tiktok.com/video/tos/a32/media-audio-und-mp4a/";
    const A16_HI = "https://v16-webapp-prime.tiktok.com/video/tos/a64/media-audio-und-mp4a/";
    const A19_HI = "https://v19-webapp-prime.tiktok.com/video/tos/a64/media-audio-und-mp4a/";
    const audios: YtdlpDashAudio[] = [
      { urls: [A16_LOW], acodec: "aac", bitrate: 33091, quality: 4, fileId: "low" },
      { urls: [A16_HI, "https://evil.example/a.m4a", A19_HI], acodec: "aac", bitrate: 64906, quality: 6, fileId: "hi" },
    ];
    expect(pickTikTokDashAudio({ mostsaver_audio_file_id: "low" }, audios)).toEqual({
      urls: [A16_LOW],
      acodec: "aac",
      bitrate: 33091,
    });
    expect(pickTikTokDashAudio({ mostsaver_audio_file_id: "missing" }, audios)).toEqual({
      urls: [A16_HI, A19_HI],
      acodec: "aac",
      bitrate: 64906,
    });
    // Never mistakes music.playUrl (format_id: "audio") for a DASH audio track.
    expect(
      pickTikTokDashAudio({}, undefined, [
        { format_id: "audio", url: "https://v77.tiktokcdn.com/music.mp3", vcodec: "none", acodec: "mp3" },
      ]),
    ).toBeNull();
  });

  test("estimatedDashBytes calcula bytes desde filesize o duración × bitrate y pickMetaFormat permite desactivar mux", () => {
    expect(estimatedDashBytes({ filesize: 10_000_000 }, { filesize: 500_000 }, 60)).toBe(10_500_000);
    expect(estimatedDashBytes({ filesize_approx: 8_000_000 }, { filesize: 400_000 })).toBe(8_400_000);
    // TikTok DASH audio uses bitrate in bps (64_000 bps = 64 kbps).
    expect(estimatedDashBytes({ tbr: 1200 }, { bitrate: 64_000 }, 100)).toBe(Math.ceil((100 * 1264 * 1000) / 8));
    // Meta DASH audio uses abr/tbr in kbps.
    expect(estimatedDashBytes({ tbr: 1000 }, { abr: 64 }, 10)).toBe(Math.ceil((10 * 1064 * 1000) / 8));
    expect(estimatedDashBytes({}, undefined, 100)).toBeUndefined();

    const FB = "https://video.fna.fbcdn.net/";
    const picked = pickMetaFormat(
      [
        { format_id: "aud", url: `${FB}a.m4a`, vcodec: "none", acodec: "mp4a.40.5", tbr: 64 },
        { format_id: "hd", url: `${FB}hd.mp4`, width: 720, height: 1280, vcodec: "avc1", acodec: "mp4a.40.5" },
        { format_id: "v1080", url: `${FB}1080.mp4`, width: 1080, height: 1920, vcodec: "avc1.640028", acodec: "none" },
      ],
      { network: "facebook", allowTranscode: false, allowMux: false },
    );
    expect(picked?.kind).toBe("progressive");
  });
});

describe("cookieHeader", () => {
  test("quita atributos y las comillas de Python SimpleCookie (como tt_chain_token en base64)", () => {
    const raw =
      'ttwid=1%7Cabc; Domain=.tiktok.com; Path=/; Secure; Expires=1828282743; ' +
      'tt_csrf_token=tok123; Domain=.tiktok.com; Path=/; Secure; ' +
      'tt_chain_token="p987hBn7Cjm8mMRVVnekbQ=="; Domain=.tiktok.com; Path=/; Secure; Expires=1812730743';
    expect(cookieHeader(raw)).toBe("ttwid=1%7Cabc; tt_csrf_token=tok123; tt_chain_token=p987hBn7Cjm8mMRVVnekbQ==");
  });

  test("decodifica escapes octales y barras, y descarta saltos de línea o entradas vacías", () => {
    expect(cookieHeader('a="x\\073y\\\\z\\""; Version=0; b=1\r\nEvil: 1')).toBe('a=x;y\\z"');
    expect(cookieHeader(undefined)).toBe("");
    expect(cookieHeader("")).toBe("");
  });
});

describe("mirrorUrlsFor y pickThumbnail", () => {
  const V16 = "https://v16-webapp-prime.tiktok.com/video/tos/1/?a=1988";
  const V19 = "https://v19-webapp-prime.tiktok.com/video/tos/1/?a=1988";

  test("recoge los espejos hermanos (-0/-1) de la misma codificación y pone hosts distintos primero", () => {
    const formats: YtdlpFormat[] = [
      { format_id: "h264_720p_1300-0", url: V19, vcodec: "h264", height: 1280, tbr: 1300 },
      { format_id: "h264_720p_1300-1", url: V16, vcodec: "h264", height: 1280, tbr: 1300 },
      { format_id: "bytevc1_720p_600-0", url: "https://v16-webapp-prime.tiktok.com/other", vcodec: "h265", height: 1280, tbr: 600 },
    ];
    expect(mirrorUrlsFor(formats[0], formats)).toEqual([V19, V16]);
  });

  test("para play incluye los espejos de PlayAddrStruct filtrando hosts no permitidos", () => {
    const play: YtdlpFormat = { format_id: "play", url: V19, vcodec: "h264", height: 3840 };
    expect(
      mirrorUrlsFor(play, [play], [V16, V19, "https://www.tiktok.com/aweme/v1/play/", "https://evil.example/v.mp4"]),
    ).toEqual([V19, V16]);
  });

  test("pickThumbnail prefiere cover y originCover sobre dynamicCover y solo en el CDN de TikTok", () => {
    const CDN = "https://p16-common-sign.tiktokcdn.com/tos/";
    expect(
      pickThumbnail([
        { id: "dynamicCover", url: `${CDN}dyn.webp`, preference: -2 },
        { id: "originCover", url: `${CDN}orig.jpeg`, preference: -1 },
        { id: "cover", url: `${CDN}cover.jpeg`, preference: -1 },
        { id: "cover", url: "https://evil.example/cover.jpg", preference: 10 },
      ]),
    ).toEqual({ url: `${CDN}cover.jpeg`, ext: "jpg" });
    expect(pickThumbnail([{ id: "cover", url: "https://evil.example/cover.jpg" }])).toBeNull();
  });
});

describe("createTunnelStore", () => {
  test("ids largos y distintos que caducan a los 10 minutos", () => {
    let now = 0;
    const store = createTunnelStore({ ttlMs: 600_000, now: () => now });
    const entry = {
      kind: "video" as const,
      source: "https://www.tiktok.com/@u/video/1",
      formatId: "h264_540p",
      filename: "a.mp4",
      ext: "mp4",
    };
    const a = store.put(entry);
    const b = store.put(entry);
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(22);
    expect(store.get(a)).toEqual(entry);
    expect(store.get("inventado")).toBeUndefined();
    now = 599_999;
    expect(store.get(a)).toEqual(entry);
    now = 600_000;
    expect(store.get(a)).toBeUndefined();
  });
});

describe("createSlots", () => {
  test("el quinto espera a que se libere un hueco", async () => {
    const slots = createSlots(4);
    const held = await Promise.all([0, 1, 2, 3].map(() => slots.acquire(1000)));
    expect(held.every(Boolean)).toBe(true);
    const fifth = slots.acquire(1000);
    held[0]?.();
    expect(typeof (await fifth)).toBe("function");
  });

  test("si nadie libera, null al agotar el tiempo", async () => {
    const slots = createSlots(1);
    const release = await slots.acquire(100);
    const started = Date.now();
    expect(await slots.acquire(50)).toBeNull();
    expect(Date.now() - started).toBeLessThan(500);
    release?.();
    release?.();
    expect(typeof (await slots.acquire(50))).toBe("function");
  });

  test("con la cola llena, null al momento", async () => {
    const slots = createSlots(1, { maxWaiting: 1 });
    const held = await slots.acquire(10);
    const queued = slots.acquire(1000);
    const started = Date.now();
    expect(await slots.acquire(1000)).toBeNull();
    expect(Date.now() - started).toBeLessThan(100);
    held?.();
    expect(typeof (await queued)).toBe("function");
  });

  test("sin opción, la cola admite 4 esperas por hueco", async () => {
    const slots = createSlots(1);
    await slots.acquire(10);
    const queued = [0, 1, 2, 3].map(() => slots.acquire(200));
    const started = Date.now();
    expect(await slots.acquire(1000)).toBeNull();
    expect(Date.now() - started).toBeLessThan(100);
    expect(await Promise.all(queued)).toEqual([null, null, null, null]);
  });

  test("abortar la señal saca la petición de la cola sin consumir el hueco al liberarse", async () => {
    const slots = createSlots(1);
    const held = await slots.acquire(10);
    const abort = new AbortController();
    const cancelled = slots.acquire(5000, abort.signal);
    const next = slots.acquire(1000);
    abort.abort();
    expect(await cancelled).toBeNull();
    held?.();
    const granted = await next;
    expect(typeof granted).toBe("function");
    granted?.();
  });

  test("expone active, waiting y hasRoom en tiempo real", async () => {
    const slots = createSlots(2, { maxWaiting: 1 });
    expect(slots.active()).toBe(0);
    expect(slots.waiting()).toBe(0);
    expect(slots.hasRoom()).toBe(true);

    const a = await slots.acquire(100);
    const b = await slots.acquire(100);
    expect(slots.active()).toBe(2);
    expect(slots.hasRoom()).toBe(true); // 1 wait slot left

    const queued = slots.acquire(1000);
    expect(slots.waiting()).toBe(1);
    expect(slots.hasRoom()).toBe(false);

    a?.();
    const c = await queued;
    expect(slots.active()).toBe(2);
    expect(slots.waiting()).toBe(0);
    expect(slots.hasRoom()).toBe(true);
    b?.();
    c?.();
    expect(slots.active()).toBe(0);
  });
});

describe("errorCodeFor", () => {
  test.each([
    ["ERROR: Unsupported URL: https://www.tiktok.com/@u/photo/1", "error.api.link.unsupported"],
    ["ERROR: No suitable extractor found for URL https://www.tiktok.com/@u/photo/1", "error.api.link.unsupported"],
    ["ERROR: [TikTok] 1: Video not available, status code 10204", "error.api.content.video.unavailable"],
    ["ERROR: [TikTok] 1: This video is private", "error.api.content.video.unavailable"],
    ["ERROR: [MostSaverTikTokPhoto] 1: Post not available, status code 10204", "error.api.content.video.unavailable"],
    ["ERROR: [MostSaverTikTokPhoto] 1: This post may not be comfortable for some audiences. Log in for access", "error.api.content.video.unavailable"],
    // yt-dlp's words for TikTok's status 10204, which TikTok gives for a post that does not exist (checked
    // 2026-11-22) and for an expired story (2026-11-24, three real ones): the visitor reads "private or gone".
    ["ERROR: [MostSaverTikTok] 7710761603532082434: Your IP address is blocked from accessing this post", "error.api.content.video.unavailable"],
    [
      "ERROR: [MostSaverTikTok] 1: You do not have permission to view this post. Log into an account that has access. Use --cookies-from-browser or --cookies for the authentication",
      "error.api.content.video.unavailable",
    ],
    ["ERROR: [Instagram] DfqHbNEjC1H: No video formats found!", "error.api.fetch.empty"],
    ["ERROR: something else broke", "error.api.fetch.fail"],
    ["ERROR: Unable to download webpage: HTTP Error 503: Service Unavailable", "error.api.fetch.fail"],
    ["", "error.api.fetch.fail"],
  ])("errorCodeFor(%p) → %s", (stderr, code) => {
    expect(errorCodeFor(stderr)).toBe(code);
  });
});

describe("isTransient", () => {
  test("los rechazos pasajeros de TikTok sí; los errores definitivos y nuestro propio límite de tiempo, no", () => {
    for (const stderr of [
      "ERROR: [TikTok] 7: Unable to download webpage: HTTP Error 403: Forbidden (caused by …)",
      "ERROR: [MostSaverTikTokPhoto] 7: Unable to download webpage: HTTP Error 429: Too Many Requests",
      "ERROR: Unable to download webpage: HTTP Error 503: Service Unavailable",
      "ERROR: [TikTok] 7: Unable to solve JS challenge",
      "ERROR: [TikTok] 7: Unable to extract universal data for rehydration",
    ]) {
      expect(isTransient(stderr), stderr).toBe(true);
    }
    for (const stderr of [
      "ERROR: yt-dlp timed out",
      "ERROR: [TikTok] 1: This video is private",
      "ERROR: [MostSaverTikTokPhoto] 1: Post not available, status code 10204",
      "ERROR: Unsupported URL: x",
      "ERROR: HTTP Error 404: Not Found",
      "",
    ]) {
      expect(isTransient(stderr), stderr).toBe(false);
    }
  });
});

describe("failureClass", () => {
  test("solo el código y el estado HTTP, nunca el enlace", () => {
    const refused =
      "ERROR: [TikTok] 7704834703446117662: Unable to download webpage: HTTP Error 403: Forbidden (https://www.tiktok.com/@tiktok/video/7704834703446117662)";
    expect(failureClass(refused)).toBe("error.api.fetch.fail (HTTP 403)");
    expect(failureClass("ERROR: yt-dlp timed out")).toBe("timeout");
    expect(failureClass("ERROR: [TikTok] 1: Video not available")).toBe("error.api.content.video.unavailable");
    expect(failureClass("")).toBe("error.api.fetch.fail");
  });

  test("el motivo de un relevo de fotos o sonido pasa tal cual; con una URL dentro, no", () => {
    expect(failureClass("relay: HTTP 403")).toBe("relay: HTTP 403");
    expect(failureClass("relay: converter failed")).toBe("relay: converter failed");
    expect(failureClass("relay: https://p16.tiktokcdn.com/x")).toBe("error.api.fetch.fail");
  });
});

describe("isTikTokCdnUrl", () => {
  test("solo subdominios de los servidores de archivos de TikTok, por https", () => {
    for (const url of [
      "https://p16-common-sign.tiktokcdn.com/x~tplv-photomode-image.jpeg?x-signature=1",
      "https://v77.tiktokcdn.com/abc/?mime_type=audio_mpeg",
      "https://sf16-ies-music-va.tiktokcdn.com/obj/x.mp3",
      "https://p16-sign.tiktokcdn-us.com/x.jpeg",
    ]) {
      expect(isTikTokCdnUrl(url), url).toBe(true);
    }
    for (const url of [
      "http://p16-common-sign.tiktokcdn.com/x.jpeg",
      "https://tiktokcdn.com/x.jpeg",
      "https://eviltiktokcdn.com/x.jpeg",
      "https://p16.tiktokcdn.com.evil.com/x.jpeg",
      "https://user@p16.tiktokcdn.com/x.jpeg",
      "https://p16.tiktokcdn.com:8443/x.jpeg",
      "https://www.tiktok.com/aweme/v1/play/",
      "https://169.254.169.254/latest/meta-data",
      "",
    ]) {
      expect(isTikTokCdnUrl(url), url).toBe(false);
    }
  });
});

describe("isTikTokVideoUrl e isTikTokCookieHost", () => {
  test("acepta subdominios de video y CDN de TikTok, nunca páginas ni hosts externos", () => {
    for (const url of [
      "https://v16-webapp-prime.tiktok.com/video/tos/a/?a=1988",
      "https://v19-webapp-prime.tiktok.com/video/tos/a/?a=1988",
      "https://v16-webapp-prime.us.tiktok.com/video/tos/a/?a=1988",
      "https://v16m-default.tiktokcdn-us.com/video/a.mp4",
      "https://v77.tiktokcdn.com/video/a.mp4",
      "https://api16-normal-c-useast1a.tiktokv.com/aweme/v1/play/",
    ]) {
      expect(isTikTokVideoUrl(url), url).toBe(true);
    }
    for (const url of [
      "https://www.tiktok.com/@u/video/1",
      "https://m.tiktok.com/v/1",
      "https://vm.tiktok.com/ZMabc/",
      "https://vt.tiktok.com/ZSGBe71sp/",
      "https://tiktok.com/video",
      "http://v16-webapp-prime.tiktok.com/video",
      "https://v16-webapp-prime.tiktok.com:8443/video",
      "https://v16-webapp-prime.tiktok.com.evil.com/video",
      "https://169.254.169.254/latest/meta-data",
    ]) {
      expect(isTikTokVideoUrl(url), url).toBe(false);
    }
    expect(isTikTokCookieHost("https://v16-webapp-prime.tiktok.com/v")).toBe(true);
    expect(isTikTokCookieHost("https://v16m-default.tiktokcdn-us.com/v")).toBe(false);
    expect(isTikTokCookieHost("https://evil.example/v")).toBe(false);
  });
});

describe("runYtdlp", () => {
  const dir = mkdtempSync(join(tmpdir(), "ytdlp-test-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const script = (name: string, body: string) => {
    const path = join(dir, name);
    writeFileSync(path, `#!/bin/sh\n${body}\n`);
    chmodSync(path, 0o755);
    return path;
  };

  test("devuelve la información de yt-dlp y le pasa el enlace tras --", async () => {
    const bin = script(
      "ok.sh",
      `for last; do :; done; printf '{"id":"7","formats":[{"format_id":"h","url":"%s"}],"args":"%s"}' "$last" "$*"`,
    );
    const result = await runYtdlp("https://www.tiktok.com/@u/video/7", { bin, timeoutMs: 5000, pluginDir: "/app/plugins" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.info.id).toBe("7");
    expect(result.info.formats[0]?.url).toBe("https://www.tiktok.com/@u/video/7");
    expect(result.info.photos).toBeUndefined();
  });

  test("solo el plugin de este servicio, en lugar del extractor de TikTok de yt-dlp, y sin formatos no es un error", async () => {
    const bin = script("no-formats.sh", `printf '%s' '{"id":"7","formats":[]}'`);
    // Fails on purpose, saying the arguments it was given.
    const args = script("args-only.sh", `printf '%s' "$*" >&2; exit 1`);
    const failed = await runYtdlp("https://vm.tiktok.com/ZMabc/", { bin: args, timeoutMs: 5000, pluginDir: "/app/plugins" });
    expect(failed.ok).toBe(false);
    if (failed.ok) return;
    expect(failed.stderr).toContain("--no-plugin-dirs --plugin-dirs /app/plugins");
    // The plugin's extractor first: it takes /video/ links (stories included) in place of yt-dlp's.
    expect(failed.stderr).toContain(`--use-extractors ${POST_EXTRACTOR},vm.tiktok,${PHOTO_EXTRACTOR}`);
    expect(failed.stderr).not.toMatch(/--use-extractors TikTok\b/);
    expect(failed.stderr).toContain("--ignore-no-formats-error");
    expect(failed.stderr).toContain("--ignore-config");
    expect(failed.stderr).toMatch(/-- https:\/\/vm\.tiktok\.com\/ZMabc\/$/);
    expect(failed.stderr).not.toContain("impersonate");
    // A photo post without a sound: no formats, but it is an answer.
    expect((await runYtdlp("https://www.tiktok.com/@u/photo/7", { bin, timeoutMs: 5000, pluginDir: "/app/plugins" })).ok).toBe(true);
  });

  test("lee las fotos que añade el plugin y la duración del sonido", async () => {
    const bin = script(
      "photos.sh",
      `printf '%s' '{"id":"9","duration":28,"formats":[{"format_id":"audio","url":"https://v77.tiktokcdn.com/s","vcodec":"none"}],"mostsaver_photos":[{"urls":["https://p16.tiktokcdn.com/a.jpeg",3],"width":1080,"height":1440},{"urls":"nope"}]}'`,
    );
    const result = await runYtdlp("https://www.tiktok.com/@u/photo/9", { bin, timeoutMs: 5000, pluginDir: "/app/plugins" });
    expect(result).toEqual({
      ok: true,
      info: {
        id: "9",
        duration: 28,
        formats: [{ format_id: "audio", url: "https://v77.tiktokcdn.com/s", vcodec: "none" }],
        photos: [{ urls: ["https://p16.tiktokcdn.com/a.jpeg"], width: 1080, height: 1440 }, { urls: [] }],
      },
    });
  });

  test("dice si la publicación es una historia cuando el plugin lo dice, y nada si no", async () => {
    const answer = (story: string) =>
      script(`story-${story.replace(/\W/g, "")}.sh`, `printf '%s' '{"id":"5","formats":[],"mostsaver_story":${story}}'`);
    const read = async (story: string) => {
      const result = await runYtdlp("https://vt.tiktok.com/ZSabc/", { bin: answer(story), timeoutMs: 5000, pluginDir: "/app/plugins" });
      return result.ok ? result.info.story : "failed";
    };
    expect(await read("true")).toBe(true);
    expect(await read("false")).toBe(false);
    expect(await read('"yes"')).toBeUndefined();
    expect(await read("null")).toBeUndefined();
  });

  test("lee las miniaturas, los espejos mostsaver_play_urls y las pistas mostsaver_dash_audios cuando están presentes", async () => {
    const bin = script(
      "mirrors.sh",
      `printf '%s' '{"id":"10","formats":[{"format_id":"play","url":"https://v19-webapp-prime.tiktok.com/v","vcodec":"h264"}],"mostsaver_play_urls":["https://v16-webapp-prime.tiktok.com/v",42],"mostsaver_dash_audios":[{"urls":["https://v16-webapp-prime.tiktok.com/a",1],"acodec":"aac","bitrate":64906,"quality":6,"file_id":"f1"},{"urls":[]}],"thumbnails":[{"id":"cover","url":"https://p16.tiktokcdn.com/c.jpeg","preference":-1},{"id":"bad"}]}'`,
    );
    const result = await runYtdlp("https://vt.tiktok.com/ZSGBe71sp/", { bin, timeoutMs: 5000, pluginDir: "/app/plugins" });
    expect(result).toEqual({
      ok: true,
      info: {
        id: "10",
        formats: [{ format_id: "play", url: "https://v19-webapp-prime.tiktok.com/v", vcodec: "h264" }],
        playUrls: ["https://v16-webapp-prime.tiktok.com/v"],
        dashAudios: [{ urls: ["https://v16-webapp-prime.tiktok.com/a"], acodec: "aac", bitrate: 64906, quality: 6, fileId: "f1" }],
        thumbnails: [{ id: "cover", url: "https://p16.tiktokcdn.com/c.jpeg", preference: -1 }],
      },
    });
  });

  test("si yt-dlp imprime null, devuelve su mensaje de error", async () => {
    const bin = script("null.sh", `echo "ERROR: No suitable extractor found for URL x" >&2; echo null`);
    expect(await runYtdlp("https://www.tiktok.com/@u/photo/1", { bin, timeoutMs: 5000, pluginDir: "/app/plugins" })).toEqual({
      ok: false,
      stderr: "ERROR: No suitable extractor found for URL x\n",
    });
  });

  test("propaga el error de yt-dlp", async () => {
    const bin = script("fail.sh", `echo "ERROR: Unsupported URL: x" >&2; exit 1`);
    expect(await runYtdlp("https://www.tiktok.com/@u/photo/1", { bin, timeoutMs: 5000, pluginDir: "/app/plugins" })).toEqual({
      ok: false,
      stderr: "ERROR: Unsupported URL: x\n",
    });
  });

  test("startDownload pide el formato a la salida estándar, con el enlace tras --", async () => {
    const bin = script("dl.sh", `printf '%s' "$*"`);
    const download = startDownload("https://www.tiktok.com/@u/video/7", "h264_540p", { bin, maxMs: 5000 });
    const args = await new Response(download.stdout).text();
    expect(await download.exited).toBe(0);
    expect(await download.size).toBeUndefined();
    expect(args).toContain("-f h264_540p -o - -- https://www.tiktok.com/@u/video/7");
    expect(args).toContain("--use-extractors TikTok,vm.tiktok");
    expect(args).toContain("--progress --newline --progress-delta 3600");
    expect(args).toContain("--buffer-size 64K --no-resize-buffer");
    expect(args).toContain(`download:${SIZE_PREFIX}%(progress.status)s:%(progress.total_bytes)s`);
    expect(args).not.toContain("impersonate");
  });

  test("startDownload lee el tamaño exacto del progreso y lo deja fuera del registro de error", async () => {
    const bin = script(
      "dl-size.sh",
      `echo "${SIZE_PREFIX}downloading:13952987" >&2\nprintf 'VIDEOBYTES'\necho "${SIZE_PREFIX}finished:13952987" >&2`,
    );
    const download = startDownload("https://www.tiktok.com/@u/video/7", "h264_540p", { bin, maxMs: 5000 });
    expect(await download.size).toBe(13952987);
    expect(await new Response(download.stdout).text()).toBe("VIDEOBYTES");
    expect(await download.exited).toBe(0);
    expect(await download.stderr).toBe("");
  });

  test("startDownload mantiene el error real en stderr tras una línea de tamaño", async () => {
    const bin = script(
      "dl-size-err.sh",
      `echo "${SIZE_PREFIX}downloading:5000" >&2\nprintf 'PART'\necho "ERROR: HTTP Error 503: Service Unavailable" >&2\nexit 1`,
    );
    const download = startDownload("https://www.tiktok.com/@u/video/7", "h264_540p", { bin, maxMs: 5000 });
    expect(await download.size).toBe(5000);
    expect(await download.exited).toBe(1);
    expect(await download.stderr).toBe("ERROR: HTTP Error 503: Service Unavailable\n");
  });

  test("startDownload resuelve size a undefined al instante si el tamaño llega como NA", async () => {
    const bin = script("dl-na.sh", `echo "${SIZE_PREFIX}downloading:NA" >&2\nsleep 2`);
    const started = Date.now();
    const download = startDownload("https://www.tiktok.com/@u/video/7", "h264_540p", { bin, maxMs: 5000 });
    expect(await download.size).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(1000);
    download.kill();
    await download.exited;
  });

  test("startDownload guarda lo que yt-dlp escribe en su salida de error", async () => {
    const bin = script("dl-err.sh", `echo "ERROR: HTTP Error 403: Forbidden" >&2; exit 1`);
    const download = startDownload("https://www.tiktok.com/@u/video/7", "h264_540p", { bin, maxMs: 5000 });
    expect(await download.exited).toBe(1);
    expect(await download.stderr).toBe("ERROR: HTTP Error 403: Forbidden\n");
  });

  test("startDownload mata una descarga que supera su tiempo máximo", async () => {
    const bin = script("dl-hang.sh", "exec sleep 5");
    const started = Date.now();
    const download = startDownload("https://www.tiktok.com/@u/video/7", "h264_540p", { bin, maxMs: 200 });
    await download.exited;
    expect(Date.now() - started).toBeLessThan(2000);
  });

  test("para Instagram usa solo --use-extractors instagram y lee http_headers", async () => {
    const argsFile = join(dir, "ig-args.txt");
    const bin = script(
      "ig-ok.sh",
      `printf '%s' "$*" > "${argsFile}"\nprintf '%s' '{"id":"Dfp2916y8mk","http_headers":{"Referer":"https://www.instagram.com/","User-Agent":"UA"},"formats":[{"format_id":"1","url":"https://scontent.cdninstagram.com/v.mp4"}]}'`,
    );
    const result = await runYtdlp("https://www.instagram.com/instagram/reel/Dfp2916y8mk/", {
      bin,
      timeoutMs: 5000,
      pluginDir: "/app/plugins",
    });
    expect(result).toEqual({
      ok: true,
      info: {
        id: "Dfp2916y8mk",
        headers: { Referer: "https://www.instagram.com/", "User-Agent": "UA" },
        formats: [{ format_id: "1", url: "https://scontent.cdninstagram.com/v.mp4" }],
      },
    });
    const passed = await Bun.file(argsFile).text();
    expect(passed).toContain(`--use-extractors ${INSTAGRAM_EXTRACTORS}`);
    expect(passed).not.toContain("--plugin-dirs");
    expect(passed).not.toContain("impersonate");
  });

  test("mata el proceso que se cuelga", async () => {
    const bin = script("hang.sh", "exec sleep 5");
    const started = Date.now();
    const result = await runYtdlp("https://www.tiktok.com/@u/video/1", { bin, timeoutMs: 200, pluginDir: "/app/plugins" });
    expect(result.ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
