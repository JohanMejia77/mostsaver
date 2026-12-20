import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SILENT_PHOTO_SECONDS,
  SLIDESHOW_FPS,
  compactSlideshowArgs,
  compactSlideshowGraph,
  joinArgs,
  joinList,
  muxSlideshowArgs,
  planCompactSlideshow,
  planLayout,
  planPasses,
  planSlideshow,
  slideshowArgs,
  slideshowGraph,
  videoSeconds,
} from "./slideshow";

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** Frames each photo is on screen, counting half of each slide it takes part in. */
const shares = (plan: ReturnType<typeof planSlideshow>) =>
  plan.holds.map((hold, k) => hold + (k > 0 ? plan.slide / 2 : 0) + (k < plan.holds.length - 1 ? plan.slide / 2 : 0));

describe("planSlideshow", () => {
  test("a 24 fps: el audio se reparte por igual y los fotogramas suman exacto", () => {
    expect(SLIDESHOW_FPS).toBe(24);
    const plan = planSlideshow(28, 5);
    expect(plan.frames).toBe(28 * 24);
    expect(plan.slide).toBe(12); // 0.5 s at 24 fps
    expect(sum(plan.holds) + 4 * plan.slide).toBe(plan.frames);
    for (const share of shares(plan)) expect(Math.abs(share - plan.frames / 5)).toBeLessThanOrEqual(1);
  });

  test("dos fotos: el deslizamiento queda centrado entre las dos mitades", () => {
    expect(planSlideshow(48, 2)).toEqual({ frames: 1152, holds: [570, 570], slide: 12 });
  });

  test("una sola foto: queda quieta todo el audio", () => {
    expect(planSlideshow(180, 1)).toEqual({ frames: 4320, holds: [4320], slide: 0 });
  });

  test("con poco tiempo por foto el deslizamiento se acorta, y sin sitio las fotos cortan", () => {
    const short = planSlideshow(10, 35); // under 7 frames per photo
    expect(short.slide).toBe(2);
    expect(short.holds.every((hold) => hold > 0)).toBe(true);
    expect(sum(short.holds) + 34 * short.slide).toBe(240);

    const tiny = planSlideshow(2, 35); // under 2 frames per photo
    expect(tiny.slide).toBe(0);
    expect(tiny.holds.every((hold) => hold >= 1)).toBe(true);
    expect(sum(tiny.holds)).toBe(48);
  });

  test("tiempos imposibles fallan", () => {
    expect(() => planSlideshow(0, 3)).toThrow();
    expect(() => planSlideshow(5, 0)).toThrow();
    expect(() => planSlideshow(Number.NaN, 2)).toThrow();
  });

  test("sin sonido, cada foto dura unos segundos; con sonido, lo que dura el sonido", () => {
    expect(videoSeconds(undefined, 7)).toBe(7 * SILENT_PHOTO_SECONDS);
    expect(videoSeconds(28.03, 5)).toBe(28.03);
  });
});

describe("planLayout", () => {
  test("el video toma la forma de las fotos y su tamaño, hasta 1080p, sin franjas", () => {
    // TikTok's usual 3:4 posts: 1080×1440, also stored as 1440×1920.
    expect(planLayout([{ width: 1080, height: 1440 }, { width: 1440, height: 1920 }])).toEqual({
      width: 1080,
      height: 1440,
      fit: ["fill", "fill"],
    });
    // Almost square photos of slightly different shapes: one frame, both filled.
    expect(planLayout([{ width: 1320, height: 1298 }, { width: 1080, height: 1072 }])).toEqual({
      width: 1098,
      height: 1080,
      fit: ["fill", "fill"],
    });
    // 9:16 at 1078 wide stays as it is: 1080p is a ceiling, nothing is enlarged.
    expect(planLayout([{ width: 1078, height: 1918 }])).toEqual({ width: 1078, height: 1918, fit: ["fill"] });
    expect(planLayout([{ width: 300, height: 400 }])).toEqual({ width: 300, height: 400, fit: ["fill"] });
  });

  test("apaisadas: 1920×1080 como mucho, también en panorámicas", () => {
    expect(planLayout([{ width: 3840, height: 2160 }])).toMatchObject({ width: 1920, height: 1080 });
    expect(planLayout([{ width: 4000, height: 1000 }])).toMatchObject({ width: 1920, height: 480 });
  });

  test("con formas mezcladas manda la de la mayoría (o la de la primera foto); las otras van sobre su copia desenfocada", () => {
    const mixed = planLayout([
      { width: 1920, height: 1080 },
      { width: 1080, height: 1920 },
      { width: 1080, height: 1920 },
    ]);
    expect(mixed).toEqual({ width: 1080, height: 1920, fit: ["blur", "fill", "fill"] });
    const tie = planLayout([{ width: 1080, height: 1440 }, { width: 1080, height: 1080 }]);
    expect(tie).toEqual({ width: 1080, height: 1440, fit: ["fill", "blur"] });
  });

  test("tamaños imposibles fallan", () => {
    expect(() => planLayout([])).toThrow();
    expect(() => planLayout([{ width: 0, height: 100 }])).toThrow();
  });
});

describe("slideshowGraph y slideshowArgs", () => {
  const layout = { width: 1080, height: 1440, fit: ["fill", "blur", "fill"] as ("fill" | "blur")[] };

  test("cada foto se compone una vez; quietas y deslizamientos se encadenan en orden", () => {
    const graph = slideshowGraph(planSlideshow(28, 3), layout);
    expect(graph).toContain(
      "[0:v]scale=w=1080:h=1440:force_original_aspect_ratio=increase:flags=lanczos:out_range=tv:out_color_matrix=bt709,crop=1080:1440,setsar=1",
    );
    // the other shape: whole, over a 1/4-scale blurred copy of itself, never over black
    expect(graph).toContain("[1:v]split=2[b1][f1];[b1]scale=w=270:h=360:force_original_aspect_ratio=increase");
    expect(graph).toContain("gblur=sigma=10");
    expect(graph).toContain("scale=1080:1440:flags=bilinear[bb1]");
    expect(graph).toContain("[bb1][ff1]overlay=x=(W-w)/2:y=(H-h)/2");
    expect(graph).not.toContain("color=black");
    expect(graph).not.toContain("pad=");
    expect(graph).toContain("settb=1/24,setpts=N");
    expect(graph).toContain("[h0][s0][h1][s1][h2]concat=n=5:v=1:a=0,fps=24[video]");
    expect(graph).toMatch(/hstack=inputs=2,.*crop=w=1080:h=1440:y=0:x='1080\*\(\(n\+1\)\/13\)/);
  });

  test("solo archivos locales, H.264 a 24 fps, el AAC se copia y el resto pasa a AAC", () => {
    const plan = planSlideshow(28, 2);
    const two = { width: 1080, height: 1440, fit: ["fill", "fill"] as ("fill" | "blur")[] };
    const files = { photos: ["/tmp/a/1.jpg", "/tmp/a/2.jpg"], output: "/tmp/a/video.mp4" };
    const copy = slideshowArgs(plan, two, { ...files, audio: { path: "/tmp/a/sound", aac: true } }, { threads: 2 });
    for (const path of ["/tmp/a/1.jpg", "/tmp/a/2.jpg", "/tmp/a/sound"]) {
      const at = copy.indexOf(path);
      expect(copy.slice(at - 3, at)).toEqual(["-protocol_whitelist", "file", "-i"]);
    }
    expect(copy).toEqual(
      expect.arrayContaining([
        "-map",
        "2:a:0",
        "-c:a",
        "copy",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "24",
        "-x264-params",
        "aq-mode=2",
        "-color_range",
        "tv",
        "-colorspace",
        "bt709",
        "-g",
        "240",
      ]),
    );
    // The rate is set inside the graph: an output -r shifts the frames by one.
    expect(copy).not.toContain("-r");
    expect(copy.slice(copy.indexOf("-frames:v"), copy.indexOf("-frames:v") + 2)).toEqual(["-frames:v", "672"]);
    expect(copy.slice(copy.indexOf("-progress"), copy.indexOf("-progress") + 2)).toEqual(["-progress", "pipe:1"]);
    expect(copy.slice(-6)).toEqual(["-movflags", "+faststart", "-f", "mp4", "-y", "/tmp/a/video.mp4"]);

    const encode = slideshowArgs(plan, two, { ...files, audio: { path: "/tmp/a/sound", aac: false } }, { threads: 1 });
    expect(encode).toEqual(expect.arrayContaining(["-c:a", "aac", "-b:a", "128k"]));
    const silent = slideshowArgs(planSlideshow(6, 2), two, files, { threads: 1 });
    expect(silent.join(" ")).not.toMatch(/-c:a|a:0/);
  });

  test("planCompactSlideshow, compactSlideshowArgs y muxSlideshowArgs codifican solo 1 fotograma por pausa y empaquetan a 24 fps", () => {
    const plan = planSlideshow(28, 3); // 672 frames, slide=12
    const compact = planCompactSlideshow(plan);
    expect(compact.expandable).toBe(true);
    expect(compact.frames).toBe(3 + 2 * 12); // 27 unique frames instead of 672!
    expect(compact.holdCounts.get(0)).toBe(plan.holds[0]);
    expect(compact.holdCounts.get(13)).toBe(plan.holds[1]);
    expect(compact.holdCounts.get(26)).toBe(plan.holds[2]);
    expect(compact.keyframes).toEqual([0, 13, 26]);

    // Rapid-fire 1-frame-per-photo slideshow has no holds to expand.
    const rapid = planCompactSlideshow(planSlideshow(1, 30));
    expect(rapid.expandable).toBe(false);

    const graph = compactSlideshowGraph(plan, layout);
    expect(graph).toContain("concat=n=5:v=1:a=0,settb=1/24,setpts=N,fps=24[video]");
    const singleGraph = compactSlideshowGraph(planSlideshow(10, 1), { width: 1080, height: 1440, fit: ["fill"] });
    expect(singleGraph).toContain("loop=loop=0:size=1:start=0,settb=1/24,setpts=N,fps=24[video]");

    const args = compactSlideshowArgs(
      plan,
      layout,
      { photos: ["/tmp/a/1.jpg", "/tmp/a/2.jpg", "/tmp/a/3.jpg"], output: "/tmp/a/p1.h264" },
      { threads: 1 },
    );
    expect(args).toEqual(
      expect.arrayContaining([
        "-preset",
        "superfast",
        "-crf",
        "23",
        "-chroma_sample_location",
        "left",
        "-frames:v",
        "27",
        "-f",
        "h264",
        "-force_key_frames",
        "expr:eq(n,0)+eq(n,13)+eq(n,26)",
      ]),
    );
    expect(args.join(" ")).toContain(
      "bframes=0:ref=1:weightp=0:rc-lookahead=5:mbtree=1:scenecut=0:keyint=240:min-keyint=1:slices=1:chromaloc=0:colorprim=bt709:transfer=bt709:colormatrix=bt709:fullrange=off:sar=1/1",
    );

    const mux = muxSlideshowArgs({
      video: "/tmp/a/video.h264",
      audio: { path: "/tmp/a/sound", aac: true },
      output: "/tmp/a/video.mp4",
    });
    expect(mux).toEqual(
      expect.arrayContaining(["-r", "24", "-f", "h264", "-protocol_whitelist", "file", "-c:v", "copy", "-c:a", "copy", "+faststart"]),
    );
  });
});

describe("planPasses, joinList y joinArgs", () => {
  test("si caben todas las fotos, una sola pasada con el plan entero", () => {
    const plan = planSlideshow(28, 5);
    expect(planPasses(plan, 6)).toEqual([{ photos: [0, 1, 2, 3, 4], plan }]);
    expect(planPasses(plan, 5)).toEqual([{ photos: [0, 1, 2, 3, 4], plan }]);
  });

  test("varias pasadas: cada una abre deslizando desde la última foto de la anterior, y suman los mismos fotogramas", () => {
    const plan = planSlideshow(28, 5);
    const { holds, slide } = plan;
    const passes = planPasses(plan, 2);
    expect(passes.map((pass) => pass.photos)).toEqual([[0, 1], [1, 2, 3], [3, 4]]);
    expect(passes.map((pass) => pass.plan.holds)).toEqual([[holds[0], holds[1]], [0, holds[2], holds[3]], [0, holds[4]]]);
    for (const pass of passes) {
      expect(pass.plan.slide).toBe(slide);
      expect(pass.plan.frames).toBe(sum(pass.plan.holds) + (pass.photos.length - 1) * slide);
    }
    expect(sum(passes.map((pass) => pass.plan.frames))).toBe(plan.frames);
    // At most the run's own photos plus the one sliding out of the previous run.
    expect(Math.max(...passes.map((pass) => pass.photos.length))).toBe(3);
  });

  test("fotos que cortan (sin deslizamiento): ninguna pasada necesita la foto anterior", () => {
    const plan = planSlideshow(2, 35); // under 2 frames per photo
    expect(plan.slide).toBe(0);
    const passes = planPasses(plan, 6);
    expect(passes).toHaveLength(6);
    expect(passes[1].photos).toEqual([6, 7, 8, 9, 10, 11]);
    expect(passes.flatMap((pass) => pass.photos)).toEqual(plan.holds.map((_, k) => k));
    expect(sum(passes.map((pass) => pass.plan.frames))).toBe(plan.frames);
  });

  test("la lista nombra las pasadas en orden; se unen sin recodificar, solo con archivos locales", () => {
    expect(joinList(["pass-1.mp4", "pass-2.mp4"])).toBe("ffconcat version 1.0\nfile pass-1.mp4\nfile pass-2.mp4\n");
    const copy = joinArgs({ list: "/tmp/a/passes.ffconcat", audio: { path: "/tmp/a/sound", aac: true }, output: "/tmp/a/video.mp4" });
    for (const path of ["/tmp/a/passes.ffconcat", "/tmp/a/sound"]) {
      const at = copy.indexOf(path);
      expect(copy.slice(at - 3, at)).toEqual(["-protocol_whitelist", "file", "-i"]);
    }
    expect(copy.slice(copy.indexOf("-f"), copy.indexOf("-f") + 2)).toEqual(["-f", "concat"]);
    expect(copy).not.toContain("-safe");
    expect(copy).toEqual(expect.arrayContaining(["-map", "0:v", "-map", "1:a:0", "-c:v", "copy", "-c:a", "copy"]));
    expect(copy.slice(-6)).toEqual(["-movflags", "+faststart", "-f", "mp4", "-y", "/tmp/a/video.mp4"]);
    const encode = joinArgs({ list: "/tmp/a/l", audio: { path: "/tmp/a/sound", aac: false }, output: "/tmp/a/v.mp4" });
    expect(encode).toEqual(expect.arrayContaining(["-c:a", "aac", "-b:a", "128k"]));
    expect(joinArgs({ list: "/tmp/a/l", output: "/tmp/a/v.mp4" }).join(" ")).not.toMatch(/-c:a|a:0/);
  });
});

describe.skipIf(!Bun.which("ffmpeg"))("con ffmpeg real", () => {
  const dir = mkdtempSync(join(tmpdir(), "slideshow-test-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const run = (args: string[]) => {
    const result = Bun.spawnSync(["ffmpeg", "-hide_banner", "-loglevel", "error", ...args]);
    if (result.exitCode !== 0) throw new Error(result.stderr.toString());
    return result.stdout;
  };

  /** RGB pixels of row `y` of frame `n` (two rows are cut: 4:2:0 frames crop by twos). */
  const row = (video: string, n: number, y: number, width: number) =>
    run(["-i", video, "-vf", `select=eq(n\\,${n}),crop=${width}:2:0:${y},format=rgb24`, "-frames:v", "1", "-f", "rawvideo", "pipe:1"]).subarray(0, width * 3);

  /** Column where the middle row of frame `n` turns from red to blue (the photos' meeting edge). */
  const edge = (video: string, n: number, width: number, height: number): number => {
    const pixels = row(video, n, height / 2, width);
    for (let x = 0; x < width; x += 1) {
      if (pixels[x * 3 + 2] > pixels[x * 3]) return x;
    }
    return width;
  };

  test("dos fotos de distinta forma y 4 s de audio: 96 fotogramas a 24 fps en la forma de la primera, sin negro, con deslizamiento suave", () => {
    const red = join(dir, "red.jpg");
    const blue = join(dir, "blue.jpg");
    const sound = join(dir, "sound.m4a");
    const video = join(dir, "video.mp4");
    run(["-f", "lavfi", "-i", "color=c=red:s=1080x1440", "-frames:v", "1", "-y", red]);
    run(["-f", "lavfi", "-i", "color=c=blue:s=1200x1200", "-frames:v", "1", "-y", blue]);
    run(["-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-c:a", "aac", "-f", "ipod", "-y", sound]);

    const plan = planSlideshow(4, 2);
    expect(plan).toEqual({ frames: 96, holds: [42, 42], slide: 12 });
    const layout = planLayout([{ width: 1080, height: 1440 }, { width: 1200, height: 1200 }]);
    expect(layout).toEqual({ width: 1080, height: 1440, fit: ["fill", "blur"] });
    const args = slideshowArgs(plan, layout, { photos: [red, blue], audio: { path: sound, aac: true }, output: video }, { threads: 2 });
    const rendered = Bun.spawnSync(["ffmpeg", ...args]);
    expect(rendered.exitCode).toBe(0);
    expect(rendered.stdout.toString()).toContain("progress=end");

    const probe = JSON.parse(
      Bun.spawnSync([
        "ffprobe", "-v", "error", "-count_frames", "-show_entries",
        "stream=codec_name,pix_fmt,color_range,color_space,width,height,r_frame_rate,nb_read_frames:format=duration", "-of", "json", video,
      ]).stdout.toString(),
    ) as { streams: Record<string, string | number>[]; format: { duration: string } };
    const [v, a] = probe.streams;
    expect(v).toMatchObject({
      codec_name: "h264",
      pix_fmt: "yuv420p",
      color_range: "tv",
      color_space: "bt709",
      width: 1080,
      height: 1440,
      r_frame_rate: "24/1",
      nb_read_frames: "96",
    });
    expect(a).toMatchObject({ codec_name: "aac" });
    expect(Math.abs(Number(probe.format.duration) - 4)).toBeLessThan(0.1);

    // No black anywhere: the square photo sits on a blurred blue copy of itself, edges included.
    for (const y of [0, 100, 720, 1438]) {
      const pixels = row(video, 80, y, 1080);
      const brightness = Array.from({ length: 1080 }, (_, x) => Math.max(pixels[x * 3], pixels[x * 3 + 1], pixels[x * 3 + 2]));
      expect(Math.min(...brightness), `row ${y}`).toBeGreaterThan(100);
    }

    // Still red before the slide, still blue after it.
    expect(edge(video, 41, 1080, 1440)).toBe(1080);
    expect(edge(video, 54, 1080, 1440)).toBe(0);
    // During the slide (frames 42 to 53) the edge moves right to left along a smoothstep.
    const expected = (i: number) => {
      const u = (i + 1) / 13;
      return 1080 - 1080 * u * u * (3 - 2 * u);
    };
    for (const i of [0, 3, 6, 9, 11]) expect(Math.abs(edge(video, 42 + i, 1080, 1440) - expected(i))).toBeLessThanOrEqual(8);
    // Slow, fast, slow: the middle steps cover more ground than the first and last ones.
    const step = (i: number) => edge(video, 42 + i, 1080, 1440) - edge(video, 43 + i, 1080, 1440);
    expect(step(5)).toBeGreaterThan(step(0) * 2);
    expect(step(5)).toBeGreaterThan(step(10) * 2);
  });

  test("en pasadas de una foto, unidas sin recodificar: los mismos 96 fotogramas, y los deslizamientos cruzan las uniones sin saltos", () => {
    const red = join(dir, "red-3x4.jpg");
    const blue = join(dir, "blue-3x4.jpg");
    const sound = join(dir, "sound4.m4a");
    run(["-f", "lavfi", "-i", "color=c=red:s=1080x1440", "-frames:v", "1", "-y", red]);
    run(["-f", "lavfi", "-i", "color=c=blue:s=1080x1440", "-frames:v", "1", "-y", blue]);
    run(["-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-c:a", "aac", "-f", "ipod", "-y", sound]);

    const plan = planSlideshow(4, 3);
    expect(plan).toEqual({ frames: 96, holds: [27, 22, 27], slide: 10 });
    const layout = planLayout([{ width: 1080, height: 1440 }, { width: 1080, height: 1440 }, { width: 1080, height: 1440 }]);
    const files = [red, blue, red];
    const passes = planPasses(plan, 1);
    expect(passes.map((pass) => pass.photos)).toEqual([[0], [0, 1], [1, 2]]);
    const names = passes.map((pass, n) => {
      const name = `pass-${n + 1}.mp4`;
      const args = slideshowArgs(
        pass.plan,
        { ...layout, fit: pass.photos.map((photo) => layout.fit[photo]) },
        { photos: pass.photos.map((photo) => files[photo]), output: join(dir, name) },
        { threads: 2 },
      );
      expect(Bun.spawnSync(["ffmpeg", ...args]).exitCode).toBe(0);
      return name;
    });
    const list = join(dir, "passes.ffconcat");
    writeFileSync(list, joinList(names));
    const video = join(dir, "joined.mp4");
    expect(Bun.spawnSync(["ffmpeg", ...joinArgs({ list, audio: { path: sound, aac: true }, output: video })]).exitCode).toBe(0);

    const probe = JSON.parse(
      Bun.spawnSync([
        "ffprobe", "-v", "error", "-count_frames", "-show_entries",
        "stream=codec_name,r_frame_rate,nb_read_frames:format=duration", "-of", "json", video,
      ]).stdout.toString(),
    ) as { streams: Record<string, string | number>[]; format: { duration: string } };
    const [v, a] = probe.streams;
    expect(v).toMatchObject({ codec_name: "h264", r_frame_rate: "24/1", nb_read_frames: "96" });
    expect(a).toMatchObject({ codec_name: "aac" });
    expect(Math.abs(Number(probe.format.duration) - 4)).toBeLessThan(0.1);
    // One frame every 1/24 s, across the joins too.
    const times = Bun.spawnSync([
      "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time", "-of", "csv=p=0", video,
    ]).stdout.toString().trim().split("\n").map(Number).sort((x, y) => x - y);
    expect(times).toHaveLength(96);
    for (let n = 1; n < times.length; n += 1) expect(Math.abs(times[n] - times[n - 1] - 1 / 24)).toBeLessThan(0.002);

    // Where the incoming photo starts on frame n's middle row: red into blue, then blue into red.
    const enters = (n: number, color: "red" | "blue") => {
      const pixels = row(video, n, 720, 1080);
      for (let x = 0; x < 1080; x += 1) {
        const [r, b] = [pixels[x * 3], pixels[x * 3 + 2]];
        if (color === "blue" ? b > r : r > b) return x;
      }
      return 1080;
    };
    const expected = (i: number) => {
      const u = (i + 1) / 11;
      return 1080 - 1080 * u * u * (3 - 2 * u);
    };
    // Frame 26 ends the first run and frame 27 opens the second with the slide; 58 and 59 join the next.
    expect(enters(26, "blue")).toBe(1080);
    expect(enters(37, "blue")).toBe(0);
    expect(enters(58, "red")).toBe(1080);
    expect(enters(69, "red")).toBe(0);
    for (const i of [0, 4, 9]) {
      expect(Math.abs(enters(27 + i, "blue") - expected(i))).toBeLessThanOrEqual(8);
      expect(Math.abs(enters(59 + i, "red") - expected(i))).toBeLessThanOrEqual(8);
    }
  });
});
