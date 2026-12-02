# Videos del botón MostSaver

Dos videos de 30 s, sin sonido, que explican paso a paso el botón MostSaver.
Ocupan, en las herramientas de historias de Instagram y Facebook, el lugar del
campo para pegar enlaces, que allí no sirve: esas historias solo se leen con el
botón.

| Versión   | Formato             | Flujo que enseña                                                                                       | Se ve en                                   |
| --------- | ------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| `phone/`   | vertical 9:16, 1080 × 1920  | copiar el código, guardarlo como marcador, abrir la historia en el navegador, escribir MostSaver en la barra y tocar el marcador | pantallas táctiles (`pointer: coarse`)     |
| `desktop/` | horizontal 16:9, 1920 × 1080 | arrastrar el botón a la barra de marcadores y pulsarlo en la historia                                 | el resto (ratón o panel táctil)            |

Es el mismo criterio con el que el panel del botón elige su pista (arrastrar o
copiar el código). La versión de Facebook del teléfono activa antes el sitio de
escritorio (`desktopSite`), porque el sitio para teléfonos no trae la historia.

Cada versión es un proyecto de [HyperFrames](https://hyperframes.heygen.com):
una sola composición (`index.html`) cuyos textos, colores e icono salen de
un archivo de `variants/` por red e idioma. Cada carpeta tiene su `SPEC.md`
(planos y tiempos), `STORYLINES.md` (ideas de guion) y `REVIEW.md` (última
revisión).

## Versiones publicadas

`public/videos/story-button/<red>-<idioma>-<phone|desktop>.mp4`, con su póster
`.webp` (primer fotograma). Hoy: Instagram y Facebook en español y en inglés.
Una página muestra los videos de su idioma si están en `STORY_VIDEO_LOCALES`
(`src/lib/story-button/video.ts`); los otros 28 idiomas muestran los ingleses
(`STORY_VIDEO_FALLBACK`), el idioma por defecto del sitio.

## Renderizar una versión

El CLI se usa con el lanzador de la skill instalada, desde la raíz del repo
(no con `npm run` de estas carpetas):

```bash
node .claude/skills/hyperframes/scripts/plugin-cli.mjs --cli-version 0.10.4 check video/story-button/phone
```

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
   de cada red como `<red>-<idioma>.json` y traducir los textos. Los de la
   interfaz de MostSaver (panel, "Copiar código", "Listo para descargar",
   "Descargar", "Marcadores") deben ser los del diccionario del sitio
   (`storyButton`, `downloader`); los del navegador, los que use ese idioma.
   Los títulos van cortos: los videos se ven a unos 300 px (teléfono) y
   450 px (escritorio) de ancho. En el teléfono, `keyExtra` es la tecla que
   el teclado de ese idioma añade al final de la fila del medio (la ñ en
   español; vacía la quita).
2. Renderizar, codificar y crear el póster de los cuatro, como arriba, y mirar
   sus fotogramas.
3. Añadir el idioma a `STORY_VIDEO_LOCALES`; `bun test src/lib` comprueba que
   los archivos existen.

Antes de escrituras que no son latinas: la fuente de los videos (Plus Jakarta
Sans, en `assets/fonts/`) solo trae latín. Para árabe, hebreo, persa, hindi,
tailandés, cirílico, griego, chino, japonés o coreano hay que añadir una
`@font-face` con una fuente de esa escritura, y en árabe, hebreo y persa
reflejar la composición (barra, menú, cursor y textos van al otro lado).
