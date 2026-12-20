# Despliegue de MostSaver

Todo corre en un solo servidor con Docker Compose:

| Servicio | Qué hace | Expuesto |
|---|---|---|
| `proxy` (Caddy) | HTTPS automático, compresión, enruta por dominio | Puertos 80 y 443 |
| `web` (Next.js con Node.js) | Páginas, `POST /api/resolve`, `POST /api/monitoring` (los avisos de error de las páginas) y `POST /api/stats` (las visitas y el uso de las herramientas) | Solo a Caddy |
| `cobalt` | Resuelve enlaces y sirve los archivos (túneles) de Instagram y X | Solo `/tunnel` a través de Caddy |
| `ytdlp` | Lo mismo para TikTok y los videos/reels de Facebook, con la misma API que Cobalt: TikTok (videos, fotos e historias con plugin propio) y Facebook en su resolución original DASH (1080p+, uniendo video y audio al vuelo con FFmpeg) | Solo `/ytdlp/tunnel` a través de Caddy |
| `watchtower` | Actualiza Cobalt cuando sale una versión nueva | Nada |
| `umami` (opcional) | Las estadísticas de uso y su panel (ver [Estadísticas](#estadísticas)) | El panel, en `STATS_DOMAIN` a través de Caddy o por un túnel SSH |
| `umami-db` (opcional) | La base de datos PostgreSQL de Umami | Nada |

Los puntos que resuelven enlaces (`POST /` de Cobalt y del servicio `ytdlp`)
no son accesibles desde internet: solo la web los llama, por la red interna de
Docker y con su clave. El servicio `ytdlp` corre sin capacidades de Linux ni
forma de ganar privilegios, con un tope de procesos. Cada servicio tiene un
tope de memoria (ver [Memoria](#memoria)).
Los archivos bajan directamente de `media.tu-dominio` y no pasan por la web.

## Requisitos

- Un VPS Linux con Docker 25 o posterior y el plugin de Compose (2 GB de RAM
  como mínimo: en reposo la pila usa unos 130 MB, unos 350 MB con las
  estadísticas, pero el video de una publicación de fotos de TikTok y la unión
  de audio y video de Cobalt piden más). Con 1 GB solo sirve con las
  [imágenes construidas en GitHub](#imágenes-construidas-en-github), sin
  estadísticas y con poco tráfico.
- Un dominio con dos registros DNS `A` (y `AAAA` si hay IPv6) apuntando al VPS:
  `tu-dominio.com` y `media.tu-dominio.com`. Para ver las estadísticas sin
  túnel SSH, un tercero: `stats.tu-dominio.com`.
- Puertos 80 y 443 abiertos.
- Elige la región del VPS cerca de tu público principal: la velocidad de carga
  (y con ella el posicionamiento) depende de esa distancia.

## Primer despliegue

```bash
git clone https://github.com/JohanMejia77/mostsaver.git && cd mostsaver/infra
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

   Con las [imágenes construidas en GitHub](#imágenes-construidas-en-github),
   `docker compose pull && docker compose up -d`.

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

Con las imágenes construidas en GitHub, se actualiza como dice
[esa sección](#imágenes-construidas-en-github).

## Imágenes construidas en GitHub

Construir las imágenes pide mucha más memoria y CPU que servirlas: en un VPS de
1 GB (como la e2-micro gratuita de Google Cloud) el build de la web y la
compilación de FFmpeg tardan mucho o se quedan sin memoria. Para esos
servidores, GitHub Actions construye las dos imágenes propias en cada push a
`main` (`.github/workflows/images.yml`) y las publica en `ghcr.io` como
`mostsaver-web` y `mostsaver-ytdlp`; el servidor solo las descarga. Caddy,
Cobalt y Watchtower ya llegan como imágenes publicadas.

Una sola vez:

1. En el repositorio de GitHub, *Settings → Secrets and variables → Actions*,
   crea las variables `SITE_URL` (`https://tu-dominio.com`) y `LEGAL_EMAIL`
   y, para los source maps de Sentry, `SENTRY_ORG`, `SENTRY_PROJECT` y el
   secreto `SENTRY_AUTH_TOKEN` (ver [Configurar Sentry](#configurar-sentry)).
   Con `gh`, desde el repositorio:

   ```bash
   gh variable set SITE_URL --body https://tu-dominio.com
   gh variable set LEGAL_EMAIL --body contacto@tu-dominio.com
   gh secret set SENTRY_AUTH_TOKEN    # lo pide sin mostrarlo
   ```

   Sin `SITE_URL` el flujo solo construye `ytdlp`: las páginas llevan la
   dirección del sitio desde el build. Al cambiar una variable, vuelve a
   lanzarlo con `gh workflow run images.yml`.
2. Cuando el flujo haya publicado cada imagen por primera vez, comprueba que
   su paquete sea público, para que el servidor la descargue sin credenciales:
   si `docker compose pull` responde `unauthorized`, no lo es. GitHub puede
   crearlos privados aunque el repositorio sea público; en ese caso, en GitHub,
   *tu perfil → Packages → el paquete → Package settings → Change visibility →
   Public*. No se puede deshacer. Las imágenes no llevan claves: el token de
   Sentry es un secreto del build y el resto llega en `.env` al arrancar.
3. En el servidor, añade a `infra/.env`:

   ```bash
   COMPOSE_FILE=compose.yaml:compose.ghcr.yaml
   ```

   Así cada `docker compose` usa las imágenes de GitHub y nunca construye.

Para actualizar automáticamente con cada push a `main`, el flujo *Images*
construye solo las imágenes cuyos archivos cambiaron (o ambas al lanzarlo a
mano) y, si están configuradas las variables de despliegue, se conecta al
servidor por SSH con una clave dedicada para ejecutar `infra/deploy.sh`:

1. En el servidor, crea el lanzador `/home/telkens/.local/bin/deploy-mostsaver`
   (con `flock` para no solapar despliegues, `git pull --ff-only origin main` y
   `exec …/infra/deploy.sh "$BEFORE"`), genera una clave SSH exclusiva para
   GitHub Actions y añádela a `~/.ssh/authorized_keys` restringida a ese único
   comando (`restrict,command="/home/telkens/.local/bin/deploy-mostsaver"`).
2. En GitHub, guarda la clave privada como secreto `DEPLOY_SSH_KEY` y las
   variables `DEPLOY_HOST`, `DEPLOY_USER` y `DEPLOY_HOST_KEY` (la clave pública
   del host en `/etc/ssh/ssh_host_ed25519_key.pub`, con el prefijo del host).

A partir de ahí, un `git push` a `main` reconstruye lo que cambió, descarga las
imágenes nuevas en el servidor, recrea solo los contenedores actualizados,
espera a que pasen su healthcheck, reinicia `proxy` si cambió `infra/Caddyfile`
y limpia las imágenes anteriores.

Para actualizar a mano desde el servidor (o sin despliegue automático):

```bash
git pull && ./infra/deploy.sh
```

Donde esta guía dice `docker compose up -d --build …` (al actualizar yt-dlp o
FFmpeg, o al configurar Sentry), con este flujo basta con subir el cambio a
`main` (o lanzar *Images* a mano desde *Actions*). Cada imagen lleva además la
etiqueta de su commit completo: para volver a una anterior, pon ese commit en
`WEB_TAG` o `YTDLP_TAG` en `.env` y ejecuta `docker compose up -d`.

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
`tiktok-story`) y `facebook-video` usan el servicio `ytdlp`, no Cobalt: Cobalt
11.7.1 falla con todos los enlaces de TikTok (comprobado el 13 de noviembre de
2026) y en Facebook solo lee `browser_native_hd_url`, limitado a 720p, mientras
la resolución original (1080p+) está en el manifiesto DASH (comprobado el 13 de
diciembre de 2026).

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
descarga las fotos y el sonido a `/tmp` (un tmpfs de 512 MB, en memoria) sin
ocupar turno de CPU mientras baja los archivos, lee las dimensiones de JPEG, PNG
y WebP directamente en memoria (sin lanzar un `ffprobe` por foto), codifica solo
un fotograma por foto quieta más los fotogramas de deslizamiento y expande las
pausas con P-skip H.264 sin pérdida a 24 fps constantes (con calidad original,
5–50× menos CPU y ~45 % menos RAM), y lo envuelve con el audio en MP4 `+faststart`.
Las fotos y el sonido se borran en cuanto el video está hecho, y el video en
cuanto se descarga entero, o a los 3 minutos si nadie lo descarga. Mientras
tanto la página muestra el avance (`?prepare=1` en el túnel devuelve una línea
JSON cada medio segundo).

Con más de 4 fotos, ffmpeg hace el video en pasadas de 4 (`PHOTOS_PER_PASS` en
`services/ytdlp/src/render.ts`): cada pasada después de la primera abre con el
deslizamiento desde la última foto de la anterior, de modo que, puestas una
tras otra sin volver a codificarlas, dan los mismos fotogramas que una sola
pasada, y el sonido entra al unirlas. La duración del sonido se mide
decodificándolo, no por la que anuncia el archivo: la de un MP3 incluye el
retardo de su codificador en FFmpeg 7.1 (y no en 8.0), lo que añadía un
fotograma.

Coste: a 24 fps con expansión P-skip cada video de carrusel cuesta una fracción
de la CPU y memoria habituales (~90 MB pico en el contenedor) y cada
transcodificación AV1/VP9 → H.264 1080p/2K con `bframes=0`, `rc-lookahead=0` y
descarga previa en `/tmp` gobernada por bytes exactos (`stageBudget`) usa
~123–148 MB pico (cerrando el CDN en <1 s para no sufrir cortes bajo carga);
ffmpeg corre con prioridad mínima (`nice -n 19`) y un presupuesto compartido de
RAM (`encodeBudget`) gobierna la mezcla de carruseles y transcodificaciones
simultáneas sin provocar presión de swap. Si `SLIDESHOW_RENDERS` se deja vacío,
el servicio escala automáticamente según la RAM y las CPU (3–6 carruseles y 3–4
transcodificaciones en paralelo, en colas separadas); los demás esperan su turno
hasta 3 minutos. Con `SLIDESHOW_RENDERS=0` en `infra/.env` y
`docker compose up -d ytdlp`, la web deja de ofrecer el video y quedan las fotos
y el MP3.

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

Los fallos, en cambio, se avisan solos si configuras Sentry: ver
[Errores](#errores).

## Errores

Con `SENTRY_DSN` en `.env`, los fallos llegan solos a
[Sentry](https://sentry.io), que te escribe cuando aparece uno nuevo:

- **Del servidor**: los errores que Next.js no controla en una página o una
  ruta (`onRequestError`, en `src/instrumentation.ts`) y las promesas
  rechazadas que nadie recoge.
- **De los motores**: por qué Cobalt o yt-dlp no dieron respuesta (caídos,
  lentos, con una respuesta que no se entiende, sin configurar o limitados por
  la red), con la herramienta. Que la publicación sea privada o el enlace no
  valga no es un fallo y no se avisa.
- **Del servicio `ytdlp`**: las mismas líneas de fallo que escribe en su
  registro (descargas, fotos y videos de publicaciones de fotos), salvo los
  reintentos que salieron bien.
- **De las páginas**: los errores de JavaScript que pasan por los scripts del
  sitio (no los de extensiones ni de otros sitios), y dos problemas que el
  visitante ve sin error de JavaScript: el botón MostSaver que falla o trae
  algo que la página no acepta, y el video de una publicación de fotos que no
  se pudo preparar.

Qué nunca sale, como dice la política de privacidad: los enlaces pegados, lo
que lee el botón, las IP, las cookies y los cuerpos de las peticiones. El
navegador no habla con Sentry: manda un resumen a `/api/monitoring`, que
comprueba cada campo y lo reenvía, y cualquier enlace que aparezca en un
mensaje se cambia por `[link]` (`src/lib/monitoring`). De cada tipo de fallo
sale como mucho un aviso cada 10 minutos (con cuántos se retuvieron), y en
total 60 por hora del servidor y 30 de las páginas: una caída de TikTok no
gasta la cuota del mes. No usa el SDK de Sentry, que pesaba unos 45 MB más en
la web (medido el 9 de diciembre de 2026); este código, alrededor de 1 MB, y
1,5 KB en las páginas.

### Configurar Sentry

1. Crea una cuenta en [sentry.io](https://sentry.io). El plan Developer,
   gratis, admite 5.000 errores al mes y los guarda 30 días; el Team, 90. Al
   crearla eliges la región de los datos: la de la UE si prefieres que se
   queden en Europa.
2. Crea un proyecto de JavaScript (cualquier plataforma vale: el sitio no
   instala su SDK) y copia su DSN (*Settings → Client Keys (DSN)*) a `.env`
   como `SENTRY_DSN`.
3. En *Settings → Security & Privacy* activa *Prevent Storing of IP
   Addresses*: los avisos nunca llevan la IP del visitante, y así Sentry
   tampoco guarda la del servidor que los envía.
4. Comprueba en *Alerts* que haya una regla que te escriba con cada fallo
   nuevo (Sentry la propone al crear el proyecto).
5. Opcional, para que los avisos señalen el código fuente y no el minificado:
   crea un token de organización (*Settings → Developer Settings →
   Organization Tokens*) y pon en `.env` `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` y
   `SENTRY_PROJECT` (los nombres cortos de la organización y del proyecto, como
   aparecen en sus direcciones). El build sube los source maps y borra los del
   navegador, que nunca los recibe; el token llega al build como secreto de
   BuildKit y no queda en la imagen. Sin él, nada cambia.
6. Aplica los cambios:

   ```bash
   docker compose up -d --build web ytdlp
   ```

7. Comprueba que llegan: este aviso de prueba debe responder `204` y aparecer
   en Sentry al minuto como "MostSaver button failed: instagram-story,
   failed". Resuélvelo después.

   ```bash
   curl -i -X POST https://tu-dominio.com/api/monitoring -H 'Content-Type: application/json' -d '{"v":1,"kind":"problem","problem":"story_button","tool":"instagram-story","code":"failed","path":"/es","lang":"es"}'
   ```

Cada imagen de la web lleva el nombre de su versión, la hora del build
(`mostsaver@AAAAMMDD.HHMM`), para que Sentry diga desde cuándo falla algo.
Para usar el commit en su lugar:

```bash
SENTRY_RELEASE=$(git rev-parse --short HEAD) docker compose up -d --build web
```

Lo que Sentry no ve (un contenedor que se reinicia sin llegar a avisar, por
ejemplo) sigue en `docker compose logs`. Los registros rotan: cinco archivos de
20 MB por contenedor, para que no llenen el disco.

## Estadísticas

Con el perfil `stats`, [Umami](https://umami.is) cuenta en este mismo servidor
las visitas y el uso de las herramientas, y su panel enseña cómo crece el
sitio: visitantes y visitas por día, páginas, de dónde llegan, idiomas,
países, dispositivos y cada evento. No hay script de terceros: cada página
manda un resumen a `/api/stats`, que comprueba cada campo
(`src/lib/stats/hit.ts`) y se lo pasa a Umami por la red interna. Sin
`UMAMI_WEBSITE_ID`, la web no cuenta nada.

Qué se cuenta:

- **Cada página vista**: su ruta y nada más (ni el fragmento `#ig=`, `#fb=` o
  `#igp=` del botón MostSaver ni ninguna consulta), el dominio que trajo al
  visitante (solo en la primera página), el idioma del navegador y el tamaño
  de pantalla. Umami añade el navegador, el sistema, el tipo de dispositivo y
  el país, la región y la ciudad, que saca de la IP con su propia base de
  datos (GeoLite2) sin salir del servidor.
- **`resolve`**: un enlace pegado que se resolvió, con la herramienta, el
  resultado (`ok` o el código de error, como `private_or_gone`) y el país del
  visitante (`country`, código ISO de dos letras).
- **`download`**: una descarga, con la herramienta, el tipo de archivo
  (`video`, `photo`, `gif`, `audio`, `slideshow` o `selection`) y el país
  (`country`).
- **`button`**: la vuelta del botón MostSaver, con la herramienta, el
  resultado (`ok` o el error, como `signed_out`) y el país (`country`).

El país de los eventos de herramientas lo saca `web` de la IP en local con su
propia base GeoLite2-Country (~3,3 MB en memoria, cargada al primer evento y
sin salir del servidor); si la IP es local o no tiene país conocido, la
propiedad se omite.

Qué nunca se cuenta, como dice la política de privacidad: los enlaces, lo que
lee el botón y las cookies (no hay ninguna). La IP la usan `web` y Umami al
llegar, para el país y para distinguir visitantes, y ninguno la guarda: Umami
conserva solo un código hecho con la IP, el navegador y `UMAMI_APP_SECRET`, que
cambia cada mes. Los
navegadores manejados por un programa (`navigator.webdriver`) no envían nada,
y Umami descarta los bots que reconoce por su navegador. Cada página envía
como mucho 50 avisos, y cada IP, 60 por minuto. La política de privacidad
describe todo esto en la sección "Estadísticas de uso": si cambia lo que se
cuenta, cámbiala antes en los 30 idiomas.

### Ponerlas en marcha

1. En `.env`, descomenta `COMPOSE_PROFILES=stats` y rellena
   `UMAMI_DB_PASSWORD`, `UMAMI_APP_SECRET` y `UMAMI_2FA_KEY`, cada una con su
   propio `openssl rand -hex 32`. No las cambies después: con otra
   `UMAMI_APP_SECRET` los visitantes del mes contarían dos veces, y la base ya
   creada sigue esperando la primera `UMAMI_DB_PASSWORD`.
2. Arranca Umami y su base de datos:

   ```bash
   docker compose up -d umami
   ```

3. Abre el panel desde tu ordenador con un túnel SSH (el puerto 3001 solo
   escucha en el propio servidor) y entra en <http://localhost:3001> como
   `admin`, con la contraseña `umami`. Umami pide cambiarla al entrar: ponle
   una larga y única. En *Settings → Profile* puedes activar además la
   verificación en dos pasos.

   ```bash
   ssh -L 3001:127.0.0.1:3001 usuario@tu-servidor
   ```

4. En *Settings → Websites*, añade el sitio con tu dominio
   (`tu-dominio.com`), copia su *Website ID* a `.env` como `UMAMI_WEBSITE_ID`
   y aplica:

   ```bash
   docker compose up -d web
   ```

5. Abre el sitio en tu navegador: la visita aparece al momento en *Realtime*.

Para entrar sin túnel, crea el registro DNS de `stats.tu-dominio.com`, ponlo en
`.env` como `STATS_DOMAIN` y aplica con `docker compose up -d proxy`. Hazlo
solo después de cambiar la contraseña de `admin`: hasta entonces, cualquiera
entraría con la de fábrica. Por ese dominio Caddy solo deja pasar el panel:
las rutas por las que Umami recibe visitas (`/api/send`, `/api/batch`, su
script y sus píxeles) responden 404, así que nadie puede sumar visitas desde
fuera.

La imagen de Umami está fijada (3.5.1) porque cada versión migra la base de
datos al arrancar, y Watchtower solo actualiza Cobalt. Para actualizarla, lee
sus [notas de versión](https://github.com/umami-software/umami/releases),
guarda una copia de la base, cambia la versión en `compose.yaml` y aplica:

```bash
docker compose exec umami-db pg_dump -U umami umami | gzip > umami-$(date +%F).sql.gz
docker compose up -d umami
```

Umami no borra nada por su cuenta. *Reset website*, en los ajustes del sitio
dentro del panel, vacía sus datos; para dejar de contar, vacía
`UMAMI_WEBSITE_ID` y aplica con `docker compose up -d web`.

## Memoria

Cada servicio tiene un tope (`mem_limit` en `compose.yaml`) por encima de lo
que usa con carga, para que ninguno deje sin memoria a los demás en un
servidor pequeño. Medido en local el 23 de noviembre de 2026, Umami el 9 de
diciembre (memoria anónima de cada contenedor, sin la caché de archivos):

| Servicio | En reposo | Con carga | Tope |
|---|---|---|---|
| `proxy` (Caddy) | 16 MB | 19 MB | 128 MB |
| `web` | 45 MB | 64 MB con `check:tools`; 124 MB con 96 peticiones a la vez | 256 MB |
| `cobalt` | 47 MB | 55 MB | 512 MB |
| `ytdlp` | 6–10 MB | 110 MB con `check:tools`; cada video de fotos, unos 100 MB aunque tenga 35 | 1,5 GB |
| `watchtower` | 5 MB | — | 64 MB |
| `umami` | 106 MB al arrancar; 180 MB tras las primeras visitas | 185–255 MB con 600 visitas en 4 s | 512 MB |
| `umami-db` | 5–15 MB, más 20–30 MB compartidos | 25 MB, más 24 MB compartidos | 256 MB |

Qué la mantiene baja (antes → ahora):

- `web`: sirve con Node.js en lugar de Bun, con la generación joven de V8
  pequeña (`--max-semi-space-size=2`), dos arenas de `malloc`, sin una segunda
  copia en memoria de las páginas prerenderizadas (`cacheMaxMemorySize: 0`) y
  sin optimizador de imágenes (`images.unoptimized`, que además impide que
  alguien haga cargar sharp a través de `/_next/image`). En reposo, 60 → 45 MB;
  con 96 peticiones a la vez, 272 → 124 MB. Los avisos de error no cargan el
  SDK de Sentry (ver [Errores](#errores)): unos 45 → 1 MB.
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

`SLIDESHOW_RENDERS` (vacío por defecto: escala automáticamente a 3–6 carruseles
y 3–4 transcodificaciones simultáneas según la RAM y CPU disponibles, bajo un
presupuesto compartido de RAM `encodeBudget` y con `MALLOC_ARENA_MAX=2`) limita
cuántos videos se hacen a la vez.

Para ver el consumo, `docker stats` (su columna de memoria incluye archivos que
el kernel guarda en caché para el contenedor y que devuelve cuando falta
memoria). Si un contenedor se reinicia por falta de memoria,
`docker inspect --format '{{.State.OOMKilled}}' infra-ytdlp-1` (o el que sea)
lo confirma: sube entonces su `mem_limit`.

## Velocidad de descarga (TCP BBR)

Las descargas salen en una sola conexión HTTP/2 desde Caddy (`protocols h1 h2`,
sin HTTP/3 por UDP para evitar buffers pequeños en Docker y mayor carga de CPU).
En enlaces internacionales con latencia alta (100–250 ms) o pérdida de paquetes,
el control de congestión por defecto de Linux (`cubic`) frena mucho una conexión
individual. Activa **TCP BBR** y amplía los buffers de socket una sola vez en el
host del VPS:

```bash
sudo install -m 644 infra/sysctl-mostsaver.conf /etc/sysctl.d/99-mostsaver.conf
sudo sysctl --system
sudo tc qdisc del dev "$(ip -o route show default | awk '{print $5; exit}')" root 2>/dev/null || true
sysctl net.ipv4.tcp_congestion_control net.core.default_qdisc net.ipv4.ip_forward
```

Debe responder `bbr`, `fq` y `1` (el archivo mantiene `net.ipv4.ip_forward = 1` para que `sysctl --system` no desactive el reenvío de Docker en imágenes de GCE).

## Poner un CDN delante (recomendado, no obligatorio)

Un CDN (por ejemplo Cloudflare en modo proxy) acerca las páginas a visitantes de
otros continentes. Si lo pones:

- Activa en el CDN la caché de los archivos estáticos (`/_next/static/*`) y deja
  sin caché `/api/*` y el dominio de descargas.
- Indica a Caddy que confíe en las IP del CDN, o el límite de peticiones contará
  a todos los visitantes como uno solo. En `Caddyfile`, añade `trusted_proxies`
  dentro del bloque `servers`:

  ```
  {
  	servers {
  		protocols h1 h2
  		trusted_proxies static <rangos de IP del CDN>
  	}
  }
  ```

## Probar la pila completa en tu ordenador

Usa los valores comentados al final de `.env.example` (dominios
`*.mostsaver.localhost` y el puerto 8080) y abre
`http://mostsaver.localhost:8080/es`. Con las estadísticas, el panel de Umami
queda en `http://stats.mostsaver.localhost:8080`.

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
