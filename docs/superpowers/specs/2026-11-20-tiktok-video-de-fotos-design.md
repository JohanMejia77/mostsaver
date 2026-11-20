# Fotos de TikTok en video, con su audio completo — diseño corto

Fecha: 2026-11-20 · Estado: implementado a petición del dueño, pendiente de su
revisión

Las líneas marcadas **(mi decisión)** son elecciones mías; el dueño puede
cambiarlas al revisar.

## Qué pidió el dueño

1. Que la descarga completa y por defecto de una publicación de fotos sea un
   video con la imagen y el audio completo de fondo; que con varias imágenes el
   tiempo de cada una sea una parte igual de la duración del audio, y que cada
   imagen pase a la siguiente con una transición de desplazamiento horizontal.
2. Después: 24 fps en vez de 60, y como mucho 1080p con la relación de aspecto
   de las imágenes, para que no queden franjas negras.
3. Resolver de otra forma el riesgo de la página "Please wait…" de TikTok, que
   el lector propio de fotos (diseño del 2026-11-19) no atendía.

El punto 1 cambia un no-objetivo del diseño general (§2: "Unir fotos y audio
de TikTok en un MP4. Se entregan por separado"). Las fotos sueltas y el MP3 se
mantienen como opciones secundarias.

## Diseño

### El video

- **Por defecto:** la respuesta `picker` del servicio trae además `slideshow`
  y `slideshowFilename` (`tiktok-ID.mp4`). En la página, "Descargar video
  (MP4)" es el botón principal, encima de las fotos; "Descargar seleccionados"
  pasa a secundario. No se ofrece video para una sola foto sin sonido, ni para
  un sonido de más de 10 minutos (el máximo de TikTok). **(mi decisión)**
- **Formato:** H.264 y AAC a 24 fps constantes, con `+faststart` para que lo
  abra cualquier móvil. Sin sonido, 3 s por foto y sin pista de audio. **(mi
  decisión: los 3 s)**
- **Tamaño, sin franjas:** el video toma la forma de las fotos y el tamaño de la
  mayor de ellas, rebajado a 1080p (lado corto ≤ 1080 px, lado largo ≤ 1920) y
  nunca agrandado. Si la publicación mezcla formas, manda la de la mayoría (la
  de la primera foto si empatan). Las fotos de esa forma (±3 %) llenan el
  cuadro; las de otra forma se ven enteras sobre una copia desenfocada y algo
  oscurecida de sí mismas, nunca sobre negro. Los tamaños se leen de los
  archivos con ffprobe. **(mi decisión: mayoría, ±3 % y fondo desenfocado)**
- **Reparto del tiempo:** cada foto recibe duración del audio ÷ número de
  fotos. El deslizamiento entre dos fotos queda centrado en la frontera entre
  sus partes, así cada foto está en pantalla el mismo tiempo. Los fotogramas se
  cuentan desde los tiempos acumulados redondeados: suman exactamente la
  duración del audio.
- **Transición:** desplazamiento horizontal con curva suave (smoothstep:
  arranca y frena despacio) de 0,5 s (12 fotogramas), o el 30 % de la parte de
  cada foto si es más corta; con menos de 3 fotogramas por foto, las fotos
  cortan. **(mi decisión: 0,5 s y suavizado)**
- **Cómo se hace** (`services/ytdlp/src/slideshow.ts`): cada foto se compone una
  vez; los tramos quietos repiten ese fotograma sin redibujarlo, y cada
  deslizamiento mueve una ventana del ancho del cuadro sobre las dos fotos
  puestas lado a lado. x264 `ultrafast` con CRF 20: las fotos quietas piden
  pocos bits y el perfil resultante (Constrained Baseline) se reproduce en
  cualquier aparato. **(mi decisión)**
- **Cuándo se hace** (`services/ytdlp/src/render.ts`): al pulsar el botón, no
  al resolver, para no gastar CPU en quien solo quiere fotos. Un único render
  por túnel, compartido por todas sus peticiones; como mucho
  `SLIDESHOW_RENDERS` a la vez (2), ffmpeg con `nice`, 10 minutos como máximo.
- **Progreso:** la página pide el túnel con `?prepare=1` y recibe una línea
  JSON cada medio segundo (`{"progress":0.42}`) hasta `{"ready":true}` o
  `{"error":"busy"|"failed"}`; el botón muestra el porcentaje y, al terminar, la
  descarga empieza sola. Sin la página, pedir el túnel a secas espera al render
  y entrega el MP4. Va en chunked, como el resto de túneles: es la forma de
  saber cuándo terminó la entrega para borrar el video (Bun descarta el
  `Content-Length` en un flujo propio).
- **Privacidad:** fotos, sonido y video viven en un tmpfs (memoria). Las
  entradas se borran al terminar el video y el video al descargarse entero, o a
  los 10 minutos. La política de privacidad lo dice.

### Leer las publicaciones de fotos con yt-dlp

- yt-dlp ya lee una publicación de fotos si se le da su dirección `/video/`
  (devuelve el sonido como formato de solo audio), pero no tiene extractor para
  los enlaces `/photo/` y deja fuera las fotos.
- **Plugin** (`services/ytdlp/plugins/todosaver/yt_dlp_plugins/extractor/todosaver_tiktok.py`):
  un extractor que hereda de `TikTokIE`, toma solo enlaces `/@usuario/photo/ID`
  (también de `m.tiktok.com`), pide la publicación con la misma extracción web
  que yt-dlp usa para un video (`_create_url`, `_extract_web_data_and_status`,
  `_parse_aweme_video_web`) y añade `todosaver_photos`: las URLs y el tamaño de
  cada foto. Errores de privacidad y de publicación borrada con los mensajes
  que el servicio ya entiende.
- **Un solo camino:** el servicio pasa todo enlace de TikTok a yt-dlp con
  `--no-plugin-dirs --plugin-dirs <plugins>`, `--use-extractors
  TikTok,vm.tiktok,TodoSaverTikTokPhoto` y `--ignore-no-formats-error` (una
  publicación sin sonido no tiene formatos). Si la respuesta trae fotos, es una
  publicación de fotos; si no, un video. Los enlaces cortos los sigue yt-dlp.
  El servicio ya no pide páginas de TikTok por su cuenta.
- **La página de espera:** la atiende yt-dlp, igual que para los videos. El
  servicio no añade `--impersonate`, user agents propios ni proxies, ni código
  propio para resolverla. **(decisión del dueño, 2026-11-20)**
- **Rechazos pasajeros:** en las pruebas, TikTok rechazó una vez con un 403 una
  petición tras otras seguidas y la aceptó segundos después. Cuando yt-dlp
  falla así (403, 429, 5xx o una página de espera que no pudo pasar), el
  servicio repite la petición una sola vez, tras 1,5 s, si quedan al menos 8 s
  del presupuesto de 18 s. Vale para videos y fotos. **(mi decisión)**
- **Mantenimiento:** el plugin depende de métodos internos de yt-dlp. Al subir
  de versión, `check:tools` con publicaciones de fotos lo comprueba, y su
  prueba sin red (`src/plugin.test.ts`) corre dentro de la imagen.

## Pruebas

- `bun test services`: reparto de fotogramas, tamaño del cuadro según las
  fotos, argumentos de ffmpeg; con ffmpeg real, un video de dos fotos de
  distinta forma donde se mide el borde fotograma a fotograma (curva suave, 24
  fps exactos) y se comprueba que no hay ni un píxel negro; el render completo
  con progreso, trabajo compartido, borrado, sin sonido, MP3 a AAC y fallos; el
  túnel con `prepare`, la espera, el borrado tras la entrega y los límites; la
  lectura de la respuesta de yt-dlp con fotos.
- Dentro de la imagen: el plugin con el yt-dlp real y la página sustituida por
  datos de prueba.
- `bun test src/lib` y e2e: el botón principal, la preparación y la descarga, y
  el aviso cuando hay demasiados videos preparándose.
- Real: `check:tools` resuelve, descarga y convierte en video las publicaciones
  de fotos de `scripts/check-links.json` a través de la pila Docker.
