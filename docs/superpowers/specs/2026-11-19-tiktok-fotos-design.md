# Fotos de TikTok con su audio completo — diseño corto

Fecha: 2026-11-19 · Estado: implementado, pendiente de revisión del dueño

> Actualización del 2026-11-20: a petición del dueño, el lector propio de este
> diseño se sustituyó por un plugin de yt-dlp, que atiende la página de espera
> de TikTok igual que con los videos. Ver
> `2026-11-20-tiktok-video-de-fotos-design.md`. Lo demás (túneles, MP3, CDN)
> sigue igual.

Las líneas marcadas **(mi decisión)** son elecciones mías; el dueño puede
cambiarlas al revisar.

## Por qué

"Descargar fotos de TikTok" estaba oculta desde el 13 de noviembre: Cobalt
11.7.1 falla con todos los enlaces de TikTok y yt-dlp no admite las
publicaciones de fotos. El diseño general (§3) pide mostrar las fotos para
elegir y, aparte, un botón "Descargar audio (MP3)" con el sonido completo.

## Lo que se comprobó antes de construir (19 de noviembre)

- La página `/@usuario/photo/ID` no trae los datos de la publicación; la
  misma publicación pedida en `/@usuario/video/ID` sí: `imagePost.images` (cada
  foto en JPEG, la misma en dos servidores de `tiktokcdn.com`) y
  `music.playUrl`, el sonido entero de la publicación (28 s y 48 s en las
  pruebas, igual que `music.duration`).
- TikTok sirve esa página completa al user agent propio de Bun, sin cookies.
- Las fotos y el sonido se descargan de la CDN sin cookies ni cabeceras.
- El sonido llega en MP3 (`mime_type=audio_mpeg`) o en M4A/AAC
  (`audio_mp4`), según la publicación.
- Tras varias peticiones seguidas desde la misma IP, TikTok responde con una
  página de espera ("Please wait…", `_wafchallengeid`) durante unos minutos.
  yt-dlp la resuelve por su cuenta; el lector propio, no (ver anti-objetivos).
- Cobalt pide la página con el usuario comodín `@i`; esa petición recibió la
  página de espera en las pruebas.

## Objetivo, no-objetivos y anti-objetivos

- **Objetivo:** publicar "Descargar fotos de TikTok": cada foto por separado o
  todas, y el sonido completo en MP3.
- **No-objetivos:** unir fotos y sonido en un video (sigue fuera, §2 del
  diseño general; el dueño lo pidió el 2026-11-20, ver
  `2026-11-20-tiktok-video-de-fotos-design.md`); historias de TikTok (fase 3).
- **Anti-objetivos:** resolver o esquivar la página de espera de TikTok,
  falsear el user agent, rotar IP o usar cookies de una cuenta. Si TikTok deja
  de servir la página sin eso, la herramienta se apaga con `DISABLED_TOOLS`.

## Diseño

- **Dónde:** en el servicio `ytdlp`, que ya habla con TikTok con la API de
  Cobalt. La web no cambia salvo el registro: `tiktok-photo` pasa al motor
  `ytdlp` y a `live`. **(mi decisión)**
- **Lector propio** (`services/ytdlp/src/posts.ts`): una petición a la página
  `/video/` de la publicación, sin seguir redirecciones fuera de TikTok;
  extrae las fotos (la copia JPEG, solo de la CDN de TikTok) y el sonido. Si
  una foto no tiene copia válida, falla la publicación entera: un carrusel
  incompleto parecería completo. **(mi decisión)**
- **Enlaces cortos:** `vm.`/`vt.tiktok.com` y `/t/` se siguen con un `HEAD`
  sin seguir la redirección (como mucho 5 s). Si llevan a fotos, se leen; si
  llevan a un video, yt-dlp recibe el enlace pegado, como antes.
- **Respuesta:** `picker` de Cobalt, con un túnel por foto y `audio` +
  `audioFilename` cuando hay sonido. Nombres `tiktok-ID-N.jpg` y
  `tiktok-ID-audio.mp3`.
- **Túneles** (`services/ytdlp/src/relay.ts`): retransmiten el archivo de la
  CDN tal como llega, con tope de tamaño (32 MB por foto, 64 MB por sonido) y de
  tiempo, y nunca aceptan URLs fuera de `tiktokcdn.com`, `tiktokcdn-us.com` o
  `tiktokcdn-eu.com`. Un archivo cortado a medias rompe la descarga en vez de
  darla por completa, igual que con los videos.
- **MP3 siempre:** un MP3 pasa tal cual; cualquier otro formato pasa por ffmpeg
  (MP3 a 192 kb/s, solo desde la entrada estándar, sin protocolos de red), como
  hacía Cobalt. ffmpeg entra en la imagen del servicio. **(mi decisión: 192 kb/s
  para no perder calidad al pasar de AAC a 128 kb/s)**
- **Límites:** leer una publicación ocupa un hueco de resolución (4 a la vez).
  Las fotos tienen su propio grupo de 32 relevos; el sonido usa el de las
  descargas, porque puede lanzar ffmpeg.
- **Errores:** página de espera o HTTP 429 → `error.api.fetch.rate` (la web
  dice "espera un minuto"); publicación borrada, privada o solo con sesión →
  `error.api.content.post.*`; lo demás → `error.api.fetch.fail`. Los registros
  dicen el motivo con un vocabulario fijo, nunca el enlace ni la URL del
  archivo.

## Riesgo principal

La página de espera de TikTok. Con varias resoluciones seguidas desde la misma
IP, las fotos fallan con "espera un minuto" mientras los videos (yt-dlp) siguen
funcionando. Si con tráfico real ocurre a menudo, las opciones son apagar la
herramienta, o decidir si se acepta delegar también la lectura de fotos en
yt-dlp (un plugin de extractor en Python que hereda su forma de pasar la página
de espera). Esa decisión es del dueño.

## Pruebas

- Unitarias (`bun test services`): lectura de la página (fotos, sonido, página
  de espera, estados de TikTok, restricción de edad, redirecciones), enlaces
  cortos, túneles de foto y de sonido (tope, tiempo, cortes, CDN), conversión
  con un ffmpeg falso y, si está instalado, con el real.
- Real: tres publicaciones públicas (2 fotos + M4A, 5 fotos + MP3, 7 fotos sin
  sonido) resueltas y descargadas con el código del servicio, y
  `check:tools`, que ahora también descarga el principio del audio.
