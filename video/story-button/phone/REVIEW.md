# Review — phone version (9:16), Instagram and Facebook, Spanish

2026-12-01. The vertical video, rebuilt around the phone flow at the owner's
request ("todo mundo mira historias desde el teléfono").

## Creative calls

- Storyline A (one phone, one take, a finger doing the work); B and C in
  STORYLINES.md were not built.
- The steps are the site's own phone hint, in its order, kept as the panel's
  three numbered steps: step 1 has three beats (copy the code, bookmark the
  page from the menu's star, edit the bookmark: name MostSaver, paste the code
  as its address).
- The bookmark is found the way the site tells Chrome users: typing MostSaver
  in the address bar, where it comes up as a starred suggestion with its code.
  Safari's own way (its bookmarks list) is not shown.
- Facebook's variant turns on the desktop site from the same menu before
  opening the story (`desktopSite`), as the site's phone hint asks.
- The browser is generic (no browser's logo), its words Spanish and plain:
  "Marcador añadido", "Editar marcador", "Pegar", "Sitio de escritorio", "Ir".
- A touch mark shows each tap (held longer for the long press on the address
  field); it does not ring outwards.
- Silent on purpose: it plays muted on the page.

## Measured

- `check`: 0 errors. Kept warnings: `outside_safe_zone` (TikTok/Reels zones;
  this plays on the site), `film_silent`, the one-file warnings (variables),
  `contrast_aa_failure` at 8.33 s (a sample taken while the editor slides over
  the panel), `line_unread` for the old bookmark name, which is replaced on
  purpose.
- Layers that cover the page on purpose (menu, editor, keyboard, suggestions,
  snackbars) carry `data-layout-allow-occlusion`.
- Snapshots of every tap and state (SPEC QA times); decoded frames of both
  renders (1080 x 1920, 900 frames, 30.0 s), Facebook's desktop-site beat
  included. Web copies: 900 x 1600 H.264 CRF 27, no audio, moov first,
  850 KB (Instagram) and 883 KB (Facebook); posters 24 KB WebP.
- On the page (dev server, phone emulation): the phone video is the one
  shown, it starts muted about 0.8 s after load and the desktop one is never
  downloaded.

## Fixed in this pass

- An apostrophe in a variable's label ended the variables attribute early
  (invalid JSON).
- The editor was drawn (off screen) before it slid in; it now shows only
  while on screen.
- The pasted code and the bookmark suggestion were up too briefly to read;
  the suggestions now come while typing, the save waits 0.1 s more.
- The menu opened while the finger still showed on ⋮, so the mark seemed to
  press "reload"; the menu now opens once the finger lifts.

## Not checked

- No sound. No other language or right-to-left layout yet (see ../README.md).
- Real browsers differ (Chrome, Samsung Internet, Safari); this one is
  generic.

## English (2026-12-02)

The owner asked for English for every other language. `variants/*-en.json`
carry the site's own English (en.json: "Copy code", "Instagram asks you to
sign in", "Ready to download", "Download") and the phone flow's steps from its
English phone hint; the browser speaks plain English ("New tab", "Bookmark
added", "Edit bookmark", "Paste", "Desktop site", "Go"). The keyboard's ñ is
now a variable (`keyExtra`), empty in English, so the middle row is a-l.
Rendered both (1080 x 1920, 900 frames, 30.0 s) and looked at their frames;
web copies 842 KB (Instagram) and 855 KB (Facebook), posters 22 KB. Every
language but Spanish shows them (`STORY_VIDEO_FALLBACK`).

## Profile pictures (2026-12-03)

The Instagram profile picture tool shipped without videos. These are its phone
ones, in Spanish and in English (`variants/instagram-profile-*.json`,
`kind: profile`): the stories' composition, shots and timings, on a profile.

- No real account or person: "Luna" is made up and its picture is a drawn cat;
  its address is only "instagram.com/…". The profile page is drawn plainly
  (name, two grey lines, pastel posts), not as a copy of Instagram's own.
- The circle grows into the result's frame and opens whole and square: what
  the tool gives, against the little circle on the profile.
- The closing line is the tool's own claim, "Al mayor tamaño que guarda
  Instagram". The stories' "Públicas o privadas, si puedes verlas" is not
  used: the tool's texts do not promise private accounts' pictures.
- `check`: exit 0 and no errors on the defaults and on both variants (in a
  copy of the project with the variant's values as its defaults), and no
  finding the composition did not already have.
- The story videos did not change: 32 frames of `instagram-es` and
  `facebook-es` are byte-identical to the ones from before `kind` existed.
- Rendered both (1080 x 1920, 900 frames, 30.0 s) and looked at their frames;
  web copies 869 KB (Spanish) and 853 KB (English), posters 28 and 26 KB.
- On the page (375 x 667, dev server): the video's top is 350-471 px down the
  page in the 30 languages, 410 in Spanish, so always on the first screen. It
  plays by itself, muted, and the desktop one is not downloaded.

## Japanese (2026-12-05)

The owner asked for the videos in Japanese. `variants/*-ja.json` (three
videos) carry the site's own Japanese (ja.json: 「コードをコピー」,
「コードをコピーしました」, 「Instagramへのログインが必要です」,
「ダウンロードの準備完了」, 「ダウンロード」, 「動画」/「写真」, and each tool's
title as the bookmark's old name) and the phone flow of its Japanese phone hint.
The browser speaks Chrome's Japanese: 新しいタブ, ブックマーク, 履歴, PC 版サイト,
ブックマークを追加しました · 編集, ブックマークの編集, 貼り付け, 開く; the
keyboard's extra key is ー, as on a Japanese romaji keyboard.

- Type: Plus Jakarta Sans has no Japanese, so kana and kanji come from a
  subset of Noto Sans JP (`assets/fonts/noto-sans-jp.woff2`, 110 KB, made by
  `../japanese-font.ts`), whose range is Japanese only. A new variable,
  `lang` (default `es`), sets the page's language; with `ja`, `:lang(ja)`
  rules break lines between phrases (`word-break: auto-phrase`), set titles
  at 72 px / 1.24 with `palt` and lines at 46 px / 1.4, bring the panel's
  heading to 42 px (one line) and widen the copy button to 580 px for
  「コードをコピーしました」.
- The story's account is "user.name": "public.account" pushed 「2時間」 out of
  the computer version's story card. The profile video closes on
  「Instagram上の最大サイズで」, the tool's claim, with no size promised.
- Spanish did not change: 13 frames of the defaults are pixel-identical to
  the ones from before (PSNR ∞), and the font face never covers Latin.
- `check`: exit 0 and no errors on the three (copies with the variant's values
  as defaults). Beyond the Spanish findings, `line_unread` flags the snackbar
  and the 貼り付け bubble: browser feedback with the same timing in every
  language, not lines to read.
- Rendered the three (1080 x 1920, 900 frames, 30.0 s) and looked at their
  frames; web copies 810 KB (Instagram), 844 KB (Facebook) and 828 KB
  (profile picture), posters 21 to 25 KB.
- On the page (375 x 812, dev server, /ja/instagram/story-downloader): the
  Japanese phone video is the one shown, at the same place (top 397 px), and
  it starts by itself.
