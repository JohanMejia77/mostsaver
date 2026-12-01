# SPEC — "El botón MostSaver, paso a paso" (storyline A)

GOAL:    the visitor knows the three moves (save the MostSaver button as a
         bookmark, press it on the story, download) and sees the story come
         back to MostSaver by itself.
OUTPUT:  HyperFrames, 1080 x 1920, 30 fps. Web copy: H.264, 720 x 1280, no
         audio track, faststart (public/videos/story-button/).
TIME:    30 s x 30 fps = 900 frames. No music: it plays muted on the page.
WHERE:   the tool's hero, about 300 px wide (scale ~0.28). So every word meant
         to be read is >= 38 px here (>= 10.6 px on the page); titles 80 px
         (~22 px), sub-lines 50 px (~14 px).
LOOK:    the site's own hero. Ground: linear #f8f7ff -> #ebe8fc with the
         network's three glows (`hero__bg`: 38 %, 32 %, 30 %). Ink #1b1831,
         soft ink #474554, muted #5b5675. Accent: the network's gradient
         (135deg from/via/to), only on the step badges, the MostSaver button
         and bookmark, and Descargar. Plus Jakarta Sans (the site's file):
         titles 500 / 80 px / -0.028em / 1.08; sub-lines 400 / 50 px / 1.3.
         Medium: product UI on white cards, radius 56 (cards), 48 (window),
         pills fully round; card shadow 0 24px 60px -28px rgb(74 58 128/.35),
         window 0 48px 120px -48px rgb(74 58 128/.45). No grain, no vignette.
OBJECTS: a browser window (address field with favicon, toolbar download
         button, bookmarks bar labelled "Marcadores"); an arrow cursor (black,
         white edge); a story (9:16, three progress bars, avatar,
         "cuenta.publica", "2 h", a drawn sunset as its picture); MostSaver's
         panel (heading, white card, step 1, MostSaver pill, "Copiar código");
         MostSaver's result ("Listo para descargar", the picture in its dark
         frame, video.mp4, Descargar); a download bubble.
MOTION:  enter expo.out 0.35-0.45 s; UI moves power3.out; camera and colour
         power2.inOut 0.6-0.7 s; exits power3.in, 40-50 % of the entrance.
         Titles: whole line blur 8 -> 0 px + opacity in 0.2 s, no translate;
         out: blur 8 px + opacity 0 in 0.18 s. Clicks: cursor 1 -> 0.86 -> 1
         in 0.16 s, the pressed thing 1 -> 0.96. No bounce, no click rings.
SHOTS:   (title band y 150-490, browser x 60-1020, y 610-1860)
  0.0-3.0   Hook. Story already playing in the browser at instagram.com;
            "¿Quieres guardar esta historia?" / "Guárdala en 3 pasos con el
            botón MostSaver" on screen at frame 0 (poster). Progress bar runs.
  3.0-11.0  1 · Guarda el botón MostSaver. Same window loads MostSaver's
            panel. Cursor drags the MostSaver pill into the bookmarks bar
            (4.6-5.9), the bar opens a slot, the bookmark lands (5.9).
            7.0: sub-line becomes the phone note; cursor presses "Copiar
            código", which turns "Código copiado".
  11.0-16.2 2 · Abre la historia en instagram.com. Cursor clicks the address
            field, the address is typed, Enter: the story opens and plays.
  16.2-19.6 3 · Pulsa el marcador MostSaver. Camera pushes in on the bar
            (x1.32), cursor presses the bookmark (17.15); the page returns to
            MostSaver and the story card itself is carried into the result's
            picture frame while the result card builds around it (17.6-18.6).
  19.6-25.6 Descárgala (check badge). Cursor presses Descargar (21.6); the
            toolbar's download button fills and shows video.mp4 done.
  25.6-30.0 "Solo historias públicas" / "Tu contraseña nunca llega a
            MostSaver" over the finished result. Held (data-hold).
BANNED:  dark void; glow other than the site's ground; mesh or glass cards
         that the site does not use; three cards in a row; everything
         centred; titles that drift after landing; bounce on UI; click rings;
         a docked logo or a brand end card; a drawn copy of Instagram's or
         Facebook's own interface (the story is a generic story card);
         claims the page does not make.
QA:      0 (poster reads alone), 4.4 (cursor on the pill), 5.2 (drag mid-air),
         6.4 (bookmark in the bar), 8.8 (phone note + "Código copiado"),
         11.9 (typing), 14 (story open), 17.2 (press, zoomed), 18.1 (carry
         mid-flight), 21.0 (result), 23.0 (download done), 28 (end line).
