import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseImageSize, readImageSize } from "./image-size";

const dir = mkdtempSync(join(tmpdir(), "image-size-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("parseImageSize y readImageSize", () => {
  test("rechaza cabeceras truncadas, desconocidas o con dimensiones imposibles", () => {
    // 8-byte mock JPEG head (no SOF marker): returns null so caller falls back to ffprobe.
    expect(parseImageSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]))).toBeNull();
    expect(parseImageSize(new TextEncoder().encode("<html>nope</html>"))).toBeNull();
    expect(parseImageSize(new Uint8Array([0, 1, 2]))).toBeNull();
  });

  test("lee PNG IHDR y WebP (VP8, VP8L y VP8X) sin lanzar ffprobe", () => {
    // Minimal PNG IHDR: 1080 × 1440
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(png.buffer).setUint32(16, 1080, false);
    new DataView(png.buffer).setUint32(20, 1440, false);
    expect(parseImageSize(png)).toEqual({ width: 1080, height: 1440 });

    // Minimal WebP VP8X: 1200 × 900 (stored as value - 1 in 24-bit LE)
    const vp8x = new Uint8Array(30);
    vp8x.set(new TextEncoder().encode("RIFF\x00\x00\x00\x00WEBPVP8X"));
    const w = 1200 - 1;
    const h = 900 - 1;
    vp8x[24] = w & 0xff;
    vp8x[25] = (w >> 8) & 0xff;
    vp8x[26] = (w >> 16) & 0xff;
    vp8x[27] = h & 0xff;
    vp8x[28] = (h >> 8) & 0xff;
    vp8x[29] = (h >> 16) & 0xff;
    expect(parseImageSize(vp8x)).toEqual({ width: 1200, height: 900 });

    // Minimal WebP VP8 (lossy): 640 × 480
    const vp8 = new Uint8Array(30);
    vp8.set(new TextEncoder().encode("RIFF\x00\x00\x00\x00WEBPVP8 "));
    vp8.set([0x9d, 0x01, 0x2a], 23);
    new DataView(vp8.buffer).setUint16(26, 640, true);
    new DataView(vp8.buffer).setUint16(28, 480, true);
    expect(parseImageSize(vp8)).toEqual({ width: 640, height: 480 });

    // Minimal WebP VP8L (lossless): 720 × 1280
    const vp8l = new Uint8Array(30);
    vp8l.set(new TextEncoder().encode("RIFF\x00\x00\x00\x00WEBPVP8L"));
    vp8l[20] = 0x2f;
    new DataView(vp8l.buffer).setUint32(21, (720 - 1) | ((1280 - 1) << 14), true);
    expect(parseImageSize(vp8l)).toEqual({ width: 720, height: 1280 });
  });

  test.skipIf(!Bun.which("ffmpeg"))("lee JPEG reales (y aplica orientación EXIF 6 igual que FFmpeg) y PNG/WebP reales", async () => {
    const make = (args: string[], name: string) => {
      const path = join(dir, name);
      const run = Bun.spawnSync(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", ...args, path]);
      if (run.exitCode !== 0) throw new Error(run.stderr.toString());
      return path;
    };

    const jpg = make(["-f", "lavfi", "-i", "color=c=red:s=1078x1438:d=1", "-frames:v", "1"], "photo.jpg");
    expect(await readImageSize(jpg)).toEqual({ width: 1078, height: 1438 });

    const png = make(["-f", "lavfi", "-i", "color=c=blue:s=300x400:d=1", "-frames:v", "1"], "photo.png");
    expect(await readImageSize(png)).toEqual({ width: 300, height: 400 });

    // Inject EXIF APP1 Orientation = 6 (90 deg CW): width and height swap to match FFmpeg's decoded frame.
    const rawJpg = readFileSync(jpg);
    const exif = Buffer.from([
      0xff, 0xe1, 0x00, 0x22,
      0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
      0x4d, 0x4d, 0x00, 0x2a,
      0x00, 0x00, 0x00, 0x08,
      0x00, 0x01,
      0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00,
    ]);
    const rotated = join(dir, "rotated.jpg");
    writeFileSync(rotated, Buffer.concat([rawJpg.subarray(0, 2), exif, rawJpg.subarray(2)]));
    expect(await readImageSize(rotated)).toEqual({ width: 1438, height: 1078 });
  });
});
