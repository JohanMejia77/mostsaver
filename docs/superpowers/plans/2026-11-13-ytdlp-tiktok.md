# Adaptador yt-dlp para videos de TikTok — plan de implementación

> **Para quien ejecute:** SUB-SKILL REQUERIDA: superpowers:executing-plans (o
> superpowers:subagent-driven-development). Los pasos usan casillas (`- [ ]`).

**Objetivo:** volver a publicar "Descargar videos de TikTok" con un servicio
propio basado en yt-dlp, con la misma API que Cobalt.

**Arquitectura:** `services/ytdlp/` es un servidor Bun que ejecuta el binario
de yt-dlp, elige el mejor formato sin marca de agua, guarda un túnel en memoria
y retransmite el archivo. La web lo usa con el adaptador de Cobalt y otra
dirección y clave (motor `ytdlp`). Caddy publica solo `/ytdlp/tunnel` en el
dominio de descargas.

**Stack:** Bun 1.4, TypeScript, `bun test`, yt-dlp 2026.10.26 (fijado),
Docker Compose, Caddy.

**Spec:** `docs/superpowers/specs/2026-11-13-ytdlp-tiktok-design.md`

## Restricciones globales

- Nunca `--impersonate`, user agents propios, proxies ni otra forma de esquivar
  las protecciones de TikTok.
- El servicio solo acepta `https` en los dominios de TikTok, sin usuario ni
  puerto. Cualquier otro enlace responde `error.api.link.unsupported` sin
  ejecutar yt-dlp.
- yt-dlp siempre con `--ignore-config --no-playlist --no-cache-dir
  --use-extractors TikTok,vm.tiktok --dump-single-json --no-download`.
- El túnel solo acepta identificadores que creó el propio servicio (128 bits
  aleatorios, 10 minutos de vida), nunca una URL del cliente.
- Ningún enlace pegado ni URL de archivo se escribe en los registros.
- Resolver: 20 s como máximo. Como mucho 4 procesos de yt-dlp a la vez.
- Todo el código nuevo en Bun y TypeScript; pruebas con `bun test`.

## Foco de revisión

1. **Un enlace que no es de TikTok** enviado directamente al servicio (sin pasar
   por la web): se rechaza sin ejecutar yt-dlp. → Tarea 2.
2. **yt-dlp se cuelga:** el proceso se mata y la respuesta es
   `error.api.fetch.fail` a los 20 s. → Tarea 1.
3. **Más de 4 peticiones a la vez:** las demás esperan un hueco dentro de los
   20 s; si no lo hay, `error.api.rate_exceeded`. → Tarea 1.
4. **Túnel caducado o inventado:** 404 sin descargar nada. → Tarea 2.
5. **TikTok rechaza la descarga en el túnel** (cookies caducadas): 502, nunca un
   200 con una página HTML. → Tarea 2.

---

### Task 1: lógica del servicio

**Archivos:** `services/ytdlp/src/{hosts,formats,cookies,tunnels,slots,errors,ytdlp}.ts`
y sus pruebas en `services/ytdlp/src/*.test.ts`.

**Produce:**

```ts
isTikTokUrl(input: string): boolean
type YtdlpFormat = { format_id: string; url: string; ext?: string; vcodec?: string;
  height?: number; tbr?: number; format_note?: string;
  http_headers?: Record<string, string>; cookies?: string }
pickFormat(formats: YtdlpFormat[]): YtdlpFormat | null
cookieHeader(raw: string | undefined): string
createTunnelStore(o: { ttlMs: number; now?: () => number }):
  { put(e: TunnelEntry): string; get(id: string): TunnelEntry | undefined }
type TunnelEntry = { url: string; headers: Record<string, string>; filename: string; ext: string }
createSlots(max: number): { acquire(timeoutMs: number): Promise<(() => void) | null> }
errorCodeFor(stderr: string): string
runYtdlp(url: string, o: { bin: string; timeoutMs: number }):
  Promise<{ ok: true; info: { id: string; formats: YtdlpFormat[] } } | { ok: false; stderr: string }>
```

Reglas: `pickFormat` descarta los formatos sin video (`vcodec` `none`), los que
llevan `watermark` en `format_note` y el `format_id` `download`; prefiere
`vcodec` que empiece por `h264` o `avc`; desempata por `height` y después por
`tbr`. `cookieHeader` convierte la cadena de yt-dlp
(`ttwid=…; Domain=…; Path=/; …`) en `name=value; name=value`, sin los atributos
(`Domain`, `Path`, `Expires`, `Max-Age`, `Secure`, `HttpOnly`, `SameSite`).
`errorCodeFor`: `Unsupported URL` → `error.api.link.unsupported`; `private`,
`unavailable`, `not available`, `removed` o `status code 10204` →
`error.api.content.video.unavailable`; el resto → `error.api.fetch.fail`.
`isTikTokUrl` usa los mismos dominios que el registro de la web.

- [ ] **Paso 1: pruebas que fallan**

```ts
test("isTikTokUrl acepta solo TikTok por https", () => { /* www.tiktok.com/@u/video/1 y vm.tiktok.com/x → true;
  http://, tiktok.com.evil.com, tiktok.com@evil.com, :8443, x.com/u/status/1 → false */ })
test("los dominios coinciden con el registro de la web", () => { /* import NETWORKS de src/lib/tools/registry */ })
test("pickFormat: sin marca de agua, prefiere H.264 y la mayor altura", () => {})
test("pickFormat: sin video utilizable → null", () => {})
test("cookieHeader quita los atributos", () => {
  expect(cookieHeader("ttwid=a; Domain=.tiktok.com; Path=/; Expires=Fri, 1 Jan 2027; tt_chain_token=b; Domain=.tiktok.com; Path=/"))
    .toBe("ttwid=a; tt_chain_token=b") })
test("túnel: ids de 22+ caracteres distintos y caducan a los 10 minutos", () => {})
test("slots: el quinto espera; si nadie libera, null al agotar el tiempo", async () => {})
test.each([["ERROR: Unsupported URL: …", "error.api.link.unsupported"],
  ["ERROR: [TikTok] 1: Video not available", "error.api.content.video.unavailable"],
  ["ERROR: something else", "error.api.fetch.fail"]])("errorCodeFor(%s)", () => {})
test("runYtdlp mata el proceso que se cuelga", async () => { /* bin = script que duerme; timeoutMs 200 */ })
```

- [ ] **Paso 2:** `bun test services/ytdlp` → falla.
- [ ] **Paso 3:** implementar.
- [ ] **Paso 4:** `bun test services/ytdlp` → pasa.
- [ ] **Paso 5:** commit `feat(ytdlp): add format, cookie, tunnel and process helpers`.

### Task 2: servidor HTTP del servicio

**Archivos:** `services/ytdlp/src/app.ts`, `services/ytdlp/src/main.ts`,
`services/ytdlp/src/app.test.ts`, `services/ytdlp/package.json`.

**Consume:** Task 1. **Produce:**

```ts
createApp(deps: { apiKey: string; publicUrl: string;
  resolve: (url: string) => ReturnType<typeof runYtdlp>;
  store: ReturnType<typeof createTunnelStore>; slots: ReturnType<typeof createSlots>;
  fetch?: typeof fetch; resolveTimeoutMs?: number }): { fetch(req: Request): Promise<Response> }
```

Rutas:
- `POST /`: exige `Authorization: Api-Key <clave>` (si no, 401 con
  `error.api.auth.key.invalid`). Cuerpo `{ url }`. Enlace que no es de TikTok →
  400 `error.api.link.unsupported` sin llamar a `resolve`. Pide un hueco
  (`slots.acquire(20 s)`); sin hueco → 429 `error.api.rate_exceeded`. Error de
  yt-dlp → 400 con `errorCodeFor`. Sin formato → 400 `error.api.fetch.empty`.
  Si todo va bien → 200
  `{ status: "tunnel", url: "<publicUrl>ytdlp/tunnel?id=<id>", filename: "tiktok-<videoId>.<ext>" }`.
- `GET /tunnel?id=`: id desconocido o caducado → 404. Descarga la URL guardada
  con sus cabeceras más `Cookie`. Si TikTok no responde 2xx → 502. Si responde,
  retransmite el cuerpo con `Content-Type`, `Content-Length` (si lo hay),
  `Content-Disposition: attachment; filename="…"` y `Cache-Control: no-store`.
- `GET /health` → 200 `ok`.
- Cualquier otra ruta → 404.

`main.ts` lee `YTDLP_API_KEY`, `PUBLIC_URL` (con barra final), `YTDLP_BIN`
(por defecto `yt-dlp`) y `PORT` (9100), y arranca `Bun.serve`.

- [ ] **Paso 1: pruebas que fallan** (con `resolve` y `fetch` falsos):
  sin clave → 401; enlace de X → 400 unsupported y `resolve` sin llamar;
  éxito → URL del túnel bajo `publicUrl`; el túnel envía `Cookie` y las
  cabeceras guardadas y responde `attachment`; id inventado → 404; id caducado
  → 404; TikTok 403 → 502; `resolve` lento → `error.api.fetch.fail`; sin hueco
  → 429 `error.api.rate_exceeded`.
- [ ] **Paso 2:** `bun test services/ytdlp` → falla.
- [ ] **Paso 3:** implementar.
- [ ] **Paso 4:** `bun test services/ytdlp` → pasa.
- [ ] **Paso 5:** commit `feat(ytdlp): add the HTTP service`.

### Task 3: la web usa el motor `ytdlp`

**Archivos:** `src/lib/tools/types.ts`, `src/lib/tools/registry.ts`,
`src/lib/engines/index.ts`, `src/lib/engines/engines.test.ts`,
`src/lib/tools/registry.test.ts`, `package.json` (script `test` incluye
`services`).

- `EngineId` añade `"ytdlp"`. `getEngines`: con `MEDIA_ENGINE=mock`, también
  el mock; si no, `createCobaltEngine({ apiUrl: YTDLP_API_URL, apiKey:
  YTDLP_API_KEY })` cuando ambas existen, o `engine_down`.
- `tiktok-video` pasa a `engine: "ytdlp"` (sigue `hidden` hasta la Task 5).

- [ ] **Paso 1: pruebas que fallan:** `getEngines` con `YTDLP_*` llama a esa
  URL con esa clave (fetch falso); sin `YTDLP_*` → `engine_down`; el registro
  dice `engine: "ytdlp"` para `tiktok-video`.
- [ ] **Paso 2:** `bun test src/lib` → falla.
- [ ] **Paso 3:** implementar.
- [ ] **Paso 4:** `bun run test` → pasa.
- [ ] **Paso 5:** commit `feat: route TikTok videos to the yt-dlp engine`.

### Task 4: Docker, Caddy y guía

**Archivos:** `services/ytdlp/Dockerfile`, `services/ytdlp/.dockerignore`,
`infra/docker-compose.yml`, `infra/docker-compose.dev.yml`, `infra/Caddyfile`,
`infra/.env.example`, `infra/README.md`.

- Imagen sobre `oven/bun:1.4-slim` con `python3`, `ca-certificates` y el
  zipapp oficial de yt-dlp 2026.10.26, descargado con `ADD --checksum=sha256:…`
  (el valor de `SHA2-256SUMS` de esa versión). Usuario sin privilegios.
- Compose: servicio `ytdlp` sin puertos, `read_only` con `tmpfs: /tmp`,
  `YTDLP_API_KEY` y `PUBLIC_URL: ${MEDIA_URL}`, healthcheck a `/health`. La web
  recibe `YTDLP_API_URL: http://ytdlp:9100/` y `YTDLP_API_KEY`.
- Caddy, en el dominio de descargas: solo `GET /ytdlp/tunnel` pasa al servicio
  (quitando el prefijo `/ytdlp`); el resto sigue en 404.
- Dev: `ytdlp` en `127.0.0.1:9100`.
- README: la clave nueva, cómo subir la versión de yt-dlp (versión, checksum,
  `docker compose up -d --build ytdlp`) y la tabla de herramientas ocultas.

- [ ] **Paso 1:** escribir los archivos.
- [ ] **Paso 2:** verificar con `docker compose up -d --build`. Comprobar que
  `POST https://media…/ytdlp/` da 404 desde fuera, que un enlace de TikTok
  resuelto por la web devuelve un túnel `…/ytdlp/tunnel?id=…` y que el archivo
  baja como `video/mp4`.
- [ ] **Paso 3:** commit `feat(ytdlp): add docker image, compose service and Caddy route`.

### Task 5: enlaces reales y publicación

- Los tres videos de @tiktok de `infra/README.md` pasan a
  `scripts/check-links.json` con la clave `tiktok-video`.
- `tiktok-video` pasa a `live` **solo si** `check:tools` da 3/3 contra la pila
  Docker. Si no, sigue `hidden` y se anota el motivo.
- La portada solo dibuja piezas de herramientas activas: el `POOL` del collage
  se mueve a `src/lib/site/collage.ts` y cada pieza indica su `ToolId` (el
  audio y las fotos de TikTok dependen de `tiktok-photo`, que sigue oculta).
  Prueba: con `tiktok-video` activa y `tiktok-photo` oculta, ninguna pieza de
  TikTok es de audio ni de fotos.
- Se actualizan las pruebas que daban por oculto `tiktok-video`. TikTok queda
  con una sola herramienta, así que `/es/tiktok` redirige a ella.

- [ ] **Paso 1:** prueba del collage → falla; implementar → pasa.
- [ ] **Paso 2:** `check:tools` contra la pila → 3/3 en `tiktok-video`.
- [ ] **Paso 3:** `live`, pruebas actualizadas; `bun run test`,
  `bun run test:e2e`, `bun run lint` y `bun run build` en verde.
- [ ] **Paso 4:** revisión final de la rama por un revisor independiente y
  corrección de lo importante.
- [ ] **Paso 5:** commit `feat: publish the TikTok video tool on yt-dlp`.
