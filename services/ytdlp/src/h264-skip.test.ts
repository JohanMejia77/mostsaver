import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createExpandState, encodeCabacAllSkip, expandH264Holds, parsePps, parseSps, splitAnnexB } from "./h264-skip";
import { compactSlideshowArgs, muxSlideshowArgs, planCompactSlideshow, planLayout, planPasses } from "./slideshow";

const dir = mkdtempSync(join(tmpdir(), "h264-skip-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("h264-skip", () => {
  test("rechaza flujos vacíos o inválidos sin lanzar excepciones", () => {
    expect(expandH264Holds(new Uint8Array(0), new Map(), { expectedCompactFrames: 1 })).toBeNull();
    expect(expandH264Holds(new TextEncoder().encode("not h264"), new Map(), { expectedCompactFrames: 1 })).toBeNull();
  });

  test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))(
    "encodeCabacAllSkip coincide bit a bit con libx264 en varios QP",
    () => {
      for (const qp of [16, 20, 26, 32, 40]) {
        const out = join(dir, `qp-${qp}.h264`);
        const run = Bun.spawnSync([
          "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
          "-f", "lavfi", "-i", "color=c=black:s=64x64:d=0.15:r=24",
          "-c:v", "libx264", "-preset", "veryfast", "-qp", String(qp),
          "-x264-params", "bframes=0:ref=1:weightp=0:rc-lookahead=0:mbtree=0:scenecut=0:slices=1",
          "-frames:v", "2", "-f", "h264", out,
        ]);
        expect(run.exitCode).toBe(0);
        const nals = splitAnnexB(readFileSync(out));
        const sps = parseSps(nals.find((n) => (n[0] & 0x1f) === 7)!);
        const pps = parsePps(nals.find((n) => (n[0] & 0x1f) === 8)!);
        const pNal = nals.find((n) => (n[0] & 0x1f) === 1)!;
        expect(sps).not.toBeNull();
        expect(pps).not.toBeNull();
        // libx264 header for 64x64 P-skip is 4 bytes (41 9a 23 ff); remainder is pure CABAC payload.
        const x264Cabac = pNal.subarray(4);
        const ours = encodeCabacAllSkip(sps!.mbWidth * sps!.mbHeight, pps!.picInitQp);
        expect(Buffer.from(ours).toString("hex")).toBe(Buffer.from(x264Cabac).toString("hex"));
      }
    },
  );

  test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))(
    "expande holds con P-skip sin advertencias en decodificador estricto, con PSNR infinito en holds y refresco IDR periódico",
    () => {
      // Test non-multiple-of-16 dimensions (1078x1438) AND periodic IDR refresh (>240 frames)
      const compactPath = join(dir, "compact.h264");
      const encode = Bun.spawnSync([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-f", "lavfi", "-i", "testsrc2=s=1078x1438:d=1:r=24",
        "-c:v", "libx264", "-preset", "superfast", "-crf", "23",
        "-x264-params", "aq-mode=2:bframes=0:ref=1:weightp=0:rc-lookahead=5:mbtree=1:scenecut=0:keyint=240:min-keyint=1:slices=1",
        "-pix_fmt", "yuv420p", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
        "-frames:v", "1", "-threads", "1", "-f", "h264", compactPath,
      ]);
      expect(encode.exitCode).toBe(0);

      // Expand 1 encoded frame into 500 frames (~20.8 s at 24 fps, triggering 2 periodic IDR refreshes at 240 & 480)
      const state = createExpandState();
      const expanded = expandH264Holds(readFileSync(compactPath), new Map([[0, 500]]), {
        expectedCompactFrames: 1,
        keyint: 240,
        state,
      });
      expect(expanded).not.toBeNull();
      const expPath = join(dir, "expanded.h264");
      writeFileSync(expPath, expanded!);

      const mp4Path = join(dir, "out.mp4");
      const mux = Bun.spawnSync([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-r", "24", "-f", "h264", "-i", expPath,
        "-c:v", "copy", "-movflags", "+faststart", "-f", "mp4", mp4Path,
      ]);
      expect(mux.exitCode).toBe(0);

      // Strict decode check: zero warnings or errors.
      const verify = Bun.spawnSync([
        "ffmpeg", "-hide_banner", "-v", "warning", "-err_detect", "crccheck+bitstream+buffer+explode",
        "-i", mp4Path, "-f", "null", "-",
      ]);
      expect(verify.exitCode).toBe(0);
      expect(verify.stderr.toString().trim()).toBe("");

      // Exact frame count, rate, and bit-exact pixels across holds and IDR refreshes.
      const probe = JSON.parse(
        Bun.spawnSync([
          "ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0",
          "-show_entries", "stream=width,height,r_frame_rate,avg_frame_rate,nb_read_frames", "-of", "json", mp4Path,
        ]).stdout.toString(),
      ) as { streams: Record<string, string | number>[] };
      expect(probe.streams[0]).toMatchObject({
        width: 1078,
        height: 1438,
        r_frame_rate: "24/1",
        avg_frame_rate: "24/1",
        nb_read_frames: "500",
      });

      const psnr = Bun.spawnSync([
        "ffmpeg", "-hide_banner", "-i", mp4Path,
        "-lavfi", "[0:v]split[a][b];[a]select='eq(n,0)',setpts=PTS-STARTPTS[f0];[b]select='eq(n,300)',setpts=PTS-STARTPTS[f300];[f0][f300]psnr",
        "-f", "null", "-",
      ]).stderr.toString();
      expect(psnr).toContain("average:inf");
    },
  );

  test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))(
    "varias pasadas con JPEGs yuvj420p (chroma_location=center), PNGs, blurs, holds de 241 frames y distinto número de hilos mantienen SPS/PPS idénticos y 0 advertencias",
    () => {
      // Regression test: FFmpeg 7.1 preserves chroma_location=center from JPEG inputs on pass 1
      // ([h0]) while hstack on pass 2 ([s0]) resets chroma_location=unspecified, causing SPS mismatch.
      // Also tests hold=241 ((hold - 1) % 240 === 0) so periodic IDR never collides with pass 2's opening IDR.
      const photoPaths: string[] = [];
      const specs: { ext: string; size: string; pixFmt?: string; color: string }[] = [
        { ext: "jpg", size: "1467x2880", pixFmt: "yuvj420p", color: "red" },
        { ext: "jpg", size: "978x1920", pixFmt: "yuvj420p", color: "blue" },
        { ext: "png", size: "1000x1000", color: "green" },
        { ext: "jpg", size: "978x1920", pixFmt: "yuvj420p", color: "yellow" },
        { ext: "jpg", size: "828x1626", pixFmt: "yuvj420p", color: "purple" },
      ];
      for (let i = 0; i < specs.length; i += 1) {
        const s = specs[i];
        const file = join(dir, `multi-${i + 1}.${s.ext}`);
        const cmd = [
          "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
          "-f", "lavfi", "-i", `color=c=${s.color}:s=${s.size}`,
          ...(s.pixFmt ? ["-pix_fmt", s.pixFmt] : []),
          "-frames:v", "1", file,
        ];
        expect(Bun.spawnSync(cmd).exitCode).toBe(0);
        photoPaths.push(file);
      }

      const layout = planLayout([
        { width: 1467, height: 2880 },
        { width: 978, height: 1920 },
        { width: 1000, height: 1000 },
        { width: 978, height: 1920 },
        { width: 828, height: 1626 },
      ]);
      // Construct a multi-pass plan whose pass 1 ends on hold=241 ((hold - 1) % 240 === 0).
      const plan = { frames: 241 + 12 + 241 + 12 + 60 + 12 + 60 + 12 + 60, holds: [241, 241, 60, 60, 60], slide: 12 };
      const passes = planPasses(plan, 2);
      expect(passes.length).toBe(3);

      const state = createExpandState();
      const chunks: Uint8Array[] = [];
      for (let n = 0; n < passes.length; n += 1) {
        const pass = passes[n];
        const compact = planCompactSlideshow(pass.plan);
        const passH264 = join(dir, `multi-pass-${n + 1}.h264`);
        const args = compactSlideshowArgs(
          pass.plan,
          { ...layout, fit: pass.photos.map((p) => layout.fit[p]) },
          { photos: pass.photos.map((p) => photoPaths[p]), output: passH264 },
          { threads: n === 0 ? 2 : 1 },
        );
        expect(Bun.spawnSync(["ffmpeg", ...args]).exitCode).toBe(0);
        const expanded = expandH264Holds(readFileSync(passH264), compact.holdCounts, {
          expectedCompactFrames: compact.frames,
          keyint: 240,
          state,
        });
        expect(expanded, `pass ${n + 1}: ${state.failReason}`).not.toBeNull();
        chunks.push(expanded!);
      }

      const merged = join(dir, "multi-merged.h264");
      writeFileSync(merged, Buffer.concat(chunks));
      const outMp4 = join(dir, "multi-out.mp4");
      expect(Bun.spawnSync(["ffmpeg", ...muxSlideshowArgs({ video: merged, output: outMp4 })]).exitCode).toBe(0);

      const verify = Bun.spawnSync([
        "ffmpeg", "-hide_banner", "-v", "warning", "-err_detect", "crccheck+bitstream+buffer+explode",
        "-i", outMp4, "-f", "null", "-",
      ]);
      expect(verify.exitCode).toBe(0);
      expect(verify.stderr.toString().trim()).toBe("");

      const probe = JSON.parse(
        Bun.spawnSync([
          "ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0",
          "-show_entries", "stream=width,height,r_frame_rate,nb_read_frames,color_range,color_space,color_primaries,color_transfer",
          "-of", "json", outMp4,
        ]).stdout.toString(),
      ) as { streams: Record<string, string | number>[] };
      expect(probe.streams[0]).toMatchObject({
        width: 978,
        height: 1920,
        r_frame_rate: "24/1",
        nb_read_frames: String(plan.frames),
        color_range: "tv",
        color_space: "bt709",
        color_primaries: "bt709",
        color_transfer: "bt709",
      });
    },
  );
});
