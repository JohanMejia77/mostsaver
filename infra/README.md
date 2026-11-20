# Despliegue de TodoSaver

Todo corre en un solo servidor con Docker Compose:

| Servicio | Qué hace | Expuesto |
|---|---|---|
| `proxy` (Caddy) | HTTPS automático, compresión, enruta por dominio | Puertos 80 y 443 |
| `web` (Next.js con Bun) | Páginas y `POST /api/resolve` | Solo a Caddy |
| `cobalt` | Resuelve enlaces y sirve los archivos (túneles) de Instagram, Facebook y X | Solo `/tunnel` a través de Caddy |
| `ytdlp` | Lo mismo para TikTok, con la misma API que Cobalt: los videos con yt-dlp y las publicaciones de fotos (fotos y sonido en MP3) leídas por el propio servicio | Solo `/ytdlp/tunnel` a través de Caddy |
| `watchtower` | Actualiza Cobalt cuando sale una versión nueva | Nada |

Los puntos que resuelven enlaces (`POST /` de Cobalt y del servicio `ytdlp`)
no son accesibles desde internet: solo la web los llama, por la red interna de
Docker y con su clave. El servicio `ytdlp` corre sin capacidades de Linux ni
forma de ganar privilegios, con un tope de memoria y de procesos.
Los archivos bajan directamente de `media.tu-dominio` y no pasan por la web.

## Requisitos

- Un VPS Linux con Docker y el plugin de Compose (2 GB de RAM como mínimo; Cobalt
  usa ffmpeg para unir audio y video).
- Un dominio con dos registros DNS `A` (y `AAAA` si hay IPv6) apuntando al VPS:
  `tu-dominio.com` y `media.tu-dominio.com`.
- Puertos 80 y 443 abiertos.
- Elige la región del VPS cerca de tu público principal: la velocidad de carga
  (y con ella el posicionamiento) depende de esa distancia.

## Primer despliegue

```bash
git clone <repositorio> todosaver && cd todosaver/infra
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

Identificadores: `tiktok-video`, `tiktok-photo`, `facebook-video`,
`instagram-photo`, `instagram-reel`, `x-video` (y en las fases 2 y 3
`tiktok-story`, `facebook-story`, `instagram-story`). Para volver a encenderla,
quítala de la lista y repite el comando.

## Herramientas ocultas

Una herramienta solo se publica (`status: "live"` en
`src/lib/tools/registry.ts`) cuando descarga al menos tres enlaces públicos
reales. Al ocultarla desaparece de la portada, los menús y el sitemap, su URL
responde 404 y los textos generales dejan de nombrar su red.

| Herramienta | Estado | Motivo |
|---|---|---|
| `tiktok-story`, `facebook-story` | Ocultas | Fase 3 |
| `instagram-story` | Oculta | Fase 2 (cookies) |

Las dos herramientas de TikTok (`tiktok-video` y `tiktok-photo`) usan el
servicio `ytdlp`, no Cobalt: Cobalt 11.7.1 falla con todos los enlaces de
TikTok (comprobado el 13 de noviembre de 2026).

## Fotos de TikTok

yt-dlp no admite las publicaciones de fotos (`Unsupported URL`), así que el
servicio `ytdlp` las lee él mismo: pide la página pública de la publicación
(una sola petición, con el user agent de Bun y sin cookies), toma cada foto en
JPEG y el sonido completo de la publicación, y los retransmite por sus túneles.
El sonido sale siempre en MP3: si TikTok lo sirve en M4A, ffmpeg (incluido en
la imagen) lo convierte al vuelo, sin guardar nada en disco. Los enlaces cortos
(`vm.tiktok.com`, `vt.tiktok.com`) se siguen primero para saber si llevan a
fotos; si llevan a un video, siguen a yt-dlp tal cual.

TikTok responde a veces con una página de espera ("Please wait…") cuando recibe
varias peticiones seguidas desde la misma IP. El servicio no la resuelve ni la
esquiva: la web muestra "Demasiadas peticiones seguidas…" y basta con esperar un
minuto. Si con tráfico real aparece a menudo, apaga la herramienta con
`DISABLED_TOOLS=tiktok-photo` mientras se decide qué hacer.

Si las fotos empiezan a fallar en `check:tools` (por ejemplo,
`private_or_gone` con publicaciones que siguen públicas), lo más probable es que
TikTok haya cambiado su página: el lector está en `services/ytdlp/src/posts.ts`.

## Actualizar yt-dlp

TikTok cambia a menudo y yt-dlp lo sigue con versiones nuevas. Cuando los videos
de TikTok empiecen a fallar en `check:tools` (las fotos no dependen de yt-dlp):

1. Mira la última versión en https://github.com/yt-dlp/yt-dlp/releases y copia
   de su `SHA2-256SUMS` el valor de la línea `yt-dlp`.
2. En `services/ytdlp/Dockerfile`, cambia la versión de la URL y el
   `--checksum=sha256:`.
3. Reconstruye solo ese servicio y comprueba:

   ```bash
   docker compose up -d --build ytdlp
   CHECK_BASE_URL=https://tu-dominio.com bun run check:tools
   ```

La imagen base de Bun también está fijada por su digest, en la línea `FROM` de
`services/ytdlp/Dockerfile`, para que una reconstrucción nunca cambie de base
sin que lo decidas. Para actualizarla, copia el `Digest:` que imprime
`docker buildx imagetools inspect oven/bun:1.4-slim` y reconstruye como en el
paso 3.

El servicio nunca usa `--impersonate` ni otras formas de esquivar las
protecciones de TikTok. Si yt-dlp deja de funcionar sin ellas, apaga la
herramienta con `DISABLED_TOOLS=tiktok-video` mientras sale una versión nueva.

La misma imagen trae ffmpeg desde los paquetes de Debian. Para recoger sus
parches de seguridad, reconstrúyela sin caché:
`docker compose build --no-cache ytdlp && docker compose up -d ytdlp`.

## Comprobar el estado

`bun run check:tools` resuelve los enlaces públicos de
`scripts/check-links.json` a través del sitio y descarga el principio de cada
archivo. Ejecútalo tras desplegar y cuando sospeches que algo falla: las redes
tratan distinto a las IP de centros de datos que a tu conexión de casa, así que
lo que funciona en local puede fallar en el VPS.

No hay monitorización automática en esta fase.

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
`*.todosaver.localhost` y el puerto 8080) y abre
`http://todosaver.localhost:8080/es`.

## Cobalt y yt-dlp, para desarrollar

```bash
YTDLP_API_KEY=<un uuid> docker compose -f infra/docker-compose.dev.yml up -d
COBALT_API_URL=http://localhost:9000/ COBALT_API_KEY=<la clave de keys.json> \
  YTDLP_API_URL=http://localhost:9100/ YTDLP_API_KEY=<el mismo uuid> bun run dev
```

## Fase 2: historias de Instagram

Cobalt necesita las cookies de una cuenta dedicada de Instagram (no la personal,
y que no siga a nadie). Guarda el archivo como `infra/cookies.json` con el
formato de
[cookies.example.json de Cobalt](https://github.com/imputnet/cobalt/blob/main/docs/examples/cookies.example.json),
descomenta `COOKIE_PATH` y el volumen en `docker-compose.yml` y reinicia
`cobalt`. Ni `cookies.json` ni `keys.json` van al repositorio.

## Runtime

La imagen de la web ejecuta el servidor de Next.js con Bun. La documentación de
Next.js solo garantiza Node.js para Cache Components; Bun sirvió todas las rutas
en nuestras pruebas. Si algo fallara solo en producción, cambia la última etapa
del `Dockerfile` a `FROM node:24-slim` y el comando a `node server.js`.
