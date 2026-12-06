# Review — desktop version (16:9), Instagram and Facebook, Spanish

2026-12-01. First made as the vertical video; the owner asked for the vertical
one to teach the phone flow (`../phone/`) and for this computer flow to be
horizontal 16:9. Recomposed: words in a column on the left, the browser window
on the right; same beats and timings.

## Creative calls

- Storyline A (one browser window, one take, a cursor doing the work); B and C
  in STORYLINES.md were not built.
- Shown only where the pointer is not coarse, so the computer flow never
  reaches a phone; step 1 still names the phone way in one line.
- Silent on purpose: it plays muted on the page (`film_silent` kept).
- Sized for about 450-520 px on the page: titles 80 px, lines 50 px,
  interface words >= 40 px.
- The result is drawn as the site lays it out on a computer: the picture,
  then video.mp4 beside Descargar.
- The address bar shows "MostSaver" for the site: its public domain is not in
  the repo; set `siteName` per variant once it is fixed.
- One file instead of sub-compositions, so `--variables-file` sets every word,
  colour and icon of a render.

## Measured

- `check`: 0 errors. Kept warnings: `composition_file_too_large`,
  `timeline_track_too_dense`, `nested_structure_needs_subcomposition` (one
  file, see above), `film_silent`, `content_overlap` at ~5 s (the dragged link
  over its own button, as a browser draws it).
- Snapshots at the SPEC's QA times; drop alignment and the push-in framing
  checked frame by frame. Renders: 1920 x 1080, 900 frames, 30.0 s. Web
  copies: 1280 x 720 H.264 CRF 27, no audio, moov first, 533 KB (Instagram)
  and 542 KB (Facebook); posters 16 KB WebP.
- On the page at 1280 x 800 with a mouse: 453 x 255 px under the lead, whole
  within the first screen; it plays muted, the phone one is never
  downloaded.

## Fixed in the 16:9 pass

- The story's "2 h" broke onto two lines in the narrower story card.
- The bookmarks bar's other bookmarks touched "Marcadores".
- The cursor covered the end of "Descargar".
- Lines left a lone word at their end (now balanced).

## Not checked

- No sound. No other language or right-to-left layout yet (see ../README.md).
- Real Instagram/Facebook pages were not captured (they need a signed-in
  session); the story is drawn.

## English (2026-12-02)

`variants/*-en.json`, from the site's English copy. "Press the MostSaver
bookmark" broke into three lines in the 720 px column, so step 3 reads
"Press MostSaver in the bar" (the shot is the bar, zoomed in on it). Rendered
both (1920 x 1080, 900 frames, 30.0 s) and looked at their frames; web copies
525 KB (Instagram) and 536 KB (Facebook), posters 15 KB. Every language but
Spanish shows them (`STORY_VIDEO_FALLBACK`).

## Profile pictures (2026-12-03)

The computer videos of the Instagram profile picture tool, as in the phone
version (see its review for the account, the closing line and what `check`
says): `variants/instagram-profile-*.json`, `kind: profile`.

- A profile is laid out as a computer shows it: the picture on the left, the
  name beside it and one whole row of posts under them, as the window ends
  where a second row would start.
- "Al mayor tamaño que guarda Instagram" takes three lines in the 720 px
  column in Spanish; it still clears the window and the frame's edges.
- The story videos did not change: 20 frames of `instagram-es` and
  `facebook-es` are byte-identical to the ones from before `kind` existed.
- Rendered both (1920 x 1080, 900 frames, 30.0 s) and looked at their frames;
  web copies 570 KB (Spanish) and 564 KB (English), posters 19 and 18 KB.
- On the page at 1280 x 800 with a mouse: 453 x 255 px under the intro. It ends
  at 786 px in Spanish and was cut by up to 17 px in nine languages, whose
  intros took five lines (de, it, ja, pl, pt, ru, uk, nl and el). Their intros
  are now four lines long, so every video is whole on the first screen.

## Japanese (2026-12-05)

The computer videos in Japanese, as in the phone version (see its review for
the words, the font and what `check` says): `variants/*-ja.json`, `lang: ja`.

- Titles are 72 px in Japanese, so the 720 px column holds about ten
  characters a line. Step 3 reads 「ブックマークのMostSaverを押す」 (two even
  lines, and the bar is labelled ブックマーク); the profile hook drops この
  (「この / プロフィール写真を / 保存したい？」 took three lines).
- The story card is narrow: "public.account" with 「2時間」 ran past it, so the
  Japanese account is "user.name".
- 「コードをコピーしました」 is wider than the button: in Japanese it is 580 px
  wide, and the cursor's click still lands on it.
- Spanish did not change: 10 frames of the defaults are pixel-identical to the
  ones from before (PSNR ∞).
- Rendered the three (1920 x 1080, 900 frames, 30.0 s) and looked at their
  frames; web copies 519 KB (Instagram), 526 KB (Facebook) and
  547 KB (profile picture), posters 14 to 16 KB.
- On the page (1280 x 800, dev server, /ja/instagram/story-downloader and
  /ja/facebook/story-downloader): the Japanese computer video is the one
  shown, at the same place (453 x 255, top 459 px), and it starts by itself.
