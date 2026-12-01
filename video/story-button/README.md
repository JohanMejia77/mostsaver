# Video del botón MostSaver

Video vertical (9:16, 30 s, sin sonido) que explica paso a paso el botón
MostSaver. Ocupa, en las herramientas de historias de Instagram y Facebook, el
lugar del campo para pegar enlaces, que allí no sirve: esas historias solo se
leen con el botón.

Es un proyecto de [HyperFrames](https://hyperframes.heygen.com): una sola
composición (`index.html`) cuyos textos, colores e icono salen de un archivo
de `variants/` por red e idioma. `SPEC.md` tiene los planos y tiempos;
`STORYLINES.md`, las tres ideas de guion; `REVIEW.md`, la última revisión.

## Versiones publicadas

| Red       | Idioma  | Variante                    | Archivo web                                   |
| --------- | ------- | --------------------------- | --------------------------------------------- |
| Instagram | español | `variants/instagram-es.json` | `public/videos/story-button/instagram-es.mp4` |
| Facebook  | español | `variants/facebook-es.json`  | `public/videos/story-button/facebook-es.mp4`  |

La página solo muestra un video si su idioma está en `STORY_VIDEO_LOCALES`
(`src/lib/story-button/video.ts`); en los demás idiomas no hay campo ni video.

## Renderizar una versión

El CLI se usa con el lanzador de la skill instalada, desde la raíz del repo
(no con `npm run` de esta carpeta):

```bash
node .claude/skills/hyperframes/scripts/plugin-cli.mjs --cli-version 0.10.4 check video/story-button
```

```bash
node .claude/skills/hyperframes/scripts/plugin-cli.mjs --cli-version 0.10.4 render video/story-button --quality delivery --variables-file video/story-button/variants/instagram-es.json --strict-variables -o video/story-button/renders/instagram-es.mp4
```

Luego la copia web (900 × 1600, H.264 sin audio, índice al principio) y su
póster (primer fotograma, WebP):

```bash
ffmpeg -i video/story-button/renders/instagram-es.mp4 -vf "scale=900:-2:flags=lanczos" -c:v libx264 -preset slow -tune animation -crf 27 -profile:v high -pix_fmt yuv420p -movflags +faststart -an public/videos/story-button/instagram-es.mp4
```

```bash
ffmpeg -i video/story-button/renders/instagram-es.mp4 -frames:v 1 -vf "scale=720:-2:flags=lanczos" -c:v libwebp -quality 78 -compression_level 6 public/videos/story-button/instagram-es.webp
```

`renders/` y `.hyperframes/` no se versionan.

## Añadir un idioma

1. Copiar `variants/instagram-es.json` y `variants/facebook-es.json` como
   `<red>-<idioma>.json` y traducir los textos. Los de la interfaz (panel,
   "Copiar código", "Listo para descargar", "Descargar", "Marcadores") deben
   ser los mismos del diccionario del sitio (`storyButton`, `downloader`).
   Los títulos van cortos: el video se ve a unos 300 px de ancho.
2. Renderizar, codificar y crear el póster de cada uno, como arriba, y mirar
   sus fotogramas.
3. Añadir el idioma a `STORY_VIDEO_LOCALES`; `bun test src/lib` comprueba que
   los archivos existen.

Antes de escrituras que no son latinas: la fuente del video (Plus Jakarta
Sans, en `assets/fonts/`) solo trae latín. Para árabe, hebreo, persa, hindi,
tailandés, cirílico, griego, chino, japonés o coreano hay que añadir una
`@font-face` con una fuente de esa escritura, y en árabe, hebreo y persa
reflejar la composición (barra, cursor y textos van a la derecha).
