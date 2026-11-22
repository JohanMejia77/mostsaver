# Historias de TikTok — diseño corto

Fecha: 2026-11-22 · Estado: implementado a petición del dueño, pendiente de su
revisión

Las líneas marcadas **(mi decisión)** son elecciones mías; el dueño puede
cambiarlas al revisar.

## Qué pidió el dueño

Implementar la descarga de historias de TikTok, con dos enlaces reales del
botón Compartir (`vt.tiktok.com`): una historia de video y una de foto.

## Lo que se comprobó antes de construir (22 de noviembre)

- El enlace corto de una historia lleva a `/@usuario/video/ID`, con
  `aweme_type=40` y `story_type=1` en la consulta. También el de la historia de
  foto: nunca a `/photo/`.
- Esa página, pedida sin sesión, trae la historia como cualquier publicación
  (`itemInfo.itemStruct`) y además un objeto `story` con `ExpiredAt` (en
  milisegundos, 24 h después de publicarse). Un video normal no trae `story`.
- yt-dlp 2026.10.26 ya descargaba la historia de video tal cual: sus formatos
  son los de cualquier video (H.264 576×1024 sin marca de agua; H.265 hasta
  1080p).
- La historia de foto salía vacía: yt-dlp no lee `imagePost`, y el plugin de
  fotos solo tomaba enlaces `/photo/`. Esa historia tiene una foto JPEG de
  1440×2560 en `tiktokcdn.com` y ningún sonido (`music.playUrl` vacío).
- Para una publicación que no existe, TikTok responde con el estado 10204, que
  yt-dlp redacta como "Your IP address is blocked from accessing this post". El
  servicio lo traducía como "el servicio no responde", igual que una
  publicación privada ("You do not have permission to view this post").

## Objetivo, no-objetivos y anti-objetivos

- **Objetivo:** publicar "Descargar historias de TikTok": las historias de video
  en MP4 y las de foto en JPEG (con su sonido en MP3 y el video de la
  publicación cuando tienen sonido o varias fotos), sin cuenta.
- **No-objetivos:** bajar todas las historias de un perfil desde `/@usuario`;
  historias de cuentas privadas o solo para amigos; historias de Instagram y
  Facebook, que siguen ocultas.
- **Anti-objetivos:** los de videos y fotos: ni `--impersonate`, ni user agents
  propios, ni proxies, ni cuentas o cookies. Si TikTok deja de servir las
  historias sin sesión, la herramienta se apaga con `DISABLED_TOOLS`.

## Diseño

### El plugin, para cualquier publicación

- **`TodoSaverTikTokIE`** hereda del extractor de TikTok de yt-dlp y toma sus
  mismos enlaces (`/video/`, `/embed/`…). Extrae exactamente igual (mismas
  peticiones, misma página de espera) y solo añade a la respuesta
  `todosaver_photos`, cuando la publicación tiene fotos, y `todosaver_story`
  (`true` si trae `story.ExpiredAt`). Así una publicación de fotos llega con sus
  fotos por cualquier enlace, también una historia de foto.
- **`TodoSaverTikTokPhotoIE`** (enlaces `/photo/`) hereda ahora de él.
- **En lugar del extractor de yt-dlp:** el servicio resuelve con
  `--use-extractors TodoSaverTikTok,vm.tiktok,TodoSaverTikTokPhoto`. Las
  descargas de video siguen con `TikTok,vm.tiktok`, que da los mismos formatos.
  **(mi decisión: un extractor propio en la lista en vez de sustituir el de
  yt-dlp con su mecanismo de plugins que reemplazan extractores, más difícil de
  seguir y de probar)**
- **Prueba en la imagen** (`src/plugin.test.ts`): con los argumentos reales del
  servicio y sin red, yt-dlp da `/video/` al plugin, `/photo/` al de fotos y los
  enlaces cortos a `vm.tiktok`.

### El servicio

- **`story`** (`true` o `false`) en las respuestas `tunnel` y `picker`, otro
  añadido a la API de Cobalt, como `slideshow`.
- **Una sola foto sin sonido** (casi todas las historias de foto) se entrega
  como un solo archivo (`tunnel`, `tiktok-ID.jpg`), como Cobalt entrega una foto
  suelta: la página la muestra grande y con su resolución, en vez de un selector
  de un elemento. Vale también para una publicación de fotos normal de una sola
  foto sin sonido. **(mi decisión)**
- **Errores:** el estado 10204 y la publicación privada pasan a
  `error.api.content.video.unavailable`, y la página dice "puede ser privado,
  haberse borrado o haber caducado". El servicio ya quería tratar 10204 así (lo
  buscaba con la redacción antigua de yt-dlp). Vale también para videos.

### La web

- `tiktok-story` pasa a `live`, con el motor `ytdlp`.
- **Sugerencias:** solo el motor sabe si un enlace corto es una historia. Con
  `story` en la respuesta:
  - una historia pegada en Videos o Fotos se entrega y sugiere Historias;
  - un video o unas fotos que no son historia, pegados en Historias, se
    entregan y sugieren su herramienta;
  - si el motor no lo dice (Cobalt), la herramienta de historias no sugiere
    nada, como hasta ahora.
- **Historias apagadas:** si la herramienta de historias está oculta o apagada
  (`DISABLED_TOOLS=tiktok-story`), una historia responde `unsupported` también
  desde Videos o Fotos, la regla que ya seguían los enlaces de historias de
  Instagram y Facebook (§3 del diseño general).
- **Textos:** la página ya tenía los suyos. El hub de TikTok nombra ahora las
  historias.

## Verificación

- **Real** (22 de noviembre, pila Docker local, pantalla de 375×667): las dos
  historias del dueño, resueltas por `/api/resolve` con `tiktok-story` y
  descargadas enteras: un MP4 H.264 576×1024 con AAC de 10,9 s y un JPEG de
  1440×2560. La historia de video pegada en Videos se descarga y sugiere
  Historias.
- **Listón de §3:** pide tres enlaces reales; se probaron los dos que dio el
  dueño, uno de cada tipo. La lectura es la de videos y fotos, que pasan
  `check:tools` con seis enlaces fijos. **(mi decisión: publicarla con esos dos;
  se oculta de nuevo con `status: "hidden"`)**
- **`check:tools`:** las historias caducan a las 24 horas y no caben en
  `scripts/check-links.json`, así que el script acepta enlaces en la línea de
  órdenes: `bun run check:tools tiktok-story <enlace> [<enlace>…]`. Dice además
  si la respuesta es una historia y qué herramienta sugiere.
- **Pruebas:** `bun test services` (bandera `story`, foto suelta, errores),
  `bun test src/lib` (sugerencias en los dos sentidos, historias apagadas,
  adaptador), el plugin dentro de la imagen y dos e2e con el motor simulado.

## Riesgos

- **Caducan:** el fallo más común será una historia ya caducada. Sin comprobar
  con una historia caducada de verdad: se espera el 10204 de una publicación
  que no existe, que ahora da el mensaje correcto.
- **Piezas internas de yt-dlp:** el plugin ya dependía de ellas para las
  fotos; ahora toda publicación de TikTok pasa por él. Tras subir yt-dlp,
  `check:tools` (videos y fotos) y la prueba del plugin lo comprueban.
- **Sin rastro de cuenta:** a diferencia de las historias de Instagram y
  Facebook (§11 del diseño general), no hay cuenta dedicada: la historia se lee
  sin sesión.
