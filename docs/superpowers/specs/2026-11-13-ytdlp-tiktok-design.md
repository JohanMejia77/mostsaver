# Adaptador yt-dlp para videos de TikTok — diseño corto

Fecha: 2026-11-13 · Estado: aprobado por el dueño

> Actualización del 2026-11-19: las fotos de TikTok ya se publican, leídas por
> el propio servicio (`2026-11-19-tiktok-fotos-design.md`).

Las líneas marcadas **(mi decisión)** son elecciones mías; el dueño puede
cambiarlas al revisar.

## Por qué

Cobalt 11.7.1 falla con todos los enlaces de TikTok, así que las dos
herramientas de TikTok están ocultas desde el 13 de noviembre. TikTok es la red
con más demanda de búsqueda del sitio.

Prueba hecha antes de diseñar: yt-dlp 2026.10.26, sin `--impersonate`, resolvió
3 de 3 videos públicos de @tiktok y descargó uno completo (H.264 576×1024 con
audio, sin marca de agua). La publicación de fotos respondió
`Unsupported URL`. El enlace directo al archivo devuelve 403 sin las cookies y
cabeceras de yt-dlp.

## Objetivo, no-objetivos y anti-objetivos

- **Objetivo:** volver a publicar "Descargar videos de TikTok" con un motor
  basado en yt-dlp.
- **No-objetivos:**
  - Fotos de TikTok: yt-dlp no las admite. La herramienta sigue oculta.
  - Historias de TikTok: fase 3.
  - Usar yt-dlp en otras redes: Cobalt sigue con Instagram, Facebook y X.
- **Anti-objetivos:**
  - Usar `--impersonate`, rotar user agents, proxies residenciales o cualquier
    otra forma de esquivar las protecciones de TikTok. Si yt-dlp deja de
    funcionar sin ellas, la herramienta vuelve a ocultarse.
  - Que el servicio acepte enlaces de cualquier sitio: yt-dlp descarga casi
    cualquier URL, lo que lo convierte en un riesgo de SSRF.
  - Que los archivos pasen por la web.

## Enfoques

1. **Servicio aparte.** **Elegido por el dueño.** Un contenedor con yt-dlp
   resuelve el enlace y retransmite el archivo bajo el dominio de descargas.
   Los archivos no pasan por la web y yt-dlp se actualiza aparte.
2. **Dentro de la web.** Descartado: las descargas compartirían proceso con las
   páginas y la imagen de la web tendría que incluir Python.

## Diseño

```
navegador ─► web /api/resolve ─► motor "ytdlp" ─► servicio ytdlp (red interna)
                                                     └─ yt-dlp --dump-single-json
navegador ◄── archivo ── Caddy media.dominio/ytdlp/tunnel ◄── servicio ytdlp ◄── TikTok
```

- **Servicio** `services/ytdlp/`: un servidor HTTP pequeño en Bun (el runtime
  del proyecto) que ejecuta el binario de yt-dlp. La versión de yt-dlp queda
  fijada en la imagen y se sube a mano (ver infra/README). **(mi decisión)**
- **Misma API que Cobalt.** `POST /` con `Authorization: Api-Key …`, cuerpo
  `{ url }`, y respuestas `tunnel` o `error` con códigos `error.api.*`. Así la
  web reutiliza el adaptador de Cobalt con otra dirección y otra clave, y solo
  cambia el registro. **(mi decisión)**
- **Resolver:** yt-dlp con `--ignore-config --no-playlist --use-extractors
  TikTok,vm.tiktok --dump-single-json --no-download`. Se elige el mejor formato
  H.264 sin marca de agua; si no hay H.264, el mejor sin marca de agua. Nunca
  se usa un formato marcado como `watermark`. **(mi decisión: H.264 por
  compatibilidad, igual que con Cobalt)**
- **Solo TikTok.** El servicio acepta únicamente `https` en los dominios de
  TikTok del registro; cualquier otro enlace responde
  `error.api.link.unsupported` sin llamar a yt-dlp.
- **Túnel:** guarda en memoria un identificador aleatorio de 128 bits con la URL
  del formato, sus cabeceras y sus cookies, y lo descarta a los 10 minutos.
  `GET /tunnel?id=` descarga esa URL con esas cabeceras y la retransmite con
  `Content-Disposition: attachment`. El túnel nunca acepta una URL del cliente,
  solo identificadores que él mismo creó.
- **Límites:** 20 s para resolver, como Cobalt. Como mucho 4 procesos de yt-dlp
  a la vez; los demás esperan su turno. **(mi decisión)**
- **Errores:** enlace no admitido → `error.api.link.unsupported`; vídeo privado
  o eliminado → `error.api.content.video.unavailable`; cualquier otro fallo →
  `error.api.fetch.fail`. Ningún enlace se escribe en los registros.
- **Web:** nuevo `EngineId` `ytdlp`, configurado con `YTDLP_API_URL` y
  `YTDLP_API_KEY`. `tiktok-video` pasa a usarlo y vuelve a `live` solo tras
  pasar `check:tools` con tres enlaces reales. `tiktok-photo` sigue oculta.
- **Infra:** servicio `ytdlp` en `docker-compose.yml` sin puertos publicados.
  Caddy expone `/ytdlp/tunnel*` en el dominio de descargas. Se añade al
  `docker-compose.dev.yml` en `127.0.0.1:9100`.

## Pruebas

- Unitarias (`bun test`): elección de formato (sin marca de agua, prioridad
  H.264), lectura de las cookies de yt-dlp, rechazo de enlaces que no son de
  TikTok, caducidad de los túneles, mapeo de errores, y los límites de tiempo y
  concurrencia. yt-dlp se sustituye por un falso en estas pruebas.
- Real: `check:tools` con los tres videos de @tiktok contra la pila Docker local.

## A criterio de quien construye

- Instalar yt-dlp en la imagen (binario oficial o `pip` con la versión fijada).
- La forma interna del servidor y de los módulos de `services/ytdlp/`.
- El nombre del archivo descargado.
