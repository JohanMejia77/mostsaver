# Despliegue de MostSaver

Todo corre en un solo servidor con Docker Compose:

| Servicio | Qué hace | Expuesto |
|---|---|---|
| `proxy` (Caddy) | HTTPS automático, compresión, enruta por dominio | Puertos 80 y 443 |
| `web` (Next.js con Node.js) | Páginas y `POST /api/resolve` | Solo a Caddy |
| `cobalt` | Resuelve enlaces y sirve los archivos (túneles) de Instagram, Facebook y X | Solo `/tunnel` a través de Caddy |
| `ytdlp` | Lo mismo para TikTok, con la misma API que Cobalt: videos, publicaciones de fotos e historias con yt-dlp (más un plugin propio para las fotos y las historias); de las fotos entrega cada foto, el sonido en MP3 y un video con todo | Solo `/ytdlp/tunnel` a través de Caddy |
| `watchtower` | Actualiza Cobalt cuando sale una versión nueva | Nada |

Los puntos que resuelven enlaces (`POST /` de Cobalt y del servicio `ytdlp`)
no son accesibles desde internet: solo la web los llama, por la red interna de
Docker y con su clave. El servicio `ytdlp` corre sin capacidades de Linux ni
forma de ganar privilegios, con un tope de procesos. Cada servicio tiene un
tope de memoria (ver [Memoria](#memoria)).
Los archivos bajan directamente de `media.tu-dominio` y no pasan por la web.

## Requisitos

- Un VPS Linux con Docker 25 o posterior y el plugin de Compose (2 GB de RAM
  como mínimo: en reposo la pila usa unos 130 MB, pero el video de una
  publicación de fotos de TikTok y la unión de audio y video de Cobalt piden
  más).
- Un dominio con dos registros DNS `A` (y `AAAA` si hay IPv6) apuntando al VPS:
  `tu-dominio.com` y `media.tu-dominio.com`.
- Puertos 80 y 443 abiertos.
- Elige la región del VPS cerca de tu público principal: la velocidad de carga
  (y con ella el posicionamiento) depende de esa distancia.

## Primer despliegue

```bash
git clone <repositorio> mostsaver && cd mostsaver/infra
cp .env.example .env
cp keys.example.json keys.json
```

1. Genera la clave con la que la web llama a Cobalt:

   ```bash
   uuidgen | tr 'A-Z' 'a-z'
   ```

2. Pon esa clave en `keys.json` (sustituyendo la de ejemplo) y en `.env` como
   `COBALT_API_KEY`. Genera otra distinta para `YTDLP_API_KEY`, la clave del
   servicio de yt-dlp.
3. Rellena en `.env` los dominios (`SITE_DOMAIN`, `MEDIA_DOMAIN`, `SITE_URL`,
   `MEDIA_URL`) y, si quieres que aparezca en Términos y Privacidad,
   `LEGAL_EMAIL`. **Falta antes de publicar:** sin correo, las páginas legales no
   muestran contacto para solicitudes de retirada.
4. Arranca:

   ```bash
   docker compose up -d --build
   ```

5. Comprueba que todo responde:

   ```bash
   curl -I https://tu-dominio.com/es
   curl -I https://media.tu-dominio.com/          # debe dar 404: solo /tunnel es público
   CHECK_BASE_URL=https://tu-dominio.com bun run check:tools   # desde tu ordenador, con el repositorio
   ```

## Actualizar la web

```bash
git pull
cd infra && docker compose up -d --build web
```

Si cambias el `Caddyfile`, reinicia el proxy (un `reload` no ve el archivo
nuevo si el editor lo reemplaza):

```bash
docker compose restart proxy
```

Cobalt se actualiza solo (Watchtower revisa cada 15 minutos).

## Apagar una herramienta sin redesplegar

Si una red cambia y una herramienta deja de funcionar, apágala mientras se
arregla. Su página sigue publicada (sin 404 que dañe el posicionamiento) y,
cuando alguien intenta descargar, responde "no está disponible temporalmente":

```bash
# en infra/.env
DISABLED_TOOLS=instagram-photo,instagram-reel
docker compose up -d web
```

Identificadores: `tiktok-video`, `tiktok-photo`, `tiktok-story`,
`facebook-video`, `facebook-story`, `instagram-photo`, `instagram-reel`,
`instagram-story` y `x-video`. Para volver a encenderla, quítala de la lista y
repite el comando. Con `tiktok-story` apagada, una historia de TikTok tampoco
se descarga desde Videos o Fotos. Apagar `instagram-story` o `facebook-story`
solo afecta a los enlaces pegados en la web: el botón MostSaver no pasa por el
servidor.

## Herramientas ocultas

Una herramienta solo se publica (`status: "live"` en
`src/lib/tools/registry.ts`) cuando descarga al menos tres enlaces públicos
reales. Al ocultarla desaparece de la portada, los menús y el sitemap, su URL
responde 404 y los textos generales dejan de nombrar su red.

Desde el 29 de noviembre de 2026 no hay ninguna oculta. `facebook-story`
estuvo oculta del 22 al 29 de noviembre: Facebook solo entrega historias con
sesión y el dueño no quería usar una cuenta.

`instagram-story` (desde el 24 de noviembre de 2026) y `facebook-story` (desde
el 29) están publicadas sin pasar por ningún servicio de esta pila: las lee el
navegador del visitante con el botón MostSaver (ver
[Fase 2](#fase-2-historias-de-instagram) y
[Fase 3](#fase-3-historias-de-facebook)).

Las tres herramientas de TikTok (`tiktok-video`, `tiktok-photo` y
`tiktok-story`) usan el servicio `ytdlp`, no Cobalt: Cobalt 11.7.1 falla con
todos los enlaces de TikTok (comprobado el 13 de noviembre de 2026).

## Fotos de TikTok

yt-dlp lee una publicación de fotos como un video y deja fuera las fotos, y no
trae extractor para los enlaces `/photo/`. El servicio le añade un plugin
(`services/ytdlp/plugins/mostsaver/yt_dlp_plugins/extractor/mostsaver_tiktok.py`)
con dos extractores que heredan del de TikTok: uno toma los mismos enlaces que
él (`/video/`) y otro los `/photo/`. Los dos piden la publicación exactamente
como yt-dlp pide un video y solo añaden a su respuesta las fotos y si la
publicación es una historia. El servicio usa el del plugin en lugar del de
yt-dlp y ya no pide páginas de TikTok por su cuenta: todo enlace de TikTok
(videos, enlaces cortos de `vm.tiktok.com` y `vt.tiktok.com`, fotos e
historias) pasa por yt-dlp, una sola vez. Del resultado, el servicio toma cada
foto en JPEG y el sonido completo, y los retransmite por sus túneles. El sonido
sale siempre en MP3: si TikTok lo sirve en M4A, ffmpeg (incluido en la imagen)
lo convierte al vuelo. Una publicación de una sola foto sin sonido se entrega
como un solo archivo.

TikTok responde a veces con una página de espera ("Please wait…") cuando recibe
varias peticiones seguidas desde la misma IP. yt-dlp la atiende por su cuenta,
igual que con los videos, así que las fotos ya no fallan por ella. El servicio
no añade nada para esquivarla (ni `--impersonate`, ni user agents propios, ni
proxies). Si TikTok rechaza una petición un momento (un 403 o 429 tras varias
seguidas, un 5xx), el servicio la repite una sola vez, tras 1,5 s, si aún queda
tiempo: la misma petición suele funcionar segundos después.

El plugin usa piezas internas del extractor de TikTok de yt-dlp. Al actualizar
yt-dlp, ejecuta `bun run check:tools`: si fallan videos y fotos a la vez, o
solo las fotos, el plugin puede necesitar un ajuste. Su prueba sin red corre
dentro de la imagen:

```bash
docker run --rm -v "$PWD/services/ytdlp:/work" -w /work --entrypoint bun infra-ytdlp test src/plugin.test.ts
```

### El video de la publicación

La descarga principal de una publicación de fotos es un MP4 a 24 fps con todas
las fotos sobre el sonido completo. Tiene la forma de las fotos, hasta 1080p
(lado corto de 1080 px como mucho, sin agrandar fotos más pequeñas), así que no
lleva franjas negras; si una publicación mezcla formas, manda la de la mayoría
y las demás se ven enteras sobre una copia desenfocada de sí mismas. El tiempo
del sonido se reparte por igual entre las fotos y cada una pasa a la siguiente
con un desplazamiento horizontal suavizado. Sin sonido, cada foto dura 3 s.

El servicio `ytdlp` lo hace con ffmpeg cuando alguien pulsa "Descargar video":
descarga las fotos y el sonido a `/tmp` (un tmpfs de 256 MB, en memoria), hace
el video y lo entrega. Las fotos y el sonido se borran en cuanto el video está
hecho, y el video en cuanto se descarga entero, o a los 10 minutos si nadie lo
descarga. Mientras tanto la página muestra el avance (`?prepare=1` en el túnel
devuelve una línea JSON cada medio segundo).

Con más de 4 fotos, ffmpeg hace el video en pasadas de 4 (`PHOTOS_PER_PASS` en
`services/ytdlp/src/render.ts`): cada pasada después de la primera abre con el
deslizamiento desde la última foto de la anterior, de modo que, puestas una
tras otra sin volver a codificarlas, dan los mismos fotogramas que una sola
pasada, y el sonido entra al unirlas. La duración del sonido se mide
decodificándolo, no por la que anuncia el archivo: la de un MP3 incluye el
retardo de su codificador en FFmpeg 7.1 (y no en 8.0), lo que añadía un
fotograma.

Coste: a 24 fps cada video cuesta menos de la mitad que a 60 fps; con 30–50 s de
sonido, unos pocos segundos (las medidas están en
`docs/superpowers/specs/2026-11-20-tiktok-video-de-fotos-design.md`).
ffmpeg corre con prioridad baja (`nice`), así que no frena las páginas. Como
mucho se hacen `SLIDESHOW_RENDERS` videos a la vez (2 por defecto); los demás
esperan su turno hasta 2 minutos. Con `SLIDESHOW_RENDERS=0` en `infra/.env` y
`docker compose up -d ytdlp`, la web deja de ofrecer el video y quedan las
fotos y el MP3.

### Historias de TikTok

Una historia es una publicación de TikTok que caduca a las 24 horas. Su enlace
corto lleva a su página `/video/`, también el de una historia de foto, y TikTok
la sirve sin sesión, así que el servicio la lee como cualquier otra
publicación: una historia de video sale en MP4 y una de foto como su foto (con
su sonido en MP3 y el video, si tiene sonido o varias fotos). El plugin dice si
la publicación es una historia y la web lo usa para señalar la herramienta
adecuada cuando alguien pega una historia en Videos o Fotos, o un video normal
en Historias. No hay cuenta ni cookies de por medio.

Para una historia caducada, como para una publicación que no existe, TikTok
responde con el estado 10204 (yt-dlp lo redacta como un bloqueo de la IP, "Your
IP address is blocked from accessing this post"), y la página dice que el
contenido puede ser privado, haberse borrado o haber caducado. Comprobado el 24
de noviembre con tres historias caducadas.

## Actualizar yt-dlp

TikTok cambia a menudo y yt-dlp lo sigue con versiones nuevas. Cuando TikTok
empiece a fallar en `check:tools` (videos, fotos o historias: todos pasan por
yt-dlp):

1. Mira la última versión en https://github.com/yt-dlp/yt-dlp/releases y copia
   de su `SHA2-256SUMS` el valor de la línea `yt-dlp`.
2. En `services/ytdlp/Dockerfile`, cambia la versión de la URL y el
   `--checksum=sha256:`. La imagen descomprime el zipapp y compila su bytecode
   al construirse, así que cada proceso de yt-dlp usa un tercio menos de
   memoria; no hace falta nada más.
3. Reconstruye solo ese servicio y comprueba:

   ```bash
   docker compose up -d --build ytdlp
   CHECK_BASE_URL=https://tu-dominio.com bun run check:tools
   ```

Las imágenes base también están fijadas por su digest, en las líneas `FROM` de
`services/ytdlp/Dockerfile` (Bun) y del `Dockerfile` de la web (la misma de
Bun para compilar y Node.js para servir), para que una reconstrucción nunca
cambie de base sin que lo decidas. Para actualizarlas, copia el `Digest:` que
imprime `docker buildx imagetools inspect oven/bun:1.4-slim` (o
`node:24-slim`) y reconstruye como en el paso 3.

El servicio no añade nada propio para esquivar las protecciones de TikTok (ni
`--impersonate`, ni user agents propios, ni proxies): usa yt-dlp tal cual, que
atiende por su cuenta la página de espera de TikTok. Si yt-dlp deja de
funcionar, apaga las herramientas con
`DISABLED_TOOLS=tiktok-video,tiktok-photo,tiktok-story` mientras sale una
versión nueva.

## Actualizar FFmpeg

La imagen de `ytdlp` compila FFmpeg 7.1.5 desde su código fuente con solo lo
que el servicio lee, filtra y escribe, más lo que usan sus pruebas. Enlaza 7
bibliotecas en lugar de las 212 del paquete de Debian, así que cada `ffmpeg` o
`ffprobe` usa ~1 MB propio en lugar de 10, sin cargar 45 MB de bibliotecas
compartidas, y la imagen pesa 410 MB en lugar de 976. Lee también muchos menos
formatos de archivos que llegan de internet. Compilarlo lleva unos 30 s con 8
núcleos, solo la primera vez o al cambiar su versión; en un VPS de 2 núcleos,
unos minutos.

x264, LAME y zlib siguen llegando de Debian. Para recoger sus parches de
seguridad, reconstruye sin caché:

```bash
docker compose build --no-cache ytdlp && docker compose up -d ytdlp
```

Los parches de FFmpeg, en cambio, llegan como versiones nuevas de la rama 7.1
(https://ffmpeg.org/download.html y https://ffmpeg.org/security.html). Para
pasar a una:

1. Descarga el `.tar.xz` de la versión y su firma (`.asc`) de
   https://ffmpeg.org/releases/, y verifícala con la clave de publicación de
   FFmpeg (https://ffmpeg.org/ffmpeg-devel.asc, huella
   `FCF9 86EA 15E6 E293 A564 4F10 B432 2F04 D676 58D8`):
   `gpg --import ffmpeg-devel.asc && gpg --verify ffmpeg-X.tar.xz.asc ffmpeg-X.tar.xz`.
2. Calcula su SHA-256 (`shasum -a 256 ffmpeg-X.tar.xz`) y cambia en
   `services/ytdlp/Dockerfile` la versión de la URL y el `--checksum=sha256:`.
3. Reconstruye ese servicio (en `infra/`), pasa sus pruebas dentro de la
   imagen (desde la raíz del repositorio; usan el ffmpeg real) y comprueba los
   enlaces:

   ```bash
   docker compose up -d --build ytdlp
   ```

   ```bash
   docker run --rm -v "$PWD/services/ytdlp:/work" -w /work --entrypoint bun infra-ytdlp test src/render.test.ts src/slideshow.test.ts src/relay.test.ts src/plugin.test.ts
   ```

   ```bash
   CHECK_BASE_URL=https://tu-dominio.com bun run check:tools
   ```

Lo que no está en las listas `--enable-…` del `configure` de ese Dockerfile,
este FFmpeg no lo lee ni lo escribe: si el servicio necesita un formato nuevo
(otro tipo de foto, por ejemplo), añádelo ahí.

## Comprobar el estado

`bun run check:tools` resuelve los enlaces públicos de
`scripts/check-links.json` a través del sitio y descarga el principio de cada
archivo. Ejecútalo tras desplegar y cuando sospeches que algo falla: las redes
tratan distinto a las IP de centros de datos que a tu conexión de casa, así que
lo que funciona en local puede fallar en el VPS.

Las historias caducan a las 24 horas, así que no tienen enlaces fijos en ese
archivo. Para comprobarlas, copia el enlace de una o varias historias públicas
activas (botón Compartir) y pásalos al script; solo comprueba esos:

```bash
CHECK_BASE_URL=https://tu-dominio.com bun run check:tools tiktok-story https://vt.tiktok.com/… https://vt.tiktok.com/…
```

No hay monitorización automática en esta fase.

## Memoria

Cada servicio tiene un tope (`mem_limit` en `compose.yaml`) por encima de lo
que usa con carga, para que ninguno deje sin memoria a los demás en un
servidor pequeño. Medido en local el 23 de noviembre de 2026 (memoria anónima
de cada contenedor, sin la caché de archivos):

| Servicio | En reposo | Con carga | Tope |
|---|---|---|---|
| `proxy` (Caddy) | 16 MB | 19 MB | 128 MB |
| `web` | 45 MB | 64 MB con `check:tools`; 124 MB con 96 peticiones a la vez | 256 MB |
| `cobalt` | 47 MB | 55 MB | 512 MB |
| `ytdlp` | 6–10 MB | 110 MB con `check:tools`; cada video de fotos, unos 100 MB aunque tenga 35 | 1,5 GB |
| `watchtower` | 5 MB | — | 64 MB |

Qué la mantiene baja (antes → ahora):

- `web`: sirve con Node.js en lugar de Bun, con la generación joven de V8
  pequeña (`--max-semi-space-size=2`), dos arenas de `malloc`, sin una segunda
  copia en memoria de las páginas prerenderizadas (`cacheMaxMemorySize: 0`) y
  sin optimizador de imágenes (`images.unoptimized`, que además impide que
  alguien haga cargar sharp a través de `/_next/image`). En reposo, 60 → 45 MB;
  con 96 peticiones a la vez, 272 → 124 MB.
- `cobalt`: los mismos parámetros de V8, en `NODE_OPTIONS`. En reposo,
  70 → 47 MB; tras una ráfaga, 107 → 55 MB.
- `ytdlp`: Bun con `--smol` (14 → 10 MB) y yt-dlp descomprimido con su bytecode
  ya compilado: cada proceso, 64 → 43 MB, y arranca 0,6 s antes.
- ffmpeg compilado con solo lo que usa el servicio (ver
  [Actualizar FFmpeg](#actualizar-ffmpeg)): cada `ffmpeg` o `ffprobe` pasa de
  10 MB propios más 45 MB de bibliotecas compartidas a ~1 MB.
- El video de una publicación de fotos: ffmpeg tiene en memoria todas las
  fotos que lee de una vez (unos 12 MB cada una a 1080p), así que el servicio
  lo hace en pasadas de 4 fotos y las une sin volver a codificarlas (ver
  [El video de la publicación](#el-video-de-la-publicación)). Con 35 fotos, el
  máximo de TikTok, 490 → 100 MB, en unos 6 s. Antes, mide el sonido y las
  fotos con ffprobe de cuatro en cuatro, no todas a la vez: 190 → 20 MB.
- Caddy fija su `GOMEMLIMIT` al 90 % de su tope por su cuenta.
- Los healthchecks usan `bash` en lugar de arrancar Node.js o Bun cada 30 s.

`SLIDESHOW_RENDERS` (2 por defecto) limita cuántos videos de fotos se hacen a
la vez, y con ello lo que más memoria pide en `ytdlp`: unos 100 MB cada uno.

Para ver el consumo, `docker stats` (su columna de memoria incluye archivos que
el kernel guarda en caché para el contenedor y que devuelve cuando falta
memoria). Si un contenedor se reinicia por falta de memoria,
`docker inspect --format '{{.State.OOMKilled}}' infra-ytdlp-1` (o el que sea)
lo confirma: sube entonces su `mem_limit`.

## Poner un CDN delante (recomendado, no obligatorio)

Un CDN (por ejemplo Cloudflare en modo proxy) acerca las páginas a visitantes de
otros continentes. Si lo pones:

- Activa en el CDN la caché de los archivos estáticos (`/_next/static/*`) y deja
  sin caché `/api/*` y el dominio de descargas.
- Indica a Caddy que confíe en las IP del CDN, o el límite de peticiones contará
  a todos los visitantes como uno solo. En `Caddyfile`, añade al principio:

  ```
  {
  	servers {
  		trusted_proxies static <rangos de IP del CDN>
  	}
  }
  ```

## Probar la pila completa en tu ordenador

Usa los valores comentados al final de `.env.example` (dominios
`*.mostsaver.localhost` y el puerto 8080) y abre
`http://mostsaver.localhost:8080/es`.

## Cobalt y yt-dlp, para desarrollar

```bash
YTDLP_API_KEY=<un uuid> docker compose -f infra/compose.dev.yaml up -d
COBALT_API_URL=http://localhost:9000/ COBALT_API_KEY=<la clave de keys.json> \
  YTDLP_API_URL=http://localhost:9100/ YTDLP_API_KEY=<el mismo uuid> bun run dev
```

## Fase 2: historias de Instagram

Instagram solo entrega una historia a una sesión iniciada (comprobado el 22 de
noviembre de 2026: sin sesión, su web mostraba un muro de registro, Cobalt
respondía `error.api.link.unsupported` y yt-dlp pedía iniciar sesión). Desde
el 24 de noviembre de 2026, por decisión del dueño, es el visitante quien
inicia sesión, en el propio Instagram: el botón MostSaver (un marcador,
`src/lib/story-button/instagram.ts`) lee la historia en su navegador y vuelve
a la herramienta con los enlaces del CDN de Instagram, que se descargan
directamente con `&dl=1`. El servidor no recibe la sesión ni los enlaces, y
ningún servicio de esta pila interviene: `/api/resolve` responde
`login_required` a un enlace de historia. `check:tools` no puede comprobar
esta herramienta; para probarla hace falta una sesión de Instagram en el
navegador y una historia pública activa
(`docs/superpowers/specs/2026-11-24-instagram-historias-design.md`).

Si algún día se quiere resolver en el servidor con una cuenta dedicada, Cobalt
necesita sus cookies (no las de una cuenta personal, y que no siga a nadie). Guarda el archivo como `infra/cookies.json` con el
formato de
[cookies.example.json de Cobalt](https://github.com/imputnet/cobalt/blob/main/docs/examples/cookies.example.json),
descomenta `COOKIE_PATH` y el volumen en `compose.yaml` y reinicia
`cobalt`. Ni `cookies.json` ni `keys.json` van al repositorio. Cobalt usa
además esa sesión con fotos y reels cuando no los consigue sin ella.

## Fase 3: historias de Facebook

Facebook solo entrega una historia a una sesión iniciada (comprobado el 18 y el
22 de noviembre de 2026: sin sesión, sus enlaces llevaban al login en www, m y
mbasic, el plugin de inserción respondía que no estaba disponible, yt-dlp no
reconocía el enlace y Cobalt respondía `error.api.link.unsupported`). Desde el
29 de noviembre de 2026, por decisión del dueño, las lee el mismo botón
MostSaver que las de Instagram (`src/lib/story-button/facebook.ts`): en
facebook.com toma la historia que está en pantalla, pide su página con la
sesión del visitante, la lee del JSON de la propia página y vuelve a la
herramienta con los enlaces del CDN de Facebook, que se descargan
directamente con `&dl=1`. ~~Solo entrega historias públicas.~~ Desde el 1 de
diciembre de 2026 entrega, en las dos redes, toda historia que la cuenta del
visitante puede ver, también las privadas
(`docs/superpowers/specs/2026-12-01-historias-privadas-design.md`). El servidor no
recibe la sesión ni los enlaces, y ningún servicio de esta pila interviene:
`/api/resolve` responde `login_required`. En el teléfono hace falta el sitio
de escritorio del navegador, porque el sitio de Facebook para teléfonos no
trae los datos de la historia. `check:tools` no puede comprobar esta
herramienta; para probarla hace falta una sesión de Facebook en el navegador
y una historia pública activa
(`docs/superpowers/specs/2026-11-29-facebook-historias-design.md`).

## Runtime

La imagen de la web instala y compila con Bun, y sirve con Node.js 24
(`node server.js`): es el runtime que la documentación de Next.js garantiza
para Cache Components y, con la misma carga, retuvo la mitad de memoria que
Bun en los picos (ver [Memoria](#memoria)). Bun sigue siendo la herramienta
del proyecto para instalar, ejecutar scripts y pruebas, y el runtime del
servicio `ytdlp`.
