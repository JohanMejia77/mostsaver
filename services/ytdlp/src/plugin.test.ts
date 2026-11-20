import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The yt-dlp plugin for photo posts, run against the real yt-dlp with the
 * post's page replaced by a fixture (no network). yt-dlp's zipapp and Python
 * are in the service's image, so this runs there:
 *   docker run --rm -v "$PWD/services/ytdlp:/work" -w /work --entrypoint bun infra-ytdlp test src/plugin.test.ts
 * Elsewhere it is skipped.
 */
const YTDLP = process.env.YTDLP_BIN ?? "/usr/local/bin/yt-dlp";
const PLUGIN = join(import.meta.dir, "../plugins/todosaver/yt_dlp_plugins/extractor/todosaver_tiktok.py");
const isZipapp = (path: string) => existsSync(path) && readFileSync(path).includes(Buffer.from("PK\u0003\u0004"));
const available = Boolean(Bun.which("python3")) && isZipapp(YTDLP);

const HARNESS = `
import importlib.util, json, sys
sys.path.insert(0, sys.argv[1])
spec = importlib.util.spec_from_file_location('todosaver_tiktok', sys.argv[2])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
from yt_dlp import YoutubeDL
fixture = json.loads(sys.argv[3])
IE = module.TodoSaverTikTokPhotoIE
calls = []
def fake(self, url, video_id, fatal=True):
    calls.append(url)
    return fixture['post'], fixture['status']
IE._extract_web_data_and_status = fake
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
    formats: { format_id: string; url: string; ext: string; vcodec: string }[];
    todosaver_photos: { urls: string[]; width: number; height: number }[];
  };
};

function extract(fixture: Record<string, unknown>): Outcome {
  const run = Bun.spawnSync(["python3", "-I", "-c", HARNESS, YTDLP, PLUGIN, JSON.stringify(fixture)], {
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
  });
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  return JSON.parse(run.stdout.toString()) as Outcome;
}

const ID = "7686564662686649608";
const URL_ = `https://www.tiktok.com/@someone/photo/${ID}`;
const CDN = "https://p16-common-sign.tiktokcdn.com/tos-alisg-i-photomode-sg";
const SOUND = "https://v77.tiktokcdn.com/abc/video/tos/sound/?a=1233&mime_type=audio_mpeg";
const post = (music: Record<string, unknown> | undefined) => ({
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
});

describe.skipIf(!available)("plugin de yt-dlp para publicaciones de fotos", () => {
  test("toma solo enlaces /photo/ y pide la página /video/ de la publicación, como yt-dlp para un video", () => {
    const outcome = extract({
      url: URL_,
      post: post({ id: "1", title: "original sound", playUrl: SOUND, duration: 28 }),
      status: 0,
      links: [URL_, "https://www.tiktok.com/@someone/video/1", "https://vm.tiktok.com/ZMabc/", "https://m.tiktok.com/@someone/photo/1"],
    });
    expect(outcome.suitable).toEqual({
      [URL_]: true,
      "https://www.tiktok.com/@someone/video/1": false,
      "https://vm.tiktok.com/ZMabc/": false,
      "https://m.tiktok.com/@someone/photo/1": true,
    });
    expect(outcome.calls).toEqual([`https://www.tiktok.com/@someone/video/${ID}`]);
    expect(outcome.ok).toBe(true);
  });

  test("devuelve cada foto con sus URLs y su tamaño, y el sonido completo como formato de audio", () => {
    const outcome = extract({ url: URL_, post: post({ id: "1", title: "original sound", playUrl: SOUND, duration: 28 }), status: 0 });
    const info = outcome.info!;
    expect(info.id).toBe(ID);
    expect(info.todosaver_photos).toEqual([
      { urls: [`${CDN}/a~tplv-photomode-image.jpeg?x=1`, `${CDN}/a~tplv-photomode-image.webp?x=2`], width: 1080, height: 1440 },
      { urls: [`${CDN}/b~tplv-photomode-image.jpeg?x=3`], width: 1440, height: 1920 },
    ]);
    expect(info.formats).toEqual([expect.objectContaining({ format_id: "audio", url: SOUND, ext: "mp3", vcodec: "none" })]);
    expect(info.duration).toBe(28);
  });

  test("sin sonido: las fotos y ningún formato", () => {
    const info = extract({ url: URL_, post: post(undefined), status: 0 }).info!;
    expect(info.todosaver_photos).toHaveLength(2);
    expect(info.formats ?? []).toEqual([]);
  });

  test("privadas o borradas: errores que el servicio entiende", () => {
    const hidden = extract({ url: URL_, post: {}, status: 10222 });
    expect(hidden.ok).toBe(false);
    expect(hidden.error).toMatch(/private/i);
    const gone = extract({ url: URL_, post: {}, status: 10204 });
    expect(gone.error).toMatch(/not available, status code 10204/);
  });
});
