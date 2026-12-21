# Videos del botón MostSaver

Videos de 30 s, sin sonido, que explican paso a paso el botón MostSaver. En las
herramientas que lee el botón (historias de Instagram y Facebook, y fotos de
perfil de Instagram) ocupan el lugar del campo para pegar enlaces, que allí no
sirve. Cada herramienta tiene cuatro versiones (dos navegadores × dos formatos):

| Versión           | Formato                     | Flujo que enseña                                                                                                                      | Se ve en                                           |
| ----------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `phone/`          | vertical 9:16, 1080 × 1920  | Chrome por defecto: copiar el código, guardarlo como marcador, abrir la historia o el perfil en el navegador, escribir MostSaver en la barra y tocar el marcador | pantallas táctiles (`pointer: coarse`), por defecto |
| `desktop/`        | horizontal 16:9, 1920 × 1080 | Chrome por defecto: arrastrar el botón a la barra de marcadores y pulsarlo en la historia o el perfil                                 | resto (ratón o panel táctil), por defecto           |
| `phone-safari/`   | vertical 9:16, 1080 × 1920  | Safari en iPhone: copiar el código, Compartir → Añadir marcador, editarlo en Marcadores, abrir la historia y tocar MostSaver en Marcadores | pantallas táctiles (`pointer: coarse`) en Safari   |
| `desktop-safari/` | horizontal 16:9, 1920 × 1080 | Safari en Mac: arrastrar el botón a la barra de Favoritos y pulsarlo en la historia o el perfil                                      | resto (ratón o panel táctil) en Safari              |

Es el mismo criterio con el que el panel del botón elige su pista (arrastrar o
copiar el código), más la detección automática de Safari en el cliente
(`detectStoryVideoBrowser` en `src/lib/story-button/video.ts`). La versión de
Facebook del teléfono activa el sitio de escritorio (`desktopSite`), porque el
sitio para teléfonos no trae la historia.

Cada versión es un proyecto de [HyperFrames](https://hyperframes.heygen.com):
una sola composición (`index.html`) cuyos textos, colores e icono salen de
un archivo de `variants/` por video e idioma. `kind` dice qué lee el botón: una
historia (`story`, por defecto) o una foto de perfil (`profile`). La cuenta de
esta última, Luna, es inventada y su foto es un gato dibujado
(`assets/profile/`): los videos nunca muestran una cuenta ni una persona reales.
Cada carpeta tiene su `SPEC.md` (planos y tiempos), `STORYLINES.md` (ideas de
guion) y `REVIEW.md` (última revisión).

## Versiones publicadas

`public/videos/story-button/<video>-<idioma>-<phone|desktop>[-safari].mp4`, con
su póster `.webp` (primer fotograma). `<video>` es `instagram` o `facebook`
para las historias de cada red, e `instagram-profile` para las fotos de perfil.
Hoy: los tres en español, inglés y japonés, tanto en Chrome (sin sufijo, por
defecto) como en Safari (`-safari`, detectado automáticamente). Una página
muestra los videos de su idioma si están en `STORY_VIDEO_LOCALES`
(`src/lib/story-button/video.ts`); los otros 27 idiomas muestran los ingleses
(`STORY_VIDEO_FALLBACK`), el idioma por defecto del sitio.

## Renderizar una versión

El CLI se usa con el lanzador de la skill instalada, desde la raíz del repo
(no con `npm run` de estas carpetas):

```bash
node .claude/skills/hyperframes/scripts/plugin-cli.mjs --cli-version 0.10.4 check video/story-button/phone
```

`check` y `snapshot` solo leen los valores por defecto de la composición, que son
los de las historias de Instagram en español. Para revisar otra variante, hay que
ejecutarlos en una copia del proyecto con sus valores por defecto cambiados por
los de la variante.

```bash
node .claude/skills/hyperframes/scripts/plugin-cli.mjs --cli-version 0.10.4 render video/story-button/phone --quality delivery --variables-file video/story-button/phone/variants/instagram-es.json --strict-variables -o video/story-button/phone/renders/instagram-es.mp4
```

Luego la copia web (H.264 sin audio, índice al principio) y su póster: la del
teléfono a 900 × 1600 y póster de 720 de ancho; la de escritorio a 1280 × 720 y
póster de 960 de ancho.

```bash
ffmpeg -i video/story-button/phone/renders/instagram-es.mp4 -vf "scale=900:-2:flags=lanczos" -c:v libx264 -preset slow -tune animation -crf 27 -profile:v high -pix_fmt yuv420p -movflags +faststart -an public/videos/story-button/instagram-es-phone.mp4
```

```bash
ffmpeg -i video/story-button/phone/renders/instagram-es.mp4 -frames:v 1 -vf "scale=720:-2:flags=lanczos" -c:v libwebp -quality 78 -compression_level 6 public/videos/story-button/instagram-es-phone.webp
```

```bash
ffmpeg -i video/story-button/desktop/renders/instagram-es.mp4 -vf "scale=1280:-2:flags=lanczos" -c:v libx264 -preset slow -tune animation -crf 27 -profile:v high -pix_fmt yuv420p -movflags +faststart -an public/videos/story-button/instagram-es-desktop.mp4
```

```bash
ffmpeg -i video/story-button/desktop/renders/instagram-es.mp4 -frames:v 1 -vf "scale=960:-2:flags=lanczos" -c:v libwebp -quality 78 -compression_level 6 public/videos/story-button/instagram-es-desktop.webp
```

`renders/`, `.hyperframes/` y `.thumbnails/` no se versionan.

## Dar a un idioma sus propios videos

Hasta entonces ve los ingleses.

1. En `phone/variants/` y `desktop/variants/`, copiar los archivos `-en.json`
   de cada video como `<video>-<idioma>.json`, cambiar su `lang` por el del
   idioma y traducir los textos. Los de la
   interfaz de MostSaver (panel, "Copiar código", "Listo para descargar",
   "Descargar", "Marcadores") deben ser los del diccionario del sitio
   (`storyButton`, `downloader`); los del navegador, los que use ese idioma.
   Los títulos van cortos: los videos se ven a unos 300 px (teléfono) y
   450 px (escritorio) de ancho. En el teléfono, `keyExtra` es la tecla que
   el teclado de ese idioma añade al final de la fila del medio (la ñ en
   español, la ー en japonés; vacía la quita).
2. Renderizar, codificar y crear el póster de los seis, como arriba, y mirar
   sus fotogramas.
3. Añadir el idioma a `STORY_VIDEO_LOCALES`; `bun test src/lib` comprueba que
   los archivos existen.

Antes de escrituras que no son latinas: la fuente de los videos (Plus Jakarta
Sans, en `assets/fonts/`) solo trae latín. Para árabe, hebreo, persa, hindi,
tailandés, cirílico, griego, chino o coreano hay que añadir una `@font-face`
con una fuente de esa escritura, y en árabe, hebreo y persa reflejar la
composición (barra, menú, cursor y textos van al otro lado).

## Japonés

Las letras japonesas salen de Noto Sans JP (licencia OFL,
`assets/fonts/OFL-noto-sans-jp.txt`), no entera sino un subconjunto con todos los
kana y los demás caracteres japoneses de los `*-ja.json`
(`assets/fonts/noto-sans-jp.woff2`, unos 110 KB). Su `@font-face` solo cubre
escritura japonesa, así que las palabras latinas de cualquier idioma siguen en
Plus Jakarta Sans y los videos de los demás idiomas no cambian. Con `lang: ja`,
las reglas `:lang(ja)` de cada composición cortan las líneas entre frases
(`word-break: auto-phrase`), bajan los títulos a 72 px y las líneas a 46 px, y
ensanchan el botón para que quepa "コードをコピーしました".

Después de cambiar los textos japoneses, rehacer la fuente (Google Fonts corta el
subconjunto; el script falla si falta un carácter) y volver a renderizar:

```bash
bun video/story-button/japanese-font.ts
```
