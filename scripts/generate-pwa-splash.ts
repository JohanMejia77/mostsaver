import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import sharp from "sharp";
import { IOS_SPLASH_ASSETS, type SplashScheme } from "../src/lib/pwa/splash";
import { THEME_COLORS } from "../src/lib/theme/color-scheme";

const ROOT = resolve(import.meta.dir, "..");

/**
 * Renders a crisp, language-neutral launch splash PNG matching DESIGN.md:
 * solid day (`#fcf8ff`) or night (`#12101f`) surface matching first paint so
 * the hand-off from native OS splash to the page has zero color flash, with
 * the centered Aurora MostSaver app icon (plus subtle dark-mode inner hairline).
 */
function splashSvg(width: number, height: number, scheme: SplashScheme): string {
  const bg = THEME_COLORS[scheme];
  const minSide = Math.min(width, height);
  const iconSize = Math.round(Math.min(Math.max(minSide * 0.22, 160), 340));
  const x = Math.round((width - iconSize) / 2);
  const y = Math.round((height - iconSize) / 2);
  const scale = iconSize / 64;
  const darkEdge =
    scheme === "dark"
      ? `<rect width="63" height="63" x="0.5" y="0.5" rx="17.5" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1"/>`
      : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#B4524A"/>
      <stop offset=".55" stop-color="#8E4BB5"/>
      <stop offset="1" stop-color="#5341CD"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="${bg}"/>
  <g transform="translate(${x} ${y}) scale(${scale})">
    <rect width="64" height="64" rx="18" fill="url(#g)"/>
    ${darkEdge}
    <path d="M32 14v24m-10-10 10 10 10-10M18 46h28" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
</svg>`;
}

let totalBytes = 0;

for (const asset of IOS_SPLASH_ASSETS) {
  const out = resolve(ROOT, "public", asset.url.slice(1));
  mkdirSync(dirname(out), { recursive: true });
  const png = await sharp(Buffer.from(splashSvg(asset.pixelWidth, asset.pixelHeight, asset.scheme)))
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();
  writeFileSync(out, png);
  totalBytes += png.length;
}

console.log(
  `Generated ${IOS_SPLASH_ASSETS.length} splash screens (${(totalBytes / 1024).toFixed(1)} KiB total).`,
);
