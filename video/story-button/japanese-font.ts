/**
 * The Japanese videos' font: Plus Jakarta Sans, the site's face, has no
 * Japanese, so the compositions draw it with Noto Sans JP (SIL OFL 1.1,
 * assets/fonts/OFL-noto-sans-jp.txt). Not the whole font (megabytes): a subset
 * with every kana and the other Japanese characters of the variants/*-ja.json
 * files, which Google Fonts cuts on request. Run it again after changing the
 * Japanese words, from the repo root:
 *
 *   bun video/story-button/japanese-font.ts
 *
 * It writes assets/fonts/noto-sans-jp.woff2 into both versions (phone and
 * desktop), variable from 400 to 700, and fails if the font lacks a character.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir);
const VERSIONS = ["phone", "desktop", "phone-safari", "desktop-safari"] as const;

/** The blocks the compositions' @font-face sends to this font (its unicode-range). */
const JAPANESE = [
  [0x3000, 0x30ff], // CJK punctuation, hiragana, katakana
  [0x3400, 0x4dbf], // CJK extension A
  [0x4e00, 0x9fff], // CJK ideographs (kanji)
  [0xff00, 0xffef], // full-width forms: （）：？！
] as const;

/** Always in: every kana and the usual punctuation, so a reworded line rarely needs a new font. */
const ALWAYS = [
  [0x3001, 0x3002], // 、。
  [0x300c, 0x300f], // 「」『』
  [0x301c, 0x301c], // 〜
  [0x3041, 0x3096], // hiragana
  [0x309b, 0x309e], // voicing marks, iteration marks
  [0x30a1, 0x30fe], // katakana, ・ and ー
  [0xff01, 0xff01], // ！
  [0xff08, 0xff09], // （）
  [0xff1a, 0xff1a], // ：
  [0xff1f, 0xff1f], // ？
] as const;

const isJapanese = (code: number) => JAPANESE.some(([from, to]) => code >= from && code <= to);

function wordsOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value && typeof value === "object") return Object.values(value).flatMap(wordsOf);
  return [];
}

const codes = new Set<number>();
for (const [from, to] of ALWAYS) for (let code = from; code <= to; code++) codes.add(code);
let files = 0;
for (const version of VERSIONS) {
  const dir = join(ROOT, version, "variants");
  for (const name of readdirSync(dir).filter((file) => file.endsWith("-ja.json"))) {
    files++;
    for (const words of wordsOf(JSON.parse(readFileSync(join(dir, name), "utf8")))) {
      for (const char of words) {
        const code = char.codePointAt(0)!;
        if (isJapanese(code)) codes.add(code);
      }
    }
  }
}
if (files === 0) throw new Error("No variants/*-ja.json files found.");

const text = String.fromCodePoint(...[...codes].sort((a, b) => a - b));
const css = await fetch(
  `https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400..700&text=${encodeURIComponent(text)}`,
  // Google Fonts answers with WOFF2 only to browsers that read it.
  {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    },
  },
).then((response) => {
  if (!response.ok) throw new Error(`Google Fonts answered ${response.status}.`);
  return response.text();
});

const faces = [...css.matchAll(/src:\s*url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)\s*format\('woff2'\)/g)];
if (faces.length !== 1) throw new Error(`Expected one WOFF2 face, got ${faces.length}:\n${css}`);

// The face's unicode-range lists what the font has: every character asked for must be there.
const covered = new Set<number>();
for (const [, from, to] of (css.match(/unicode-range:([^;]+);/)?.[1] ?? "").matchAll(/U\+([0-9a-f]+)(?:-([0-9a-f]+))?/gi)) {
  for (let code = parseInt(from, 16); code <= parseInt(to ?? from, 16); code++) covered.add(code);
}
const missing = [...codes].filter((code) => !covered.has(code));
if (missing.length > 0) throw new Error(`Noto Sans JP lacks: ${String.fromCodePoint(...missing)}`);

const font = await fetch(faces[0][1]).then(async (response) => {
  if (!response.ok) throw new Error(`The font download answered ${response.status}.`);
  return Buffer.from(await response.arrayBuffer());
});
if (font.subarray(0, 4).toString("latin1") !== "wOF2") throw new Error("The download is not a WOFF2 font.");

for (const version of VERSIONS) writeFileSync(join(ROOT, version, "assets/fonts/noto-sans-jp.woff2"), font);
console.log(`noto-sans-jp.woff2: ${codes.size} characters from ${files} variants, ${(font.length / 1024).toFixed(1)} KB, in ${VERSIONS.join(" and ")}.`);
