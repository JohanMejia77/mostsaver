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
