# Review — 2026-12-01, Instagram and Facebook, Spanish

## Creative calls

- Built storyline A (one browser window, one take, a cursor doing the work).
  B (the panel's three cards rebuilding) would repeat the panel shown beside
  the video; C (the bookmark as a character) invents what happens inside the
  browser.
- The spine is the computer flow (drag the button to the bookmarks bar, press
  it on the story), the panel's main path and the same on both networks. Phones
  get one line in step 1 ("copia su código en un marcador" / "guarda su código
  como marcador"), with the panel's own "Copiar código" pressed; the panel next
  to the video keeps the full phone hint (and Facebook's desktop-site note).
- Silent on purpose: it plays muted on the page, so `film_silent` is kept.
- Sized for the page, not for a phone screen: about 300 px wide there, so
  titles are 80 px, lines 50 px and every interface word >= 38 px.
- The story is a drawn, generic story card (progress bars, avatar,
  "cuenta.publica", a sunset), not Instagram's or Facebook's interface. The
  address bar shows "MostSaver" for the site, since its public domain is not in
  the repo; set `siteName` per variant once it is fixed.
- One file instead of sub-compositions, so `--variables-file` sets every word,
  colour and icon of a render (sub-compositions only take their host's values).

## Measured

- `check`: 0 errors. Kept warnings: `outside_safe_zone` (TikTok/Reels/Shorts
  zones; this plays on the site, with no platform UI over it),
  `film_silent`, `composition_file_too_large` / `timeline_track_too_dense` /
  `nested_structure_needs_subcomposition` (one file, see above),
  `content_overlap` at 4.69 s (the dragged link over its own button, as a
  browser draws it).
- Contrast and motion audits: clean.
- Snapshots at the SPEC's QA times, the drag (4.5-6.3 s, 8 frames), and the
  review set: beats, the five title seams, and every beat at 360 px wide.
- Both renders: 1080 x 1920, 30 fps, 900 frames, 30.0 s; decoded frames looked
  at for each. Web copies: 900 x 1600 H.264 CRF 27, no audio, moov first,
  775 KB (Instagram) and 791 KB (Facebook); posters 24 KB WebP.

## Fixed in this pass

- The dragged link and the cursor went under the toolbar (z-index) while
  crossing the bookmarks bar.
- The drop landed 60 px left of the bookmark's place; the bar's placeholders
  now open exactly the bookmark's width.
- The push-in on step 3 cut "Marcadores"; it now zooms from the bar's left.
- The cursor covered "Descargar" and the panel heading at rest.
- The page loads went through a grey wash (light page over the dark story
  viewer); the viewer's ground now turns light first.
- "Código copiado" now turns back after 2.5 s, as the site's button does.
- Facebook's render kept Instagram's gradient: `--accent` was declared on
  `:root`, above where the render's variables are set; it is on `#root` now.

## Not checked

- No sound to hear. No other language or right-to-left layout yet (see
  README: fonts and mirroring).
- Real Instagram/Facebook story pages were not captured (they need a signed-in
  session); the story is drawn.

## Weakest shot

7-11 s, the phone note: a desktop cursor presses "Copiar código" while the line
talks about phones. With more time: a phone-only version for coarse pointers.
The closing (25.6-30 s) holds still for 4 s by design (`data-hold`).
