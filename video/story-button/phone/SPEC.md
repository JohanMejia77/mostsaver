# SPEC — "El botón MostSaver, paso a paso", phone (storyline A)

GOAL:    a visitor on a phone knows how to make the MostSaver bookmark (copy the
         code, bookmark any page, put the code as its address) and use it (open
         the story in the browser, type MostSaver in the address bar, tap the
         bookmark), and sees the story come back to MostSaver.
OUTPUT:  HyperFrames, 1080 x 1920, 30 fps. Web copy: H.264 900 x 1600, no
         audio track, faststart (public/videos/story-button/*-phone.mp4).
TIME:    30 s x 30 fps = 900 frames. No music: it plays muted on the page.
WHERE:   the tool's hero on a phone, about 300-340 px wide (scale ~0.3).
         Titles 80 px (~24 px there), lines 50 px (~15 px), interface words
         >= 34 px (the bookmark's code line 32 px, secondary).
SOURCE:  the steps are the panel's own phone hint and FAQ: "copia el código,
         guarda cualquier página en marcadores y cambia la dirección del
         marcador por el código. Abre la historia en el navegador, no en la
         app, y toca el marcador. En Chrome, escribe MostSaver en la barra de
         direcciones para encontrarlo." Facebook adds "Activa el sitio de
         escritorio en el menú del navegador".
LOOK:    as the desktop version (site ground and glows, ink, the network's
         accent only on badges, the MostSaver button, Descargar, the selected
         checkbox and the keyboard's Ir key; Plus Jakarta Sans 80/50 px;
         Japanese in Noto Sans JP at 72/46 px, broken between phrases). The
         phone: body #121019, radius 120, 16 px bezel, screen radius 104,
         status bar 9:41 with a pill camera; a generic mobile browser: address
         field #f1eff6 radius 48 with ⋮ beside it, white menu radius 28, dark
         snackbars #302d47 radius 24, keyboard #e8e5f0 with white keys.
LAYOUT:  title band y 130-470 (badge column 96 px); phone x 110-970 from
         y 540, its foot running off the frame; screen x 126-954.
OBJECTS: the phone; the browser bar, its menu (→ ☆ ⤓ ⓘ ↻, Nueva pestaña,
         Marcadores, Historial, Sitio de escritorio with a checkbox); the
         "Marcador añadido · Editar" snackbar; the bookmark editor (Nombre,
         URL, a "Pegar" bubble, a save check); the keyboard; the address
         suggestions (★ MostSaver with its code, then a search); MostSaver's
         panel and result as a phone shows them; the story (full screen,
         progress bars, avatar, "cuenta.publica", "2 h", a drawn sunset); a
         touch mark (116 px, white 50 % with a dark rim) where the finger
         taps, held longer for a long press.
MOTION:  as the desktop version; taps: the mark in 0.1 s, held 0.12 s (0.45 s
         for a long press), out in 0.18 s, the pressed thing 1 -> 0.96. The
         menu opens after the finger lifts (0.3 s expo.out from 0.92); the
         editor slides in from the right (0.42 s) and out (0.35 s); the
         keyboard rises 0.3 s and drops 0.24 s; typing is a steps() reveal.
SHOTS:
  0.0-2.4   Hook. Story full screen at instagram.com; "¿Quieres guardar esta
            historia?" / "Así se hace desde el teléfono" at frame 0 (poster).
  2.4-5.2   1 · Copia el código del botón. MostSaver's panel loads; tap
            "Copiar código" (3.55) → "Código copiado".
  5.2-8.4   1 · Guarda la página en marcadores. Tap ⋮ (5.7), menu, tap ☆
            (6.55, it fills), "Marcador añadido · Editar" (7.15), tap Editar.
  8.4-13.4  1 · Cambia su dirección por el código. Editor: tap Nombre, typed
            MostSaver; long-press URL (10.1), "Pegar" (10.95), the code
            replaces the address; save (12.0), back to the panel.
  13.4-18.0 2 · Abre la historia en instagram.com. (Facebook: ⋮ → Sitio de
            escritorio ✓ first, 13.8-14.7.) Tap the address, keyboard, the
            address typed, Ir; the story opens and plays.
  18.0-23.0 3 · Escribe MostSaver y toca el marcador. Tap the address, type
            MostSaver; the suggestions show ★ MostSaver (19.05); tap it (20.2);
            the page loads (20.55-21.4) and comes back as MostSaver's result,
            the story carried into its picture frame (21.44-22.4).
  23.0-27.0 Descárgala (check badge). Tap Descargar (24.5); "video.mp4 ·
            Abrir" (24.75).
  27.0-30.0 "Públicas o privadas, si puedes verlas" (until 2026-12-01
            "Solo historias públicas") / "Tu contraseña nunca llega a
            MostSaver". Held (data-hold).
PROFILE: the Instagram profile pictures' video (`kind: profile`, 2026-12-03):
         the same shots and timings on a profile, not a story. The account is
         made up: "Luna", a cat drawn on a moon (assets/profile/luna.svg), with
         its name, two grey lines and two rows of pastel posts (posts.svg) on a
         white page at instagram.com/…. The picture is a 280 px circle in the
         accent's ring; the stars in its corners show only once it opens.
  0.0-2.4   "¿Quieres guardar esta foto de perfil?"
  13.4-18.0 2 · Abre el perfil en instagram.com.
  21.4-22.4 the profile fades (0.3 s); the circle grows into the result's
            532 px frame (0.95 s power3.inOut) and, from 21.9, opens whole and
            square (0.55 s). Nothing else moves differently.
  27.0-30.0 "Al mayor tamaño que guarda Instagram", the tool's own claim.
BANNED:  as the desktop version, plus: a browser's or a network's own logo in
         the browser chrome; a real person's account; expanding tap rings.
QA:      0, 3.6, 5.95, 6.7, 7.6, 8.3, 9.7, 10.7, 11.5, 12.8, 14.6, 15.9,
         19.2, 19.9, 21.0, 21.9, 22.6, 24.6, 25.6, 28.5; Facebook: 14.2-14.7;
         profile: 21.6, 21.95, 22.1.
