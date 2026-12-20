import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createByteBudget } from "./mux";
import {
  MAX_MUX_BYTES,
  MAX_TRANSCODE_SECONDS,
  PARALLEL_PROBES,
  SLIDESHOW_ENCODE_RAM,
  TRANSCODE_HD_ENCODE_RAM,
  TRANSCODE_SD_ENCODE_RAM,
  type RendererOptions,
  createRenderer,
  isPipeStreamableMp4,
  transcodeArgs,
} from "./render";
import { planCompactSlideshow, planPasses, planSlideshow } from "./slideshow";
import { createSlots } from "./slots";

const CDN = "https://p16-common-sign.tiktokcdn.com/tos/";
const SOUND = "https://v77.tiktokcdn.com/abc/?mime_type=audio_mp4";

const dir = mkdtempSync(join(tmpdir(), "render-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const work = () => mkdtempSync(join(dir, "work-"));

type Served = { bytes: Uint8Array<ArrayBuffer>; type: string; status?: number };

/** A fetch that serves files by URL and counts the requests. */
function server(files: Record<string, Served | "hang">) {
  const requests: string[] = [];
  const doFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push(url);
    const file = files[url];
    if (file === "hang") {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    }
    if (!file) return new Response("Not found", { status: 404 });
    return new Response(file.bytes, { status: file.status ?? 200, headers: { "content-type": file.type } });
  }) as typeof fetch;
  return { doFetch, requests };
}

function renderer(over: Partial<RendererOptions> & { tmpDir: string }) {
  const logs: string[] = [];
  const instance = createRenderer({
    ffmpeg: "ffmpeg",
    ffprobe: "ffprobe",
    slots: createSlots(2),
    slotWaitMs: 1000,
    maxMs: 60_000,
    keepMs: 60_000,
    maxKept: 8,
    maxPhotoBytes: 1 << 20,
    maxAudioBytes: 1 << 22,
    threads: 2,
    log: (line) => logs.push(line),
    ...over,
  });
  return { instance, logs };
}

const JPEG_HEAD = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);

describe("createRenderer: fallos antes de ffmpeg", () => {
  test("una foto que no llega hace fallar el video, con el motivo y sin la URL; luego se puede reintentar", async () => {
    const tmp = work();
    const { doFetch, requests } = server({
      [`${CDN}1.jpeg`]: { bytes: JPEG_HEAD, type: "image/jpeg" },
      [`${CDN}2.jpeg`]: { bytes: new Uint8Array([1]), type: "text/plain", status: 403 },
    });
    const { instance, logs } = renderer({ tmpDir: tmp, fetch: doFetch });
    const source = { photos: [{ url: `${CDN}1.jpeg`, ext: "jpg" }, { url: `${CDN}2.jpeg`, ext: "jpg" }] };
    expect(await instance.start("a", source).done).toEqual({ ok: false, reason: "render: photo HTTP 403" });
    expect(logs).toEqual(["ytdlp: video failed: render: photo HTTP 403"]);
    expect(logs.join(" ")).not.toContain("tiktokcdn");
    expect(readdirSync(tmp)).toEqual([]);
    expect(instance.size()).toBe(0);
    await instance.start("a", source).done;
    expect(requests.filter((url) => url.endsWith("1.jpeg"))).toHaveLength(2);
  });

  test("algo que no es una imagen o una URL fuera de TikTok no se usa", async () => {
    const tmp = work();
    const { doFetch } = server({ [`${CDN}1.jpeg`]: { bytes: new TextEncoder().encode("<html>"), type: "text/html" } });
    const { instance } = renderer({ tmpDir: tmp, fetch: doFetch });
    expect(await instance.start("a", { photos: [{ url: `${CDN}1.jpeg`, ext: "jpg" }] }).done).toEqual({
      ok: false,
      reason: "render: not an image",
    });
    expect(await instance.start("b", { photos: [{ url: "https://evil.example/1.jpeg", ext: "jpg" }] }).done).toEqual({
      ok: false,
      reason: "render: photo off cdn",
    });
  });

  test("sin turno libre → busy sin descargar nada", async () => {
    const slots = createSlots(1);
    await slots.acquire(10);
    const { doFetch, requests } = server({});
    const { instance } = renderer({ tmpDir: work(), fetch: doFetch, slots, slotWaitMs: 20 });
    expect(await instance.start("a", { photos: [{ url: `${CDN}1.jpeg`, ext: "jpg" }] }).done).toEqual({
      ok: false,
      reason: "render: busy",
    });
    expect(requests).toHaveLength(0);
  });

  test("un servidor que no contesta agota el tiempo del render", async () => {
    const tmp = work();
    const { doFetch } = server({ [`${CDN}1.jpeg`]: "hang" });
    const { instance } = renderer({ tmpDir: tmp, fetch: doFetch, maxMs: 50 });
    expect(await instance.start("a", { photos: [{ url: `${CDN}1.jpeg`, ext: "jpg" }] }).done).toEqual({
      ok: false,
      reason: "render: timed out",
    });
    expect(readdirSync(tmp)).toEqual([]);
  });

  test("un sonido de más de 10 minutos no se convierte en video", async () => {
    const ffprobe = join(dir, "ffprobe-long");
    // A sound of 601 s; photos read as 1080×1920.
    writeFileSync(
      ffprobe,
      `#!/bin/sh\ncase "$*" in\n  *a:0*) echo '{"streams":[{"codec_name":"aac","sample_rate":"1000"}],"frames":[{"nb_samples":601000}]}' ;;\n  *) echo '{"streams":[{"width":1080,"height":1920}]}' ;;\nesac\n`,
    );
    chmodSync(ffprobe, 0o755);
    const { doFetch } = server({
      [`${CDN}1.jpeg`]: { bytes: JPEG_HEAD, type: "image/jpeg" },
      [SOUND]: { bytes: new Uint8Array([0, 0, 0, 0x18]), type: "audio/x-m4a" },
    });
    const { instance } = renderer({ tmpDir: work(), fetch: doFetch, ffprobe });
    expect(await instance.start("a", { photos: [{ url: `${CDN}1.jpeg`, ext: "jpg" }], audio: SOUND }).done).toEqual({
      ok: false,
      reason: "render: too long",
    });
  });

  test("las fotos se miden de pocas en pocas: nunca más de PARALLEL_PROBES ffprobe a la vez", async () => {
    const log = join(dir, "probes.log");
    const ffprobe = join(dir, "ffprobe-slow");
    // Each run notes its start and end; the 601 s sound stops the render right after the probes.
    writeFileSync(
      ffprobe,
      `#!/bin/sh\necho start >> '${log}'\nsleep 0.1\necho end >> '${log}'\ncase "$*" in\n  *a:0*) echo '{"streams":[{"codec_name":"aac","sample_rate":"1000"}],"frames":[{"nb_samples":601000}]}' ;;\n  *) echo '{"streams":[{"width":1080,"height":1920}]}' ;;\nesac\n`,
    );
    chmodSync(ffprobe, 0o755);
    const photos = Array.from({ length: 9 }, (_, n) => ({ url: `${CDN}p${n}.jpeg`, ext: "jpg" }));
    const { doFetch } = server({
      ...Object.fromEntries(photos.map((photo) => [photo.url, { bytes: JPEG_HEAD, type: "image/jpeg" }])),
      [SOUND]: { bytes: new Uint8Array([0, 0, 0, 0x18]), type: "audio/x-m4a" },
    });
    const { instance } = renderer({ tmpDir: work(), fetch: doFetch, ffprobe });
    expect(await instance.start("a", { photos, audio: SOUND }).done).toEqual({ ok: false, reason: "render: too long" });

    const lines = readFileSync(log, "utf8").trim().split("\n");
    let running = 0;
    let most = 0;
    for (const line of lines) {
      running += line === "start" ? 1 : -1;
      most = Math.max(most, running);
    }
    expect(lines.filter((line) => line === "start")).toHaveLength(10);
    expect(most).toBeLessThanOrEqual(PARALLEL_PROBES);
    expect(most).toBeGreaterThan(1);
  });
});

describe("createRenderer: en varias pasadas", () => {
  test("si la expansión P-skip falla (p. ej. salida no válida), recurre a las pasadas completas y unión; solo queda el video y el avance llega a 1", async () => {
    const log = join(dir, "ffmpeg-passes.log");
    const ffprobe = join(dir, "ffprobe-4s");
    writeFileSync(
      ffprobe,
      `#!/bin/sh\ncase "$*" in\n  *a:0*) echo '{"streams":[{"codec_name":"aac","sample_rate":"1000"}],"frames":[{"nb_samples":4000}]}' ;;\n  *) echo '{"streams":[{"width":1080,"height":1920}]}' ;;\nesac\n`,
    );
    // Notes each call (and the join's list), reports its -frames:v as progress and writes a non-H.264 stub (triggering fallback).
    const ffmpeg = join(dir, "ffmpeg-fake");
    writeFileSync(
      ffmpeg,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nout=""; frames=""; prev=""\nfor a in "$@"; do [ "$prev" = "-frames:v" ] && frames="$a"; prev="$a"; out="$a"; done\ncase "$*" in *"-f concat"*) cat "$(dirname "$out")/passes.ffconcat" >> '${log}' ;; esac\n[ -n "$frames" ] && echo "frame=$frames"\necho "progress=end"\nprintf 'x' > "$out"\n`,
    );
    chmodSync(ffprobe, 0o755);
    chmodSync(ffmpeg, 0o755);
    const photos = Array.from({ length: 5 }, (_, n) => ({ url: `${CDN}q${n}.jpeg`, ext: "jpg" }));
    const { doFetch } = server({
      ...Object.fromEntries(photos.map((photo) => [photo.url, { bytes: JPEG_HEAD, type: "image/jpeg" }])),
      [SOUND]: { bytes: new Uint8Array([0, 0, 0, 0x18]), type: "audio/x-m4a" },
    });
    const tmp = work();
    const { instance } = renderer({ tmpDir: tmp, fetch: doFetch, ffprobe, ffmpeg, photosPerPass: 2 });
    const job = instance.start("p", { photos, audio: SOUND });
    const seen: number[] = [];
    const watch = setInterval(() => seen.push(job.progress), 1);
    const outcome = await job.done;
    clearInterval(watch);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const passes = planPasses(planSlideshow(4, 5), 2);
    const lines = readFileSync(log, "utf8").trim().split("\n");
    const calls = lines.filter((line) => line.startsWith("-hide_banner"));
    // First call tried compact P-skip (saw stub 'x' -> cleanly fell back to full passes + concat join).
    expect(calls).toHaveLength(1 + passes.length + 1);
    expect(calls[0]).toContain(`-frames:v ${planCompactSlideshow(passes[0].plan).frames} `);
    expect(calls[0]).toContain("-f h264");
    const fallbackCalls = calls.slice(1);
    passes.forEach((pass, n) => {
      expect(fallbackCalls[n]).toContain(`-frames:v ${pass.plan.frames} `);
      expect(fallbackCalls[n]).toEndWith(`/pass-${n + 1}.mp4`);
      // Video only: the sound goes in at the join.
      expect(fallbackCalls[n]).not.toContain("/sound");
    });
    expect(fallbackCalls[passes.length]).toContain("-f concat -protocol_whitelist file -i ");
    expect(fallbackCalls[passes.length]).toContain("-c:a copy");
    expect(lines.slice(-4)).toEqual(["ffconcat version 1.0", "file pass-1.mp4", "file pass-2.mp4", "file pass-3.mp4"]);
    expect(readdirSync(dirname(outcome.path))).toEqual(["video.mp4"]);
    expect(job.progress).toBe(1);
    expect(seen.every((value, n) => n === 0 || value >= seen[n - 1])).toBe(true);
  });
});

describe.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))("createRenderer con ffmpeg real", () => {
  const media = mkdtempSync(join(dir, "media-"));
  const make = (args: string[], file: string): Uint8Array<ArrayBuffer> => {
    const path = join(media, file);
    const run = Bun.spawnSync(["ffmpeg", "-hide_banner", "-loglevel", "error", ...args, "-y", path]);
    if (run.exitCode !== 0) throw new Error(run.stderr.toString());
    return new Uint8Array(readFileSync(path));
  };
  const red = make(["-f", "lavfi", "-i", "color=c=red:s=1080x1440", "-frames:v", "1"], "red.jpg");
  const blue = make(["-f", "lavfi", "-i", "color=c=blue:s=1080x1080", "-frames:v", "1"], "blue.jpg");
  const m4a = make(["-f", "lavfi", "-i", "sine=duration=3", "-c:a", "aac", "-f", "ipod"], "sound.m4a");
  const mp3 = make(["-f", "lavfi", "-i", "sine=duration=2", "-c:a", "libmp3lame"], "sound.mp3");
  const files = {
    [`${CDN}red.jpeg`]: { bytes: red, type: "image/jpeg" },
    [`${CDN}blue.jpeg`]: { bytes: blue, type: "image/jpeg" },
    [SOUND]: { bytes: m4a, type: "audio/x-m4a" },
    "https://v58.tiktokcdn.com/s/?mime_type=audio_mpeg": { bytes: mp3, type: "audio/mpeg" },
  };
  const photos = [
    { url: `${CDN}red.jpeg`, ext: "jpg" },
    { url: `${CDN}blue.jpeg`, ext: "jpg" },
  ];
  const probe = (path: string) =>
    JSON.parse(
      Bun.spawnSync([
        "ffprobe", "-v", "error", "-count_frames", "-show_entries",
        "stream=codec_type,codec_name,width,height,r_frame_rate,nb_read_frames:format=duration", "-of", "json", path,
      ]).stdout.toString(),
    ) as { streams: Record<string, string | number>[]; format: { duration: string } };

  test("hace el video con el sonido completo, informa del progreso y comparte el trabajo", async () => {
    const tmp = work();
    const { doFetch, requests } = server(files);
    const { instance } = renderer({ tmpDir: tmp, fetch: doFetch });
    const job = instance.start("t1", { photos, audio: SOUND });
    expect(instance.start("t1", { photos, audio: SOUND })).toBe(job);
    const seen: number[] = [];
    const watch = setInterval(() => seen.push(job.progress), 5);
    const outcome = await job.done;
    clearInterval(watch);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(job.progress).toBe(1);
    expect(seen.every((value, n) => n === 0 || value >= seen[n - 1])).toBe(true);
    expect(requests.sort()).toEqual([SOUND, `${CDN}blue.jpeg`, `${CDN}red.jpeg`].sort());
    // Only the video is left: the photos and the sound went once it was made.
    expect(readdirSync(dirname(outcome.path))).toEqual(["video.mp4"]);
    expect(outcome.size).toBe(readFileSync(outcome.path).byteLength);

    const info = probe(outcome.path);
    const video = info.streams.find((s) => s.codec_type === "video");
    const audio = info.streams.find((s) => s.codec_type === "audio");
    // 24 fps over the 3 s sound, in the first photo's 3:4 shape (the other one, square, goes over its blurred copy).
    expect(video).toMatchObject({ codec_name: "h264", width: 1080, height: 1440, r_frame_rate: "24/1", nb_read_frames: "72" });
    expect(audio).toMatchObject({ codec_name: "aac" });
    expect(Math.abs(Number(info.format.duration) - 3)).toBeLessThan(0.1);

    instance.delivered("t1");
    expect(existsSync(dirname(outcome.path))).toBe(false);
    expect(instance.size()).toBe(0);
  });

  test("en pasadas de una foto sale el mismo video: todo el sonido, 24 fps y solo el MP4 al final", async () => {
    const tmp = work();
    const { doFetch } = server(files);
    const { instance, logs } = renderer({ tmpDir: tmp, fetch: doFetch, photosPerPass: 1 });
    const job = instance.start("passes", { photos: [...photos, photos[0]], audio: SOUND });
    const seen: number[] = [];
    const watch = setInterval(() => seen.push(job.progress), 5);
    const outcome = await job.done;
    clearInterval(watch);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(logs).toEqual([]);
    expect(job.progress).toBe(1);
    expect(seen.every((value, n) => n === 0 || value >= seen[n - 1])).toBe(true);
    expect(readdirSync(dirname(outcome.path))).toEqual(["video.mp4"]);
    const info = probe(outcome.path);
    expect(info.streams.find((s) => s.codec_type === "video")).toMatchObject({
      codec_name: "h264", width: 1080, height: 1440, r_frame_rate: "24/1", nb_read_frames: "72",
    });
    expect(info.streams.find((s) => s.codec_type === "audio")).toMatchObject({ codec_name: "aac" });
    expect(Math.abs(Number(info.format.duration) - 3)).toBeLessThan(0.1);
  });

  test("un sonido en MP3 pasa a AAC dentro del MP4", async () => {
    const { doFetch } = server(files);
    const { instance } = renderer({ tmpDir: work(), fetch: doFetch });
    const outcome = await instance.start("t", { photos, audio: "https://v58.tiktokcdn.com/s/?mime_type=audio_mpeg" }).done;
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const info = probe(outcome.path);
    expect(info.streams.find((s) => s.codec_type === "audio")).toMatchObject({ codec_name: "aac" });
    expect(info.streams.find((s) => s.codec_type === "video")).toMatchObject({ nb_read_frames: "48" });
  });

  test("sin sonido, cada foto dura 3 s y el video no lleva pista de audio", async () => {
    const { doFetch } = server(files);
    const { instance } = renderer({ tmpDir: work(), fetch: doFetch });
    const outcome = await instance.start("t", { photos }).done;
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const info = probe(outcome.path);
    expect(info.streams.map((s) => s.codec_type)).toEqual(["video"]);
    expect(info.streams[0]).toMatchObject({ nb_read_frames: "144" });
  });

  test("un video que nadie descarga se borra a su tiempo, y solo se guardan los más recientes", async () => {
    const tmp = work();
    const { doFetch } = server(files);
    const { instance } = renderer({ tmpDir: tmp, fetch: doFetch, keepMs: 300, maxKept: 1 });
    const first = await instance.start("one", { photos: [photos[0]] , audio: SOUND }).done;
    const second = await instance.start("two", { photos: [photos[1]], audio: SOUND }).done;
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(existsSync(first.path)).toBe(false);
    expect(existsSync(second.path)).toBe(true);
    await Bun.sleep(400);
    expect(existsSync(second.path)).toBe(false);
    expect(readdirSync(tmp)).toEqual([]);
    expect(instance.size()).toBe(0);
  });
});

describe("startTranscode (Facebook H.264 + AAC)", () => {
  const FB_VID = "https://video.feyp1-1.fna.fbcdn.net/o1/v/t2/f2/1080.mp4";
  const FB_AUD = "https://video.feyp1-1.fna.fbcdn.net/o1/v/t2/f2/audio.m4a";

  test("transcodeArgs bloquea entradas a file/pipe, aplica modo de baja memoria sin lookahead y sintoniza libdav1d", () => {
    const dash = transcodeArgs(
      { video: "/tmp/in.mp4", audio: "/tmp/a.m4a", output: "/tmp/out.mp4" },
      { threads: 2, copyAudio: true, evenDimensions: true, vcodec: "av01.0.08M.08" },
    );
    expect(dash).toContain("-protocol_whitelist");
    // Decoder threads and libdav1d max_frame_delay are explicitly bounded before `-i`.
    expect(dash.indexOf("-threads")).toBeLessThan(dash.indexOf("-i"));
    expect(dash.indexOf("-max_frame_delay")).toBeLessThan(dash.indexOf("-i"));
    expect(dash).toContain("-filter_threads");
    expect(dash).toContain("1:a:0");
    expect(dash).toContain("superfast");
    expect(dash).toContain("24");
    const dashParams = dash[dash.indexOf("-x264-params") + 1];
    expect(dashParams).toContain("aq-mode=2");
    expect(dashParams).toContain("bframes=0");
    expect(dashParams).toContain("rc-lookahead=0");
    expect(dashParams).toContain("sync-lookahead=0");
    expect(dashParams).toContain("partitions=none");
    expect(dashParams).toContain("sliced-threads=1");
    expect(dash).toContain("copy");
    expect(dash).not.toContain("-vf");
    expect(dash).toContain("yuv420p");
    expect(dash).toContain("+faststart");
    expect(dash.at(-1)).toBe("/tmp/out.mp4");

    const single = transcodeArgs(
      { video: "pipe:0", output: "/tmp/out.mp4" },
      { threads: 1, copyAudio: false, evenDimensions: false, duration: 45, vcodec: "vp09.00.40.08", inputProtocol: "pipe" },
    );
    expect(single).toContain("pipe");
    expect(single).not.toContain("-max_frame_delay");
    expect(single).toContain("0:a:0?");
    expect(single).not.toContain("1:a:0");
    expect(single).toContain("-vf");
    expect(single).toContain("superfast");
    expect(single).toContain("25");
    expect(single[single.indexOf("-x264-params") + 1]).not.toContain("sliced-threads=1");
    expect(single).toContain("128k");
  });

  test("isPipeStreamableMp4 distingue MP4 con moov al principio (DASH) frente a mdat primero", () => {
    const box = (type: string, bodyLen: number) => {
      const buf = new Uint8Array(8 + bodyLen);
      new DataView(buf.buffer).setUint32(0, 8 + bodyLen, false);
      for (let i = 0; i < 4; i += 1) buf[4 + i] = type.charCodeAt(i);
      return buf;
    };
    const faststart = new Uint8Array(Buffer.concat([box("ftyp", 16), box("moov", 24), box("mdat", 32)]));
    const nonFaststart = new Uint8Array(Buffer.concat([box("ftyp", 16), box("free", 0), box("mdat", 32)]));
    expect(isPipeStreamableMp4(faststart)).toBe(true);
    expect(isPipeStreamableMp4(nonFaststart)).toBe(false);
    expect(isPipeStreamableMp4(new Uint8Array([1, 2, 3]))).toBe(false);
  });

  test("rechaza URLs fuera de fbcdn.net, HTML, duraciones largas y falta de turno sin ejecutar ffmpeg", async () => {
    const tmp = work();
    const { doFetch, requests } = server({
      [FB_VID]: { bytes: new TextEncoder().encode("<!doctype html>denied"), type: "video/mp4" },
    });
    const { instance } = renderer({ tmpDir: tmp, fetch: doFetch });

    expect(
      await instance.startTranscode("long", { videoUrl: FB_VID, duration: MAX_TRANSCODE_SECONDS + 1 }).done,
    ).toEqual({ ok: false, reason: "render: too long" });
    expect(requests).toHaveLength(0);

    expect(
      await instance.startTranscode("off", { videoUrl: "https://evil.example/v.mp4", duration: 5 }).done,
    ).toEqual({ ok: false, reason: "render: video off cdn" });

    expect(await instance.startTranscode("html", { videoUrl: FB_VID, duration: 5 }).done).toEqual({
      ok: false,
      reason: "render: not video",
    });
    expect(readdirSync(tmp)).toEqual([]);

    const busySlots = createSlots(1);
    await busySlots.acquire(10);
    const { instance: busy } = renderer({ tmpDir: work(), fetch: doFetch, slots: busySlots, slotWaitMs: 20 });
    expect(await busy.startTranscode("b", { videoUrl: FB_VID, duration: 5 }).done).toEqual({
      ok: false,
      reason: "render: busy",
    });
  });

  test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))(
    "con ffmpeg real, transcodifica DASH 1080p + audio a H.264 yuv420p + AAC +faststart, informa progreso y limpia temporales",
    async () => {
      const media = mkdtempSync(join(dir, "transcode-media-"));
      const make = (args: string[], file: string): Uint8Array<ArrayBuffer> => {
        const path = join(media, file);
        const run = Bun.spawnSync(["ffmpeg", "-hide_banner", "-loglevel", "error", ...args, "-y", path]);
        if (run.exitCode !== 0) throw new Error(run.stderr.toString());
        return new Uint8Array(readFileSync(path));
      };
      const dashVideo = make(
        ["-f", "lavfi", "-i", "color=c=blue:s=1080x1920:d=2:r=24", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+frag_keyframe+empty_moov", "-f", "mp4"],
        "dash-v.mp4",
      );
      const dashAudio = make(
        ["-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:a", "aac", "-b:a", "64k", "-movflags", "+frag_keyframe+empty_moov", "-f", "mp4"],
        "dash-a.m4a",
      );
      const { doFetch, requests } = server({
        [FB_VID]: { bytes: dashVideo, type: "video/mp4" },
        [FB_AUD]: { bytes: dashAudio, type: "audio/mp4" },
      });
      const tmp = work();
      // Passing a bogus ffprobe binary proves duration from yt-dlp avoids spawning ffprobe.
      const { instance } = renderer({ tmpDir: tmp, fetch: doFetch, ffprobe: "/nonexistent/ffprobe", maxVideoBytes: 16 << 20 });
      const source = { videoUrl: FB_VID, audioUrl: FB_AUD, copyAudio: true, evenDimensions: true, duration: 2 };
      const job = instance.startTranscode("fb1", source);
      expect(instance.startTranscode("fb1", source)).toBe(job);
      const seen: number[] = [];
      const watch = setInterval(() => seen.push(job.progress), 5);
      const outcome = await job.done;
      clearInterval(watch);
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;

      expect(job.progress).toBe(1);
      expect(seen.every((value, n) => n === 0 || value >= seen[n - 1])).toBe(true);
      expect(requests.sort()).toEqual([FB_AUD, FB_VID].sort());
      // Inputs were deleted immediately; only the transcoded MP4 remains until delivered.
      expect(readdirSync(dirname(outcome.path))).toEqual(["video.mp4"]);
      expect(outcome.size).toBe(readFileSync(outcome.path).byteLength);

      const probe = JSON.parse(
        Bun.spawnSync([
          "ffprobe", "-v", "error", "-show_entries", "stream=codec_type,codec_name,pix_fmt,width,height:format=duration",
          "-of", "json", outcome.path,
        ]).stdout.toString(),
      ) as { streams: Record<string, string | number>[]; format: { duration: string } };
      expect(probe.streams.find((s) => s.codec_type === "video")).toMatchObject({
        codec_name: "h264",
        pix_fmt: "yuv420p",
        width: 1080,
        height: 1920,
      });
      expect(probe.streams.find((s) => s.codec_type === "audio")).toMatchObject({ codec_name: "aac" });
      expect(Math.abs(Number(probe.format.duration) - 2)).toBeLessThan(0.2);

      instance.delivered("fb1");
      expect(existsSync(dirname(outcome.path))).toBe(false);
      expect(readdirSync(tmp)).toEqual([]);
      expect(instance.size()).toBe(0);
    },
  );

  test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))(
    "startTranscode admite fuente download (TikTok HEVC) y cdn instagram con cabeceras",
    async () => {
      const media = mkdtempSync(join(dir, "dl-transcode-"));
      const srcPath = join(media, "src.mp4");
      const made = Bun.spawnSync([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-f", "lavfi", "-i", "color=c=green:s=640x360:d=1:r=24",
        "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "64k", "-f", "mp4", srcPath,
      ]);
      expect(made.exitCode).toBe(0);
      const videoBytes = new Uint8Array(readFileSync(srcPath));

      const tmp = work();
      const { instance } = renderer({ tmpDir: tmp, maxVideoBytes: 16 << 20 });
      const outcome = await instance.startTranscode("tt-hevc", {
        kind: "download",
        download: () => ({
          stdout: new Response(videoBytes).body as ReadableStream<Uint8Array>,
          kill() {},
          exited: Promise.resolve(0),
        }),
        copyAudio: true,
        evenDimensions: true,
        duration: 1,
      }).done;
      expect(outcome.ok).toBe(true);
      if (outcome.ok) {
        expect(outcome.size).toBeGreaterThan(1000);
        expect(readdirSync(dirname(outcome.path))).toEqual(["video.mp4"]);
        instance.delivered("tt-hevc");
        expect(readdirSync(tmp)).toEqual([]);
      }

      // Separate download + audioDownload (TikTok DASH AV1 + AAC).
      const dashVidPath = join(media, "dash-only-v.mp4");
      const dashAudPath = join(media, "dash-only-a.m4a");
      expect(
        Bun.spawnSync([
          "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
          "-f", "lavfi", "-i", "color=c=red:s=640x360:d=1:r=24",
          "-c:v", "libx264", "-pix_fmt", "yuv420p", "-f", "mp4", dashVidPath,
        ]).exitCode,
      ).toBe(0);
      expect(
        Bun.spawnSync([
          "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
          "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
          "-c:a", "aac", "-b:a", "64k", "-f", "mp4", dashAudPath,
        ]).exitCode,
      ).toBe(0);
      const dashVidBytes = new Uint8Array(readFileSync(dashVidPath));
      const dashAudBytes = new Uint8Array(readFileSync(dashAudPath));
      const dashOut = await instance.startTranscode("tt-dash-av1", {
        kind: "download",
        download: () => ({
          stdout: new Response(dashVidBytes).body as ReadableStream<Uint8Array>,
          kill() {},
          exited: Promise.resolve(0),
        }),
        audioDownload: () => ({
          stdout: new Response(dashAudBytes).body as ReadableStream<Uint8Array>,
          kill() {},
          exited: Promise.resolve(0),
        }),
        copyAudio: true,
        evenDimensions: true,
        duration: 1,
      }).done;
      expect(dashOut.ok).toBe(true);
      if (dashOut.ok) {
        const probe = JSON.parse(
          Bun.spawnSync([
            "ffprobe", "-v", "error", "-show_entries", "stream=codec_type,codec_name", "-of", "json", dashOut.path,
          ]).stdout.toString(),
        ) as { streams: { codec_type: string; codec_name: string }[] };
        expect(probe.streams.find((s) => s.codec_type === "video")).toMatchObject({ codec_name: "h264" });
        expect(probe.streams.find((s) => s.codec_type === "audio")).toMatchObject({ codec_name: "aac" });
        instance.delivered("tt-dash-av1");
        expect(readdirSync(tmp)).toEqual([]);
      }

      // Download failure cleans up and returns render: video failed.
      const failed = await instance.startTranscode("tt-fail", {
        kind: "download",
        download: () => ({
          stdout: new Response(new Uint8Array([1, 2, 3])).body as ReadableStream<Uint8Array>,
          kill() {},
          exited: Promise.resolve(1),
        }),
        duration: 1,
      }).done;
      expect(failed).toEqual({ ok: false, reason: "render: video failed" });

      // Instagram CDN with Referer header.
      const igVid = "https://scontent-iad3-1.cdninstagram.com/o1/v/t2/f2/reel.mp4";
      const seenReferers: (string | null)[] = [];
      const igFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        seenReferers.push(new Headers(init?.headers).get("referer"));
        return new Response(videoBytes, { headers: { "content-type": "video/mp4" } });
      }) as typeof fetch;
      const { instance: igInst } = renderer({ tmpDir: tmp, fetch: igFetch, maxVideoBytes: 16 << 20 });
      const igOut = await igInst.startTranscode("ig1", {
        cdn: "instagram",
        videoUrl: igVid,
        headers: { Referer: "https://www.instagram.com/" },
        copyAudio: true,
        evenDimensions: true,
        duration: 1,
      }).done;
      expect(igOut.ok).toBe(true);
      expect(seenReferers).toEqual(["https://www.instagram.com/"]);
      if (igOut.ok) igInst.delivered("ig1");
      expect(readdirSync(tmp)).toEqual([]);
    },
  );
});

describe("cancelación de renders abandonados y límite de bytes en /tmp", () => {
  const FB_VID = "https://video.feyp1-1.fna.fbcdn.net/o1/v/t2/f2/1080.mp4";

  test("cuando se desconecta el último cliente, aborta ffmpeg tras abandonMs sin registrar error y limpia /tmp", async () => {
    const tmp = work();
    const ffmpeg = join(dir, "ffmpeg-sleep-abandon");
    const marker = join(dir, "ffmpeg-started.txt");
    writeFileSync(ffmpeg, `#!/bin/sh\necho started > '${marker}'\nexec sleep 30\n`);
    chmodSync(ffmpeg, 0o755);

    const { doFetch } = server({
      [FB_VID]: { bytes: new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]), type: "video/mp4" },
    });
    const { instance, logs } = renderer({ tmpDir: tmp, fetch: doFetch, ffmpeg, abandonMs: 40 });
    const job = instance.startTranscode("ab1", { videoUrl: FB_VID, duration: 10 });
    const unwatch = instance.watch("ab1");

    // Wait until fake ffmpeg actually launched, then detach the only watcher.
    for (let waited = 0; !existsSync(marker) && waited < 2000; waited += 10) await Bun.sleep(10);
    expect(existsSync(marker)).toBe(true);

    unwatch();
    const outcome = await job.done;
    expect(outcome).toEqual({ ok: false, reason: "render: abandoned" });
    expect(logs).toEqual([]);
    expect(instance.size()).toBe(0);
    expect(readdirSync(tmp)).toEqual([]);
  });

  test("si otro cliente se reconecta antes de abandonMs (prewarm → clic), el render sigue hasta terminar", async () => {
    const tmp = work();
    const ffmpeg = join(dir, "ffmpeg-handoff");
    writeFileSync(
      ffmpeg,
      `#!/bin/sh\nout=""\nfor a in "$@"; do out="$a"; done\nsleep 0.12\nprintf 'MP4OK' > "$out"\n`,
    );
    chmodSync(ffmpeg, 0o755);

    const { doFetch } = server({
      [FB_VID]: { bytes: new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]), type: "video/mp4" },
    });
    const { instance, logs } = renderer({ tmpDir: tmp, fetch: doFetch, ffmpeg, abandonMs: 80 });
    const job = instance.startTranscode("handoff", { videoUrl: FB_VID, duration: 5 });
    const first = instance.watch("handoff");
    first();
    await Bun.sleep(20);
    const second = instance.watch("handoff");
    const outcome = await job.done;
    second();
    expect(outcome.ok).toBe(true);
    expect(logs).toEqual([]);
    instance.delivered("handoff");
    expect(readdirSync(tmp)).toEqual([]);
  });

  test("un render abandonado mientras espera turno sale de la cola sin robar el hueco al siguiente", async () => {
    const slots = createSlots(1);
    const held = await slots.acquire(10);
    const { doFetch, requests } = server({ [FB_VID]: "hang" });
    const { instance, logs } = renderer({ tmpDir: work(), fetch: doFetch, slots, slotWaitMs: 5000, abandonMs: 30 });

    const job = instance.startTranscode("queued", { videoUrl: FB_VID, duration: 5 });
    const unwatch = instance.watch("queued");
    unwatch();
    expect(await job.done).toEqual({ ok: false, reason: "render: abandoned" });
    expect(logs).toEqual([]);
    expect(requests).toHaveLength(0);

    held?.();
    const nextSlot = await slots.acquire(100);
    expect(typeof nextSlot).toBe("function");
    nextSlot?.();
  });

  test("maxKeptBytes desaloja videos terminados antiguos al superar el presupuesto en tmpfs, conservando el nuevo", async () => {
    const tmp = work();
    const ffmpeg = join(dir, "ffmpeg-bytes");
    writeFileSync(
      ffmpeg,
      `#!/bin/sh\nout=""\nfor a in "$@"; do out="$a"; done\nhead -c 1024 /dev/zero > "$out"\n`,
    );
    chmodSync(ffmpeg, 0o755);

    const { doFetch } = server({
      [FB_VID]: { bytes: new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]), type: "video/mp4" },
    });
    const { instance } = renderer({ tmpDir: tmp, fetch: doFetch, ffmpeg, maxKept: 10, maxKeptBytes: 1500 });
    const first = await instance.startTranscode("b1", { videoUrl: FB_VID, duration: 5 }).done;
    const second = await instance.startTranscode("b2", { videoUrl: FB_VID, duration: 5 }).done;
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    // 1024 + 1024 = 2048 > 1500: b1 evicted, b2 kept.
    expect(existsSync(first.path)).toBe(false);
    expect(existsSync(second.path)).toBe(true);
    expect(instance.size()).toBe(1);
    instance.delivered("b2");
    expect(readdirSync(tmp)).toEqual([]);
  });
});

describe("createRenderer: remux DASH (startMux)", () => {
  const TT_V16 = "https://v16-webapp-prime.tiktok.com/video/tos/alisg/1080/media-video-hvc1/";
  const TT_V19 = "https://v19-webapp-prime.tiktok.com/video/tos/alisg/1080/media-video-hvc1/";
  const TT_A16 = "https://v16-webapp-prime.tiktok.com/video/tos/alisg/a64/media-audio-und-mp4a/";
  const FB_V = "https://video.feyp1-1.fna.fbcdn.net/o1/v/t2/f2/1080.mp4";
  const FB_A = "https://video.feyp1-1.fna.fbcdn.net/o1/v/t2/f2/a.m4a";

  test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))(
    "con ffmpeg real, remuxa TikTok DASH (+faststart) con tamaño exacto, progreso y limpieza; funciona también sin Content-Length en origen",
    async () => {
      const media = mkdtempSync(join(dir, "mux-media-"));
      const make = (args: string[], file: string): Uint8Array<ArrayBuffer> => {
        const path = join(media, file);
        const run = Bun.spawnSync(["ffmpeg", "-hide_banner", "-loglevel", "error", ...args, "-y", path]);
        if (run.exitCode !== 0) throw new Error(run.stderr.toString());
        return new Uint8Array(readFileSync(path));
      };
      const dashVideo = make(
        ["-f", "lavfi", "-i", "color=c=blue:s=1080x1920:d=2:r=24", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+frag_keyframe+empty_moov", "-f", "mp4"],
        "v.mp4",
      );
      const dashAudio = make(
        ["-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:a", "aac", "-b:a", "64k", "-movflags", "+frag_keyframe+empty_moov", "-f", "mp4"],
        "a.m4a",
      );

      // 1. TikTok mirrors with Content-Length + cookies.
      const seenCookies: Array<string | null> = [];
      const ttFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        seenCookies.push(new Headers(init?.headers).get("cookie"));
        if (url === TT_V16) return new Response("Forbidden", { status: 403 });
        if (url === TT_V19) {
          return new Response(dashVideo, {
            headers: { "content-type": "video/mp4", "content-length": String(dashVideo.byteLength) },
          });
        }
        if (url === TT_A16) {
          return new Response(dashAudio, {
            headers: { "content-type": "audio/mp4", "content-length": String(dashAudio.byteLength) },
          });
        }
        return new Response("Not found", { status: 404 });
      }) as typeof fetch;

      const tmp = work();
      const budget = createByteBudget(MAX_MUX_BYTES);
      // CPU render slot is busy: muxSlots must still run immediately without waiting.
      const cpuSlots = createSlots(1);
      const holdCpu = await cpuSlots.acquire(10);
      const { instance } = renderer({
        tmpDir: tmp,
        fetch: ttFetch,
        slots: cpuSlots,
        muxSlots: createSlots(2),
        muxBudget: budget,
      });
      const job = instance.startMux("tt-mux", {
        videoUrls: [TT_V16, TT_V19],
        audioUrls: [TT_A16],
        cdn: "tiktok",
        cookie: "ttwid=123",
      });
      const outcome = await job.done;
      holdCpu?.();
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect(job.progress).toBe(1);
      expect(budget.used()).toBe(0);
      const outBytes = readFileSync(outcome.path);
      expect(outcome.size).toBe(outBytes.byteLength);
      expect(seenCookies.every((c) => c === "ttwid=123")).toBe(true);
      // +faststart puts moov before mdat.
      const moov = outBytes.indexOf("moov");
      const mdat = outBytes.indexOf("mdat");
      expect(moov).toBeGreaterThan(0);
      expect(moov).toBeLessThan(mdat);
      const probe = JSON.parse(
        Bun.spawnSync([
          "ffprobe", "-v", "error", "-show_entries", "stream=codec_type,width,height", "-of", "json", outcome.path,
        ]).stdout.toString(),
      ) as { streams: { codec_type: string; width?: number; height?: number }[] };
      expect(probe.streams.find((s) => s.codec_type === "video")).toMatchObject({ width: 1080, height: 1920 });
      expect(probe.streams.find((s) => s.codec_type === "audio")).toBeTruthy();
      instance.delivered("tt-mux");
      expect(readdirSync(tmp)).toEqual([]);

      // 2. Facebook DASH WITHOUT upstream Content-Length still produces exact stat size.
      const chunkedFetch = (async (input: RequestInfo | URL) => {
        const bytes = String(input) === FB_V ? dashVideo : dashAudio;
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(bytes);
              controller.close();
            },
          }),
          { headers: { "content-type": String(input) === FB_V ? "video/mp4" : "audio/mp4" } },
        );
      }) as typeof fetch;
      const { instance: fbInst } = renderer({ tmpDir: tmp, fetch: chunkedFetch, muxSlots: createSlots(2), muxBudget: budget });
      const fbOutcome = await fbInst.startMux("fb-chunked", { videoUrls: [FB_V], audioUrls: [FB_A], cdn: "facebook" }).done;
      expect(fbOutcome.ok).toBe(true);
      if (!fbOutcome.ok) return;
      expect(fbOutcome.size).toBe(readFileSync(fbOutcome.path).byteLength);
      expect(budget.used()).toBe(0);
      fbInst.delivered("fb-chunked");
      expect(readdirSync(tmp)).toEqual([]);
    },
  );

  test("startMux usa el respaldo progresivo si fallan los espejos DASH o superan maxMuxBytes, y cola por muxBudget en vez de fallar", async () => {
    const tmp = work();
    const fakeFfmpeg = join(dir, "ffmpeg-mux-slow");
    writeFileSync(
      fakeFfmpeg,
      `#!/bin/sh\nv=$(cat)\na=$(cat <&3)\nfor last; do :; done\nsleep 0.06\nprintf 'MUX:%s+%s' "$v" "$a" > "$last"\n`,
    );
    chmodSync(fakeFfmpeg, 0o755);

    // 1. DASH 404 -> transparently falls back to progressive download with exact size.
    const { instance: fb1 } = renderer({
      tmpDir: tmp,
      ffmpeg: fakeFfmpeg,
      fetch: (async () => new Response("Not found", { status: 404 })) as unknown as typeof fetch,
    });
    const fallbackBytes = new TextEncoder().encode("PROGRESSIVEMP4");
    const recovered = await fb1.startMux("fallback-404", {
      videoUrls: [TT_V16],
      audioUrls: [TT_A16],
      cdn: "tiktok",
      fallback: () => ({
        stdout: new Response(fallbackBytes).body as ReadableStream<Uint8Array>,
        kill() {},
        exited: Promise.resolve(0),
        size: Promise.resolve(fallbackBytes.byteLength),
      }),
    }).done;
    expect(recovered.ok).toBe(true);
    if (recovered.ok) {
      expect(recovered.size).toBe(fallbackBytes.byteLength);
      expect(readFileSync(recovered.path, "utf8")).toBe("PROGRESSIVEMP4");
      fb1.delivered("fallback-404");
    }

    // 2. DASH > maxMuxBytes -> transparently falls back to progressive download.
    const bigFetch = (async () =>
      new Response("VID", { headers: { "content-type": "video/mp4", "content-length": "500" } })) as unknown as typeof fetch;
    const { instance: fb2 } = renderer({ tmpDir: tmp, ffmpeg: fakeFfmpeg, fetch: bigFetch, maxMuxBytes: 100 });
    const recoveredSize = await fb2.startMux("fallback-big", {
      videoUrls: [TT_V16],
      audioUrls: [TT_A16],
      cdn: "tiktok",
      fallback: () => ({
        stdout: new Response(fallbackBytes).body as ReadableStream<Uint8Array>,
        kill() {},
        exited: Promise.resolve(0),
      }),
    }).done;
    expect(recoveredSize.ok).toBe(true);
    if (recoveredSize.ok) {
      expect(recoveredSize.size).toBe(fallbackBytes.byteLength);
      fb2.delivered("fallback-big");
    }

    // 3. Two concurrent muxes sharing a tight muxBudget (room for 1 at a time) both succeed cleanly via acquire().
    const okFetch = (async (input: RequestInfo | URL) =>
      new Response(String(input) === FB_V ? "VID" : "AUD", {
        headers: { "content-type": "video/mp4", "content-length": "3" },
      })) as typeof fetch;
    const tightBudget = createByteBudget(300 * 1024); // fits 1 (~256 KB headroom), queues the 2nd
    const { instance: queuedInst } = renderer({
      tmpDir: tmp,
      ffmpeg: fakeFfmpeg,
      fetch: okFetch,
      muxSlots: createSlots(2),
      muxBudget: tightBudget,
      slotWaitMs: 2000,
    });
    const [r1, r2] = await Promise.all([
      queuedInst.startMux("q1", { videoUrls: [FB_V], audioUrls: [FB_A], cdn: "facebook" }).done,
      queuedInst.startMux("q2", { videoUrls: [FB_V], audioUrls: [FB_A], cdn: "facebook" }).done,
    ]);
    expect(r1.ok && r2.ok).toBe(true);
    expect(tightBudget.used()).toBe(0);
    queuedInst.delivered("q1");
    queuedInst.delivered("q2");

    // 4. Truncated DASH track fails cleanly and removes temp dir.
    const truncFetch = (async (input: RequestInfo | URL) =>
      new Response(String(input) === FB_V ? "SH" : "AUD", {
        headers: { "content-type": "video/mp4", "content-length": String(input) === FB_V ? "50" : "3" },
      })) as typeof fetch;
    const { instance: truncInst } = renderer({ tmpDir: tmp, ffmpeg: fakeFfmpeg, fetch: truncFetch });
    expect(await truncInst.startMux("trunc", { videoUrls: [FB_V], audioUrls: [FB_A], cdn: "facebook" }).done).toEqual({
      ok: false,
      reason: "render: video truncated",
    });
    expect(readdirSync(tmp)).toEqual([]);
  });
});

describe("simultaneidad multiusuario, descarga sin bloquear CPU y protección de descargas activas", () => {
  const FB_VID = "https://video.feyp1-1.fna.fbcdn.net/o1/v/t2/f2/1080.mp4";

  test("las descargas se solapan con la codificación de otros usuarios sin ocupar hueco de CPU, y transcodeSlots no bloquea carruseles", async () => {
    const tmp = work();
    const events: string[] = [];
    const cpuSlots = createSlots(1);
    const transcodeSlots = createSlots(1);
    const fetchSlots = createSlots(4);
    // Hold the single CPU slideshow slot and the single transcode slot.
    const holdSlideshowCpu = await cpuSlots.acquire(10);
    const holdTranscodeCpu = await transcodeSlots.acquire(10);

    const ffprobe = join(dir, "ffprobe-conc");
    writeFileSync(
      ffprobe,
      `#!/bin/sh\ncase "$*" in\n  *a:0*) echo '{"streams":[{"codec_name":"aac","sample_rate":"1000"}],"frames":[{"nb_samples":2000}]}' ;;\n  *) echo '{"streams":[{"width":1080,"height":1440}]}' ;;\nesac\n`,
    );
    const ffmpeg = join(dir, "ffmpeg-conc");
    writeFileSync(
      ffmpeg,
      `#!/bin/sh\nout=""\nfor a in "$@"; do out="$a"; done\nprintf 'MP4' > "$out"\n`,
    );
    chmodSync(ffprobe, 0o755);
    chmodSync(ffmpeg, 0o755);

    const doFetch = (async (input: RequestInfo | URL) => {
      events.push(`fetch:${String(input).split("/").pop()}`);
      return new Response(JPEG_HEAD, { headers: { "content-type": "image/jpeg" } });
    }) as typeof fetch;

    const { instance } = renderer({
      tmpDir: tmp,
      fetch: doFetch,
      ffprobe,
      ffmpeg,
      slots: cpuSlots,
      transcodeSlots,
      fetchSlots,
      slotWaitMs: 2000,
    });

    // Even while cpuSlots is held AND transcodeSlots is completely full, User 2's carousel
    // immediately downloads its photos via fetchSlots without waiting for CPU!
    const carousel = instance.start("u2", { photos: [{ url: `${CDN}c1.jpeg`, ext: "jpg" }] });
    for (let w = 0; events.length === 0 && w < 1000; w += 10) await Bun.sleep(10);
    expect(events).toEqual(["fetch:c1.jpeg"]);

    // Releasing only the slideshow CPU slot lets User 2 finish even though transcodeSlots is STILL held!
    holdSlideshowCpu?.();
    const outcome = await carousel.done;
    expect(outcome.ok).toBe(true);
    holdTranscodeCpu?.();
    instance.delivered("u2");
    expect(readdirSync(tmp)).toEqual([]);
  });

  test("evict y delivered nunca borran un video terminado mientras un usuario lo está descargando (watchers > 0)", async () => {
    const tmp = work();
    const ffmpeg = join(dir, "ffmpeg-evict-watch");
    writeFileSync(ffmpeg, `#!/bin/sh\nout=""\nfor a in "$@"; do out="$a"; done\nhead -c 1024 /dev/zero > "$out"\n`);
    chmodSync(ffmpeg, 0o755);

    const { doFetch } = server({
      [FB_VID]: { bytes: new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]), type: "video/mp4" },
    });
    const { instance } = renderer({ tmpDir: tmp, fetch: doFetch, ffmpeg, maxKept: 1, maxKeptBytes: 1500 });

    const job1 = instance.startTranscode("u1", { videoUrl: FB_VID, duration: 5 });
    const unwatch1 = instance.watch("u1"); // User 1 is actively downloading/waiting
    const out1 = await job1.done;
    expect(out1.ok).toBe(true);
    if (!out1.ok) return;

    // User 2 finishes and exceeds both maxKept (1) and maxKeptBytes (1500): User 1's file MUST survive!
    const out2 = await instance.startTranscode("u2", { videoUrl: FB_VID, duration: 5 }).done;
    expect(out2.ok).toBe(true);
    if (!out2.ok) return;
    expect(existsSync(out1.path)).toBe(true);
    expect(existsSync(out2.path)).toBe(true);

    // delivered() while a watcher is still attached keeps the file; once the watcher detaches, eviction/delivery cleans up.
    instance.delivered("u1");
    expect(existsSync(out1.path)).toBe(true);
    unwatch1();
    expect(existsSync(out1.path)).toBe(false);
    instance.delivered("u2");
    expect(readdirSync(tmp)).toEqual([]);
  });

  test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))(
    "con ffmpeg real, 3 carruseles de distintos usuarios se procesan a la vez con P-skip, cero ffprobe en fotos y 0 advertencias de decodificación",
    async () => {
      const media = mkdtempSync(join(dir, "conc-real-"));
      const make = (args: string[], file: string): Uint8Array<ArrayBuffer> => {
        const path = join(media, file);
        const run = Bun.spawnSync(["ffmpeg", "-hide_banner", "-loglevel", "error", ...args, "-y", path]);
        if (run.exitCode !== 0) throw new Error(run.stderr.toString());
        return new Uint8Array(readFileSync(path));
      };
      const p1 = make(["-f", "lavfi", "-i", "color=c=red:s=720x960", "-frames:v", "1"], "p1.jpg");
      const p2 = make(["-f", "lavfi", "-i", "color=c=blue:s=800x800", "-frames:v", "1"], "p2.jpg");
      const p3 = make(["-f", "lavfi", "-i", "color=c=green:s=720x960", "-frames:v", "1"], "p3.jpg");
      const snd = make(["-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-c:a", "aac", "-f", "ipod"], "s.m4a");

      // Wrapper ffprobe that FAILS if called on any photo (proves pure-TS readImageSize eliminated all photo ffprobes!).
      const audioOnlyProbe = join(dir, "ffprobe-audio-only");
      writeFileSync(
        audioOnlyProbe,
        `#!/bin/sh\ncase "$*" in\n  *v:0*) echo "photo ffprobe should not be called" >&2; exit 1 ;;\n  *) exec "${Bun.which("ffprobe")}" "$@" ;;\nesac\n`,
      );
      chmodSync(audioOnlyProbe, 0o755);

      const { doFetch } = server({
        [`${CDN}p1.jpeg`]: { bytes: p1, type: "image/jpeg" },
        [`${CDN}p2.jpeg`]: { bytes: p2, type: "image/jpeg" },
        [`${CDN}p3.jpeg`]: { bytes: p3, type: "image/jpeg" },
        [SOUND]: { bytes: snd, type: "audio/x-m4a" },
      });

      const tmp = work();
      const slots = createSlots(3);
      let peakActive = 0;
      const sample = setInterval(() => {
        peakActive = Math.max(peakActive, slots.active());
      }, 5);
      const { instance } = renderer({
        tmpDir: tmp,
        fetch: doFetch,
        ffprobe: audioOnlyProbe,
        slots,
        fetchSlots: createSlots(6),
        threads: 2,
      });

      const sources = [
        { photos: [{ url: `${CDN}p1.jpeg`, ext: "jpg" }, { url: `${CDN}p2.jpeg`, ext: "jpg" }], audio: SOUND },
        { photos: [{ url: `${CDN}p2.jpeg`, ext: "jpg" }, { url: `${CDN}p3.jpeg`, ext: "jpg" }, { url: `${CDN}p1.jpeg`, ext: "jpg" }], audio: SOUND },
        { photos: [{ url: `${CDN}p3.jpeg`, ext: "jpg" }], audio: SOUND },
      ];
      const outcomes = await Promise.all(sources.map((s, idx) => instance.start(`user-${idx}`, s).done));
      clearInterval(sample);

      expect(peakActive).toBeGreaterThanOrEqual(2);
      for (const [idx, outcome] of outcomes.entries()) {
        expect(outcome.ok).toBe(true);
        if (!outcome.ok) continue;
        // Strict H.264 decode check: zero warnings on every concurrent output!
        const verify = Bun.spawnSync([
          "ffmpeg", "-hide_banner", "-v", "warning", "-err_detect", "crccheck+bitstream+buffer+explode",
          "-i", outcome.path, "-f", "null", "-",
        ]);
        expect(verify.exitCode).toBe(0);
        expect(verify.stderr.toString().trim()).toBe("");
        const probe = JSON.parse(
          Bun.spawnSync([
            "ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0",
            "-show_entries", "stream=codec_name,r_frame_rate,nb_read_frames", "-of", "json", outcome.path,
          ]).stdout.toString(),
        ) as { streams: Record<string, string | number>[] };
        expect(probe.streams[0]).toMatchObject({ codec_name: "h264", r_frame_rate: "24/1", nb_read_frames: "96" });
        instance.delivered(`user-${idx}`);
      }
      expect(readdirSync(tmp)).toEqual([]);
    },
  );

  test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))(
    "con ffmpeg real, 3 videos de Facebook de distintos usuarios se transcodifican simultáneamente por tubería sin copiar entradas a tmpfs",
    async () => {
      const media = mkdtempSync(join(dir, "fb-conc-"));
      const make = (args: string[], file: string): Uint8Array<ArrayBuffer> => {
        const path = join(media, file);
        const run = Bun.spawnSync(["ffmpeg", "-hide_banner", "-loglevel", "error", ...args, "-y", path]);
        if (run.exitCode !== 0) throw new Error(run.stderr.toString());
        return new Uint8Array(readFileSync(path));
      };
      const dashVideo = make(
        ["-f", "lavfi", "-i", "testsrc2=s=1080x1920:d=2:r=24", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-movflags", "+frag_keyframe+empty_moov", "-f", "mp4"],
        "v1080.mp4",
      );
      const dashAudio = make(
        ["-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:a", "aac", "-b:a", "64k", "-movflags", "+frag_keyframe+empty_moov", "-f", "mp4"],
        "a.m4a",
      );
      const fbUrls = [1, 2, 3].map((n) => ({
        v: `https://video.feyp1-1.fna.fbcdn.net/o1/v/t2/f2/u${n}.mp4`,
        a: `https://video.feyp1-1.fna.fbcdn.net/o1/v/t2/f2/a${n}.m4a`,
      }));
      const { doFetch } = server(
        Object.fromEntries(
          fbUrls.flatMap((u) => [
            [u.v, { bytes: dashVideo, type: "video/mp4" }],
            [u.a, { bytes: dashAudio, type: "audio/mp4" }],
          ]),
        ),
      );
      const tmp = work();
      const transcodeSlots = createSlots(3);
      const encodeBudget = createByteBudget(3 * TRANSCODE_HD_ENCODE_RAM);
      let peakActive = 0;
      let sawStagedInput = false;
      const sample = setInterval(() => {
        peakActive = Math.max(peakActive, transcodeSlots.active());
        for (const sub of readdirSync(tmp)) {
          if (existsSync(join(tmp, sub, "source.mp4"))) sawStagedInput = true;
        }
      }, 5);
      const { instance } = renderer({
        tmpDir: tmp,
        fetch: doFetch,
        slots: createSlots(3),
        transcodeSlots,
        encodeBudget,
        threads: 1,
        maxVideoBytes: 32 << 20,
      });

      const outcomes = await Promise.all(
        fbUrls.map((u, idx) =>
          instance.startTranscode(`fb-user-${idx}`, {
            videoUrl: u.v,
            audioUrl: u.a,
            copyAudio: true,
            evenDimensions: true,
            duration: 2,
            width: 1080,
            height: 1920,
          }).done,
        ),
      );
      clearInterval(sample);

      expect(peakActive).toBeGreaterThanOrEqual(2);
      expect(sawStagedInput).toBe(false);
      expect(encodeBudget.used()).toBe(0);
      for (const [idx, outcome] of outcomes.entries()) {
        expect(outcome.ok).toBe(true);
        if (!outcome.ok) continue;
        const outBytes = readFileSync(outcome.path);
        expect(outcome.size).toBe(outBytes.byteLength);
        expect(outBytes.indexOf("moov")).toBeGreaterThan(0);
        expect(outBytes.indexOf("moov")).toBeLessThan(outBytes.indexOf("mdat"));
        const verify = Bun.spawnSync([
          "ffmpeg", "-hide_banner", "-v", "warning", "-err_detect", "crccheck+bitstream+buffer+explode",
          "-i", outcome.path, "-f", "null", "-",
        ]);
        expect(verify.exitCode).toBe(0);
        expect(verify.stderr.toString().trim()).toBe("");
        instance.delivered(`fb-user-${idx}`);
      }
      expect(readdirSync(tmp)).toEqual([]);
    },
  );

  test("encodeBudget gobierna la RAM compartida entre transcodificaciones y carruseles, y prewarmAbandonMs cancela vistas previas abandonadas", async () => {
    const tmp = work();
    const ffmpeg = join(dir, "ffmpeg-gov");
    writeFileSync(
      ffmpeg,
      `#!/bin/sh\nout=""\nfor a in "$@"; do out="$a"; done\nsleep 0.08\nprintf 'MP4' > "$out"\n`,
    );
    chmodSync(ffmpeg, 0o755);

    const { doFetch } = server({
      [FB_VID]: { bytes: new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]), type: "video/mp4" },
    });
    // Budget fits 1 HD (135 MiB) + 1 SD (80 MiB) simultaneously (215 <= 220 MiB), queues a 2nd HD cleanly.
    const encodeBudget = createByteBudget(TRANSCODE_HD_ENCODE_RAM + TRANSCODE_SD_ENCODE_RAM + (5 << 20));
    const { instance } = renderer({
      tmpDir: tmp,
      fetch: doFetch,
      ffmpeg,
      slots: createSlots(3),
      transcodeSlots: createSlots(3),
      encodeBudget,
      slotWaitMs: 3000,
      abandonMs: 500,
      prewarmAbandonMs: 30,
    });

    expect(instance.isEncodeIdle()).toBe(true);
    const [hd1, sd1, hd2] = await Promise.all([
      instance.startTranscode("hd1", { videoUrl: FB_VID, duration: 5, width: 1080, height: 1920 }).done,
      instance.startTranscode("sd1", { videoUrl: FB_VID, duration: 5, width: 720, height: 1280 }).done,
      instance.startTranscode("hd2", { videoUrl: FB_VID, duration: 5, width: 1080, height: 1920 }).done,
    ]);
    expect(hd1.ok && sd1.ok && hd2.ok).toBe(true);
    expect(encodeBudget.used()).toBe(0);
    expect(instance.isEncodeIdle()).toBe(true);
    instance.delivered("hd1");
    instance.delivered("sd1");
    instance.delivered("hd2");

    // Prewarm-only watcher disconnects -> aborts rapidly via prewarmAbandonMs (30 ms << 500 ms).
    const slowFfmpeg = join(dir, "ffmpeg-prewarm-sleep");
    writeFileSync(slowFfmpeg, "#!/bin/sh\nexec sleep 30\n");
    chmodSync(slowFfmpeg, 0o755);
    const { instance: pw } = renderer({
      tmpDir: tmp,
      fetch: doFetch,
      ffmpeg: slowFfmpeg,
      abandonMs: 5000,
      prewarmAbandonMs: 30,
    });
    const t0 = Date.now();
    const job = pw.startTranscode("pw1", { videoUrl: FB_VID, duration: 5 });
    const unwatch = pw.watch("pw1", { prewarm: true });
    expect(pw.has("pw1")).toBe(true);
    unwatch();
    expect(await job.done).toEqual({ ok: false, reason: "render: abandoned" });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(SLIDESHOW_ENCODE_RAM).toBeLessThan(TRANSCODE_HD_ENCODE_RAM);
  });

  test("startMux recurre al respaldo progresivo si muxBudget no admite un archivo que supera el tope del presupuesto", async () => {
    const tmp = work();
    const fallbackBytes = new TextEncoder().encode("FALLBACKMP4");
    const bigDashFetch = (async (input: RequestInfo | URL) =>
      new Response(String(input).endsWith("a.m4a") ? "A" : "V", {
        headers: { "content-type": "video/mp4", "content-length": String(input).endsWith("a.m4a") ? "100" : "500000" },
      })) as typeof fetch;
    // Budget cap is 100 KiB, while maxMuxBytes is 2 MiB: 500 KB stream cannot fit in muxBudget -> uses fallback instead of busy!
    const { instance } = renderer({
      tmpDir: tmp,
      fetch: bigDashFetch,
      maxMuxBytes: 2 << 20,
      muxBudget: createByteBudget(100 * 1024),
    });
    const out = await instance.startMux("over-budget", {
      videoUrls: ["https://video.feyp1-1.fna.fbcdn.net/o1/v/t2/f2/big.mp4"],
      audioUrls: ["https://video.feyp1-1.fna.fbcdn.net/o1/v/t2/f2/a.m4a"],
      cdn: "facebook",
      fallback: () => ({
        stdout: new Response(fallbackBytes).body as ReadableStream<Uint8Array>,
        kill() {},
        exited: Promise.resolve(0),
        size: Promise.resolve(fallbackBytes.byteLength),
      }),
    }).done;
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(readFileSync(out.path, "utf8")).toBe("FALLBACKMP4");
      instance.delivered("over-budget");
    }
    expect(readdirSync(tmp)).toEqual([]);
  });
});
