import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import sharp from "sharp";

const ROOT = resolve(import.meta.dir, "..");

/**
 * Standard icon ("purpose: any"): matches src/app/icon.svg with the Aurora
 * gradient and rounded corners (rx=18 on a 64x64 grid).
 */
function anyIconSvg(size: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#B4524A"/>
      <stop offset=".55" stop-color="#8E4BB5"/>
      <stop offset="1" stop-color="#5341CD"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="18" fill="url(#g)"/>
  <path d="M32 14v24m-10-10 10 10 10-10M18 46h28" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
}

/**
 * Full-bleed icon for Android maskable icons and iOS apple-touch-icon:
 * square edge-to-edge Aurora gradient (no transparency so OS masks never reveal
 * white or black corners) with the mark comfortably inside the inner 60% safe zone.
 */
function fullBleedIconSvg(size: number, glyphScale: number): string {
  const offset = ((1 - glyphScale) * 64) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#B4524A"/>
      <stop offset=".55" stop-color="#8E4BB5"/>
      <stop offset="1" stop-color="#5341CD"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" fill="url(#g)"/>
  <g transform="translate(${offset} ${offset}) scale(${glyphScale})">
    <path d="M32 14v24m-10-10 10 10 10-10M18 46h28" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
</svg>`;
}

const TARGETS = [
  { path: "public/icons/icon-192.png", svg: anyIconSvg(192), size: 192 },
  { path: "public/icons/icon-512.png", svg: anyIconSvg(512), size: 512 },
  { path: "public/icons/icon-maskable-192.png", svg: fullBleedIconSvg(192, 0.72), size: 192 },
  { path: "public/icons/icon-maskable-512.png", svg: fullBleedIconSvg(512, 0.72), size: 512 },
  { path: "src/app/apple-icon.png", svg: fullBleedIconSvg(180, 0.88), size: 180 },
] as const;

for (const target of TARGETS) {
  const out = resolve(ROOT, target.path);
  mkdirSync(dirname(out), { recursive: true });
  const png = await sharp(Buffer.from(target.svg))
    .resize(target.size, target.size)
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();
  writeFileSync(out, png);
  console.log(`wrote ${target.path} (${png.length} bytes)`);
}
