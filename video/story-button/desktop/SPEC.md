# SPEC — "El botón MostSaver, paso a paso", desktop (storyline A)

GOAL:    a visitor at a computer knows the three moves (drag the MostSaver
         button to the bookmarks bar, press it on the story, download) and sees
         the story come back to MostSaver by itself.
OUTPUT:  HyperFrames, 1920 x 1080, 30 fps. Web copy: H.264 1280 x 720, no
         audio track, faststart (public/videos/story-button/*-desktop.mp4).
TIME:    30 s x 30 fps = 900 frames. No music: it plays muted on the page.
WHERE:   the tool's hero text column on a computer, about 450-520 px wide
         (scale ~0.24-0.27). Titles 80 px (~20 px there), lines 50 px
         (~12 px), every interface word >= 40 px.
LOOK:    the site's own hero. Ground: linear #f8f7ff -> #ebe8fc with the
         network's three glows (`hero__bg`: 38 %, 32 %, 30 %). Ink #1b1831,
         soft ink #474554, muted #5b5675. Accent: the network's gradient
         (135deg from/via/to), only on the step badges, the MostSaver button
         and bookmark, and Descargar. Plus Jakarta Sans (the site's file):
         titles 500 / 80 px / -0.028em / 1.08; lines 400 / 50 px / 1.3,
         balanced. Japanese (lang ja): kana and kanji in Noto Sans JP, titles
         72 px / 0 / 1.24 with palt, lines 46 px / 1.4, broken between
         phrases (auto-phrase). Product UI on white cards, radius 52-56 (cards), 44
         (window), pills fully round; card shadow 0 24px 60px -28px
         rgb(74 58 128/.35), window 0 48px 120px -48px rgb(74 58 128/.45).
LAYOUT:  words in a column at x 110-830, centred vertically, badge above the
         title; browser window x 900-1830, y 90-990: toolbar 230 px (address
         field, bookmarks bar labelled "Marcadores"), page 668 px.
OBJECTS: a browser window (address field with favicon, toolbar download
         button, bookmarks bar); an arrow cursor (black, white edge); a story
         (9:16, progress bars, avatar, "cuenta.publica", "2 h", a drawn
         sunset); MostSaver's panel (heading, white card, step 1, MostSaver
         pill, "Copiar código"); MostSaver's result as a computer shows it (the
         picture in its dark frame, then video.mp4 beside Descargar); a
         download bubble.
MOTION:  enter expo.out 0.35-0.45 s; UI moves power3.out; camera and colour
         power2.inOut 0.6-0.7 s; exits power3.in, 40-50 % of the entrance.
         Titles: whole line blur 8 -> 0 px + opacity in 0.2 s, no translate;
         out: blur 8 px + opacity 0 in 0.18 s. Clicks: cursor 1 -> 0.86 -> 1
         in 0.16 s, the pressed thing 1 -> 0.96. No bounce, no click rings.
SHOTS:
  0.0-3.0   Hook. Story already playing at instagram.com; "¿Quieres guardar
            esta historia?" / "Guárdala en 3 pasos con el botón MostSaver" on
            screen at frame 0 (poster).
  3.0-11.0  1 · Guarda el botón MostSaver. The window loads MostSaver's panel;
            the cursor drags the MostSaver pill into the bookmarks bar
            (4.6-5.9), the bar opens a slot, the bookmark lands (5.9). 7.0: the
            line becomes the phone note; the cursor presses "Copiar código"
            ("Código copiado" for 2.5 s).
  11.0-16.2 2 · Abre la historia en instagram.com. Address field clicked, the
            address typed, Enter: the story opens and plays.
  16.2-19.6 3 · Pulsa el marcador MostSaver. Push-in x1.3 on the bar from its
            left; press (17.15); back to MostSaver, the story card carried into
            the result's picture frame while the result builds (17.6-18.6).
  19.6-25.6 Descárgala (check badge). Descargar pressed (21.6); the toolbar's
            download button fills and shows video.mp4 done.
  25.6-30.0 "Públicas o privadas, si puedes verlas" (until 2026-12-01
            "Solo historias públicas") / "Tu contraseña nunca llega a
            MostSaver" over the finished result. Held (data-hold).
PROFILE: the Instagram profile pictures' video (`kind: profile`, 2026-12-03):
         the same shots and timings on a profile, not a story. The account is
         made up: "Luna", the phone version's drawn cat. Its picture is on the
         left, as a computer shows a profile (a 238 px circle in the accent's
         ring), with its name beside it and one row of pastel posts, on a white
         page at instagram.com/….
  0.0-3.0   "¿Quieres guardar esta foto de perfil?"
  11.0-16.2 2 · Abre el perfil en instagram.com.
  17.6-18.6 the profile fades (0.3 s); the circle crosses to the result's
            356 px frame (0.9 s power3.inOut) and, from 18.07, opens whole and
            square (0.5 s). Nothing else moves differently.
  25.6-30.0 "Al mayor tamaño que guarda Instagram", the tool's own claim.
BANNED:  dark void; glow other than the site's ground; glass the site does not
         use; three cards in a row; titles that drift after landing; bounce on
         UI; click rings; a docked logo or a brand end card; a drawn copy of
         Instagram's or Facebook's own interface; claims the page does not
         make; a lone word on a line's end.
QA:      0 (poster reads alone), 4.4 (cursor on the pill), 5.75 (drop),
         6.4 (bookmark in the bar), 8.8 (phone note + "Código copiado"),
         12.3 (typing), 14 (story open), 17.3 (press, zoomed, "Marcadores" in
         frame), 18.1 (carry), 21.7 (Descargar), 23 (download done), 28;
         profile: 17.8, 18.05, 18.2, 18.35.
