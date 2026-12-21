# SPEC — "El botón MostSaver, paso a paso", phone Safari (9:16)

GOAL:    a visitor on an iPhone using Safari knows how to make the MostSaver
         bookmark (copy the code, tap Share -> Add Bookmark -> Save, open
         Bookmarks -> Edit -> rename MostSaver and paste the code as its URL)
         and use it (open the story or profile in Safari, open Bookmarks and
         tap MostSaver), and sees it come back to MostSaver.
OUTPUT:  HyperFrames, 1080 x 1920, 30 fps. Web copy: H.264 900 x 1600, no
         audio track, faststart (public/videos/story-button/*-phone-safari.mp4).
TIME:    30 s x 30 fps = 900 frames. No music: it plays muted on the page.
WHERE:   the tool's hero on a touch screen in Safari, about 300-340 px wide.
LOOK:    identical design language to ../phone/ (site ground and glows, ink,
         network accent, Plus Jakarta Sans + Noto Sans JP subset). Whole iPhone
         frame (top 430, width 708, height 1460, ~2.06:1 iPhone ratio, radius
         102) so Safari's bottom address
         pill (aA, centered domain, reload) and bottom toolbar (<, >, Share,
         Bookmarks, Tabs) sit clearly inside the frame. Native iOS light sheets
         (#f2f1f7 with white grouped cards) for Share, Add Bookmark, Bookmarks,
         and Edit Bookmark.
SHOTS:
  0.0-2.4   Hook. Story (or Luna profile) full screen in iOS Safari.
  2.4-4.8   1 · Copia el código del botón. Tap "Copiar código".
  4.8-8.8   1 · Guarda la página en marcadores. Tap Share -> "Añadir marcador"
            -> "Guardar".
  8.8-14.4  1 · Cambia su dirección por el código. Tap Bookmarks -> "Editar" ->
            tap bookmark -> rename to MostSaver, long-press URL -> "Pegar" ->
            "OK".
  14.4-18.6 2 · Abre la historia en instagram.com (or facebook.com). Tap bottom
            address bar (it glides above the keyboard), type URL, tap Ir.
            Facebook (`desktopSite`): tap aA -> "Sitio web para ordenadores".
  18.6-23.2 3 · Abre Marcadores y toca MostSaver. Tap Bookmarks icon -> tap
            MostSaver -> returns to MostSaver result with carry transition.
  23.2-27.0 Descárgala. Tap Descargar -> download circle fills in address bar +
            "video.mp4 · Descargas" pill.
  27.0-30.0 Closing line, held (`data-hold`).
BANNED:  Apple/Safari logo; real accounts; expanding tap rings; lone orphan
         words.
QA:      0, 3.5, 5.7, 6.9, 9.6, 10.6, 11.4, 12.4, 13.0, 15.2, 16.8, 19.6,
         21.8, 22.5, 25.0, 25.8, 28.5; Facebook: 16.5, 17.0, 17.6.
