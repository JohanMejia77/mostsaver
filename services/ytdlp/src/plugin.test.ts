import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveArgs } from "./ytdlp";

/**
 * The service's yt-dlp plugin, run against the real yt-dlp with the post's
 * page replaced by a fixture (no network). yt-dlp (unpacked in /opt/yt-dlp)
 * and Python are in the service's image, so this runs there:
 *   docker run --rm -v "$PWD/services/ytdlp:/work" -w /work --entrypoint bun infra-ytdlp test src/plugin.test.ts
 * Elsewhere it is skipped.
 */
const YTDLP = process.env.YTDLP_BIN ?? "/usr/local/bin/yt-dlp";
/** Where Python imports yt_dlp from: the image's unpacked copy, or a zipapp. */
const YTDLP_HOME = process.env.YTDLP_HOME ?? "/opt/yt-dlp";
const PLUGIN_DIR = join(import.meta.dir, "../plugins");
const PLUGIN = join(PLUGIN_DIR, "mostsaver/yt_dlp_plugins/extractor/mostsaver_tiktok.py");
const isZipapp = (path: string) => existsSync(path) && readFileSync(path).includes(Buffer.from("PK\u0003\u0004"));
const importable = (path: string) => existsSync(join(path, "yt_dlp", "__init__.py")) || isZipapp(path);
const available = Boolean(Bun.which("python3")) && existsSync(YTDLP) && importable(YTDLP_HOME);

const HARNESS = `
import importlib.util, json, sys
sys.path.insert(0, sys.argv[1])
spec = importlib.util.spec_from_file_location('mostsaver_tiktok', sys.argv[2])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
from yt_dlp import YoutubeDL
fixture = json.loads(sys.argv[3])
calls = []
def fake(self, url, video_id, fatal=True):
    calls.append(url)
    return fixture['post'], fixture['status']
# Both extractors read posts through this one method.
module.MostSaverTikTokIE._extract_web_data_and_status = fake
IE = getattr(module, fixture['ie'])
out = {'suitable': {link: bool(IE.suitable(link)) for link in fixture.get('links', [])}}
with YoutubeDL({'quiet': True, 'no_warnings': True}) as ydl:
    try:
        info = IE(ydl).extract(fixture['url'])
        out.update(ok=True, info=YoutubeDL.sanitize_info(info), calls=calls)
    except Exception as error:
        out.update(ok=False, error=str(error), calls=calls)
print(json.dumps(out))
`;

type Outcome = {
  suitable: Record<string, boolean>;
  ok: boolean;
  calls: string[];
  error?: string;
  info?: {
    id: string;
    duration?: number;
    formats: { format_id: string; url: string; ext: string; vcodec: string; acodec?: string; mostsaver_audio_file_id?: string }[];
    mostsaver_play_urls?: string[];
    mostsaver_dash_audios?: { urls: string[]; acodec?: string; bitrate?: number; quality?: number; file_id?: string }[];
    mostsaver_photos?: { urls: string[]; width: number; height: number }[];
    mostsaver_story: boolean;
  };
};

type Extractor = "MostSaverTikTokIE" | "MostSaverTikTokPhotoIE";

function extract(ie: Extractor, fixture: Record<string, unknown>): Outcome {
  // -I ignores PYTHONDONTWRITEBYTECODE: -B keeps Python from leaving a __pycache__ next to the plugin.
  const run = Bun.spawnSync(["python3", "-I", "-B", "-c", HARNESS, YTDLP_HOME, PLUGIN, JSON.stringify({ ie, ...fixture })], {
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
  });
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  return JSON.parse(run.stdout.toString()) as Outcome;
}

const ID = "7686564662686649608";
const URL_ = `https://www.tiktok.com/@someone/photo/${ID}`;
const VIDEO_URL = `https://www.tiktok.com/@someone/video/${ID}`;
const CDN = "https://p16-common-sign.tiktokcdn.com/tos-alisg-i-photomode-sg";
const SOUND = "https://v77.tiktokcdn.com/abc/video/tos/sound/?a=1233&mime_type=audio_mpeg";
const PLAY = "https://v16-webapp-prime.tiktok.com/video/tos/alisg/clip/?a=1988&mime_type=video_mp4";
/** What TikTok's page says of a story: when it expires, in milliseconds. */
const STORY = { story: { ExpiredAt: "1795388001000", Viewed: false, TotalComments: "0", IsOfficial: false, ViewerCount: "0" } };
const post = (music: Record<string, unknown> | undefined, extra: Record<string, unknown> = {}) => ({
  id: ID,
  desc: "a photo post",
  author: { uniqueId: "someone", nickname: "Someone" },
  imagePost: {
    images: [
      { imageURL: { urlList: [`${CDN}/a~tplv-photomode-image.jpeg?x=1`, `${CDN}/a~tplv-photomode-image.webp?x=2`] }, imageWidth: 1080, imageHeight: 1440 },
      { imageURL: { urlList: [`${CDN}/b~tplv-photomode-image.jpeg?x=3`] }, imageWidth: 1440, imageHeight: 1920 },
    ],
  },
  video: { playAddr: "", duration: 0, cover: `${CDN}/a~tplv-photomode-image.jpeg?x=1` },
  ...(music ? { music } : {}),
  ...extra,
});
const videoPost = (extra: Record<string, unknown> = {}) => ({
  id: ID,
  desc: "a video",
  author: { uniqueId: "someone", nickname: "Someone" },
  video: { playAddr: PLAY, width: 576, height: 1024, duration: 10 },
  music: { id: "2", title: "original sound", playUrl: SOUND, duration: 10 },
  ...extra,
});

describe.skipIf(!available)("plugin de yt-dlp para publicaciones de fotos", () => {
  test("toma solo enlaces /photo/ y pide la página /video/ de la publicación, como yt-dlp para un video", () => {
    const outcome = extract("MostSaverTikTokPhotoIE", {
      url: URL_,
      post: post({ id: "1", title: "original sound", playUrl: SOUND, duration: 28 }),
      status: 0,
      links: [URL_, VIDEO_URL, "https://vm.tiktok.com/ZMabc/", "https://m.tiktok.com/@someone/photo/1"],
    });
    expect(outcome.suitable).toEqual({
      [URL_]: true,
      [VIDEO_URL]: false,
      "https://vm.tiktok.com/ZMabc/": false,
      "https://m.tiktok.com/@someone/photo/1": true,
    });
    expect(outcome.calls).toEqual([VIDEO_URL]);
    expect(outcome.ok).toBe(true);
  });

  test("devuelve cada foto con sus URLs y su tamaño, y el sonido completo como formato de audio", () => {
    const outcome = extract("MostSaverTikTokPhotoIE", {
      url: URL_,
      post: post({ id: "1", title: "original sound", playUrl: SOUND, duration: 28 }),
      status: 0,
    });
    const info = outcome.info!;
    expect(info.id).toBe(ID);
    expect(info.mostsaver_photos).toEqual([
      { urls: [`${CDN}/a~tplv-photomode-image.jpeg?x=1`, `${CDN}/a~tplv-photomode-image.webp?x=2`], width: 1080, height: 1440 },
      { urls: [`${CDN}/b~tplv-photomode-image.jpeg?x=3`], width: 1440, height: 1920 },
    ]);
    expect(info.formats).toEqual([expect.objectContaining({ format_id: "audio", url: SOUND, ext: "mp3", vcodec: "none" })]);
    expect(info.duration).toBe(28);
    expect(info.mostsaver_story).toBe(false);
  });

  test("sin sonido: las fotos y ningún formato", () => {
    const info = extract("MostSaverTikTokPhotoIE", { url: URL_, post: post(undefined), status: 0 }).info!;
    expect(info.mostsaver_photos).toHaveLength(2);
    expect(info.formats ?? []).toEqual([]);
  });

  test("privadas o borradas: errores que el servicio entiende", () => {
    const hidden = extract("MostSaverTikTokPhotoIE", { url: URL_, post: {}, status: 10222 });
    expect(hidden.ok).toBe(false);
    expect(hidden.error).toMatch(/private/i);
    const gone = extract("MostSaverTikTokPhotoIE", { url: URL_, post: {}, status: 10204 });
    expect(gone.error).toMatch(/not available, status code 10204/);
  });
});

describe.skipIf(!available)("plugin de yt-dlp para enlaces /video/ (videos, fotos e historias)", () => {
  test("toma los enlaces que toma el extractor de TikTok de yt-dlp, no los /photo/", () => {
    const outcome = extract("MostSaverTikTokIE", {
      url: VIDEO_URL,
      post: videoPost(),
      status: 0,
      links: [VIDEO_URL, URL_, "https://vm.tiktok.com/ZMabc/", `https://www.tiktok.com/embed/${ID}`],
    });
    expect(outcome.suitable).toEqual({
      [VIDEO_URL]: true,
      [URL_]: false,
      "https://vm.tiktok.com/ZMabc/": false,
      [`https://www.tiktok.com/embed/${ID}`]: true,
    });
    expect(outcome.calls).toEqual([VIDEO_URL]);
  });

  test("un video sale como lo da yt-dlp, sin fotos, y no es una historia", () => {
    const MIRROR = "https://v19-webapp-prime.tiktok.com/video/tos/alisg/clip/?a=1988&mime_type=video_mp4";
    const postWithMirrors = videoPost({
      video: {
        ...videoPost().video,
        PlayAddrStruct: { UrlList: [PLAY, MIRROR, "https://www.tiktok.com/aweme/v1/play/"] },
      },
    });
    const info = extract("MostSaverTikTokIE", { url: VIDEO_URL, post: postWithMirrors, status: 0 }).info!;
    expect(info.formats).toEqual(
      expect.arrayContaining([expect.objectContaining({ format_id: "play", url: PLAY, vcodec: "h264" })]),
    );
    expect(info.mostsaver_play_urls).toEqual([PLAY, MIRROR]);
    expect(info.mostsaver_photos).toBeUndefined();
    expect(info.mostsaver_story).toBe(false);
  });

  test("un video DASH marca las pistas de video sin audio y expone bitrateAudioInfo sin www.tiktok.com", () => {
    const V16 = "https://v16-webapp-prime.tiktok.com/video/tos/alisg/v1080/media-video-hvc1/?a=1988";
    const V19 = "https://v19-webapp-prime.tiktok.com/video/tos/alisg/v1080/media-video-hvc1/?a=1988";
    const AV1 = "https://v16-webapp-prime.tiktok.com/video/tos/alisg/v1080/media-video-av01/?a=1988";
    const A16 = "https://v16-webapp-prime.tiktok.com/video/tos/alisg/a64/media-audio-und-mp4a/?a=1988";
    const A19 = "https://v19-webapp-prime.tiktok.com/video/tos/alisg/a64/media-audio-und-mp4a/?a=1988";
    const dashPost = videoPost({
      video: {
        ...videoPost().video,
        bitrateInfo: [
          {
            Bitrate: 1253035,
            CodecType: "h265_hvc1",
            Format: "dash",
            VideoExtra: JSON.stringify({ format: "dash", audio_file_id: "aud-64" }),
            PlayAddr: {
              Width: 1080,
              Height: 1920,
              UrlKey: "v1_bytevc1_1080p_1253035",
              UrlList: [V16, V19, "https://www.tiktok.com/aweme/v1/play/"],
            },
          },
          {
            Bitrate: 1100000,
            CodecType: "av01",
            Format: "dash",
            VideoExtra: JSON.stringify({ format: "dash", audio_file_id: "aud-64" }),
            PlayAddr: {
              Width: 1080,
              Height: 1920,
              UrlKey: "v1_av01_1080p_1100000",
              UrlList: [AV1],
            },
          },
          {
            Bitrate: 492616,
            CodecType: "h264",
            Format: "mp4",
            PlayAddr: {
              Width: 576,
              Height: 1024,
              UrlKey: "v1_h264_540p_492616",
              UrlList: [PLAY],
            },
          },
        ],
        bitrateAudioInfo: [
          {
            Bitrate: 64906,
            AudioQuality: 6,
            Format: "dash",
            AudioFormat: "dash",
            MediaType: "audio",
            FileId: "aud-64",
            UrlList: {
              MainUrl: A16,
              BackupUrl: A19,
              FallbackUrl: "https://www.tiktok.com/aweme/v1/play/?file_id=aud-64",
            },
          },
        ],
      },
    });
    const info = extract("MostSaverTikTokIE", { url: VIDEO_URL, post: dashPost, status: 0 }).info!;
    const hevc = info.formats.find((f) => f.url === V16);
    const av1 = info.formats.find((f) => f.url === AV1);
    const prog = info.formats.find((f) => f.url === PLAY);
    expect(hevc).toMatchObject({ acodec: "none", mostsaver_audio_file_id: "aud-64" });
    expect(av1).toMatchObject({ acodec: "none", mostsaver_audio_file_id: "aud-64" });
    expect(prog?.acodec).toBe("aac");
    expect(prog?.mostsaver_audio_file_id).toBeUndefined();
    expect(info.mostsaver_dash_audios).toEqual([
      { urls: [A16, A19], acodec: "aac", bitrate: 64906, quality: 6, file_id: "aud-64" },
    ]);
  });

  test("una historia de video lo dice", () => {
    const info = extract("MostSaverTikTokIE", { url: VIDEO_URL, post: videoPost(STORY), status: 0 }).info!;
    expect(info.formats.some((format) => format.format_id === "play")).toBe(true);
    expect(info.mostsaver_story).toBe(true);
  });

  test("una historia de foto, que llega por /video/: sus fotos, y que es una historia", () => {
    // Photo stories have no sound to play (`playUrl` is empty): no formats at all.
    const music = { id: "0", title: "original sound", playUrl: "" };
    const info = extract("MostSaverTikTokIE", { url: VIDEO_URL, post: post(music, STORY), status: 0 }).info!;
    expect(info.mostsaver_photos).toHaveLength(2);
    expect(info.mostsaver_photos?.[0]).toEqual({
      urls: [`${CDN}/a~tplv-photomode-image.jpeg?x=1`, `${CDN}/a~tplv-photomode-image.webp?x=2`],
      width: 1080,
      height: 1440,
    });
    expect(info.formats ?? []).toEqual([]);
    expect(info.mostsaver_story).toBe(true);
  });

  test("privados o borrados: los errores del extractor de TikTok, que el servicio ya entiende", () => {
    const hidden = extract("MostSaverTikTokIE", { url: VIDEO_URL, post: {}, status: 10216 });
    expect(hidden.ok).toBe(false);
    expect(hidden.error).toMatch(/permission to view this post/i);
    const gone = extract("MostSaverTikTokIE", { url: VIDEO_URL, post: {}, status: 10204 });
    expect(gone.error).toMatch(/IP address is blocked/i);
  });

  test("con los argumentos del servicio, yt-dlp da cada enlace al extractor del plugin que le toca", () => {
    // A dead local proxy keeps yt-dlp off the network: its error names the extractor that took the link.
    const takenBy = (link: string) => {
      const run = Bun.spawnSync(
        [YTDLP, ...resolveArgs(PLUGIN_DIR), "--proxy", "http://127.0.0.1:9/", "--socket-timeout", "2", "--", link],
        { env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } },
      );
      return /ERROR: \[([\w.]+)\]/.exec(run.stderr.toString())?.[1];
    };
    expect(takenBy(VIDEO_URL)).toBe("MostSaverTikTok");
    expect(takenBy(URL_)).toBe("MostSaverTikTokPhoto");
    expect(takenBy("https://vt.tiktok.com/ZS9abc/")).toBe("vm.tiktok");
  });
});
