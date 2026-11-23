# MostSaver · Fase 1 (web + Cobalt) — plan de implementación

> **Para quien ejecute:** SUB-SKILL REQUERIDA: usa
> superpowers:subagent-driven-development o superpowers:executing-plans para
> implementar este plan tarea a tarea. Los pasos usan casillas (`- [ ]`).

**Objetivo:** un sitio Next.js en español e inglés con seis herramientas de
descarga funcionando contra Cobalt, empaquetado con Docker Compose y listo para
publicarse en un VPS.

**Arquitectura:** un registro único de redes y herramientas genera rutas,
navegación, sitemap y `hreflang`. Las páginas son estáticas; la única lógica de
cliente es el descargador, que llama a `/api/resolve`. Esa ruta valida el
enlace y delega en un `MediaEngine` (Cobalt en producción, `mock` en pruebas).
Los archivos se descargan directamente de los túneles de Cobalt.

**Stack:** Bun 1.4, Next.js 16.4 (App Router, `output: 'standalone'`),
TypeScript, Tailwind, shadcn/ui, `bun test`, Playwright, Docker Compose, Caddy,
Cobalt 11.

**Spec:** `docs/superpowers/specs/2026-11-12-mostsaver-design.md`

## Restricciones globales

- Bun para instalar, ejecutar scripts y pruebas. Nada de `npm`/`pnpm`/`yarn`.
- Antes de usar una API de Next.js, Tailwind o shadcn, consultar la
  documentación actual con `npx ctx7@latest` (máximo 3 comandos por duda).
- Skills a cargar: `design-taste-frontend`, `modern-web-guidance` y
  `vercel-react-best-practices` antes de escribir interfaz (tareas 7 a 9);
  `seo-geo` en la tarea 10; `seo-audit`, `web-perf` y `web-design-guidelines`
  en la tarea 14.
- Idiomas: `es` y `en`. Inglés por defecto y como `x-default`.
- Solo enlaces `https` cuyo dominio esté en la lista cerrada de su red.
- No se guarda ni se registra ningún enlace pegado.
- Componentes de servidor por defecto. Islas de cliente permitidas: el
  descargador y el campo de la landing. Sin scripts de terceros.
- Animación solo con CSS y respetando `prefers-reduced-motion`. Sin GSAP. Sin
  modo oscuro.
- Contraste AA en todo texto. Objetivos táctiles ≥ 44 px. Campo y botón
  principal visibles sin desplazarse en 375 × 667.
- Lighthouse móvil ≥ 95 en las cuatro categorías; LCP < 2,5 s, INP < 200 ms,
  CLS < 0,1.
- Los textos no prometen contenido privado ni calidades que no se entregan.
  Ningún texto se repite entre herramientas cambiando solo el nombre de la red.
- Una herramienta `hidden` no genera página ni aparece en landing o sitemap.
- Commits pequeños al final de cada tarea, en la rama `fase-1-web-cobalt`.

## Foco de revisión

Casos que el spec implica y que más probablemente afecten a una persona real.
Cada uno tiene su prueba en la tarea indicada.

1. Lo pegado no es un enlace limpio: texto de "compartir" con el enlace
   dentro, espacios, o sin `https://`. Se espera que funcione igual. → Tarea 3.
2. Dominios que imitan a una red (`tiktok.com.evil.com`,
   `https://tiktok.com@evil.com`, `http://`, IP, puerto). Se espera rechazo sin
   llamar al motor. → Tarea 3.
3. Cobalt tarda, está caído o responde algo que no es JSON. Se espera
   `engine_down` en un máximo de 20 s, nunca una página colgada. → Tarea 5.
4. La persona resuelve el enlace y pulsa "Descargar" minutos después, con el
   túnel caducado. Se espera que se vuelva a resolver solo. → Tareas 8 y 12.
5. Doble toque en "Descargar" o segundo envío mientras carga. Se espera una
   sola petición. → Tarea 8.

---

## Estructura de archivos

```
app/[lang]/layout.tsx                 layout raíz: <html lang>, fuente, cabecera, pie
app/[lang]/page.tsx                   landing
app/[lang]/[section]/page.tsx         página de red o página legal
app/[lang]/[section]/[tool]/page.tsx  plantilla de herramienta
app/[lang]/[section]/[tool]/opengraph-image.tsx
app/[lang]/opengraph-image.tsx
app/[lang]/not-found.tsx
app/api/resolve/route.ts              capa fina sobre lib/resolve
app/sitemap.ts · app/robots.ts · app/llms.txt/route.ts
app/globals.css                       tokens de DESIGN.md, vidrio, temas por red
proxy.ts                              redirección de idioma
lib/tools/{types,registry}.ts         redes, herramientas, páginas legales, rutas
lib/url/{extract,classify,pick-tool}.ts
lib/i18n/{config,pick-locale,get-dictionary}.ts · lib/i18n/dictionaries/{es,en}.json
lib/engines/{types,mock,cobalt,index}.ts
lib/resolve/{resolve-request,rate-limit}.ts
lib/downloader/reducer.ts
lib/seo/{site,alternates,jsonld,metadata}.ts
lib/theme/contrast.ts
components/site/{header,footer,language-switch,breadcrumbs,faq,tool-card}.tsx
components/downloader/{downloader,result-single,result-picker}.tsx
components/landing/universal-input.tsx
e2e/*.spec.ts · playwright.config.ts
scripts/check-tools.ts · scripts/check-links.json
Dockerfile · infra/{docker-compose.yml,docker-compose.dev.yml,Caddyfile,.env.example,keys.example.json,README.md}
```

Las pruebas unitarias viven junto a su archivo (`registry.test.ts`).

---

### Tarea 1: proyecto base

**Archivos:** todo el esqueleto de Next.js en la raíz; `next.config.ts`,
`package.json`, `.gitignore`, `CLAUDE.md`.

- [ ] **Paso 1:** crear la rama `fase-1-web-cobalt`.
- [ ] **Paso 2:** la carpeta no está vacía, así que generar el esqueleto en el
  scratchpad con `bun create next-app@latest mostsaver --yes` y copiarlo a la
  raíz sin `.git` ni `node_modules`, conservando `DESIGN.md`, `docs/`,
  `.agents/`, `.claude/` y `skills-lock.json`. Ejecutar `bun install`.
- [ ] **Paso 3:** consultar con ctx7 la instalación actual de shadcn en Next.js
  e inicializarlo con Bun. Ejecutar `bunx --bun skills add shadcn/ui`.
- [ ] **Paso 4:** en `next.config.ts`, `output: 'standalone'`.
- [ ] **Paso 5:** scripts en `package.json`: `"test": "bun test lib"`,
  `"test:e2e": "playwright test"`, `"check:tools": "bun scripts/check-tools.ts"`.
- [ ] **Paso 6:** `CLAUDE.md` con las restricciones globales de este plan y la
  ruta del spec.
- [ ] **Paso 7:** verificar. `bun run build` y `bun run lint` terminan sin
  errores.
- [ ] **Paso 8:** commit `chore: scaffold Next.js app with Bun and shadcn`.

### Tarea 2: registro de redes y herramientas

**Archivos:** `lib/tools/types.ts`, `lib/tools/registry.ts`,
`lib/tools/registry.test.ts`.

**Produce:**

```ts
type Locale = 'es' | 'en'
type NetworkId = 'tiktok' | 'facebook' | 'instagram' | 'x'
type ToolKind = 'video' | 'photo' | 'story'
type ToolId = 'tiktok-video' | 'tiktok-photo' | 'tiktok-story' | 'facebook-video'
  | 'facebook-story' | 'instagram-photo' | 'instagram-reel' | 'instagram-story' | 'x-video'
type EngineId = 'cobalt' | 'stories'
interface Network { id: NetworkId; name: string; hosts: string[]
  theme: { from: string; via?: string; to: string; ink: string } }
interface Tool { id: ToolId; network: NetworkId; kind: ToolKind; engine: EngineId
  status: 'live' | 'hidden'; slug: Record<Locale, string> }
interface LegalPage { id: 'terms' | 'privacy'; slug: Record<Locale, string> }

const LOCALES: readonly Locale[]; const NETWORKS: Network[]; const TOOLS: Tool[]
const LEGAL_PAGES: LegalPage[]
getTool(id: ToolId): Tool
liveTools(network?: NetworkId): Tool[]
networkHasHub(network: NetworkId): boolean        // 2 o más herramientas live
toolPath(locale: Locale, tool: Tool): string      // /es/tiktok/descargar-videos
networkPath(locale: Locale, network: NetworkId): string
legalPath(locale: Locale, page: LegalPage): string
findTool(locale: Locale, section: string, slug: string): Tool | undefined  // solo live
resolveSection(locale: Locale, section: string):
  | { type: 'network'; network: Network } | { type: 'legal'; page: LegalPage } | undefined
```

Slugs, motores y estados: tal cual las tablas de las secciones 3 y 6 del spec.
`instagram-reel` usa `descargar-reels` / `reels-downloader`. Estados iniciales:
las tres de historias `hidden`, las otras seis `live`. Dominios por red:
TikTok `tiktok.com` y subdominios `www`, `m`, `vm`, `vt`; Facebook
`facebook.com` con `www`, `m`, `web`, y `fb.watch`; Instagram `instagram.com`
con `www`; X `x.com`, `twitter.com` con `www`, `mobile`.

- [ ] **Paso 1: pruebas que fallan**

```ts
test('hay 9 herramientas y 6 live', () => {
  expect(TOOLS).toHaveLength(9); expect(liveTools()).toHaveLength(6) })
test('rutas localizadas', () => {
  expect(toolPath('es', getTool('tiktok-video'))).toBe('/es/tiktok/descargar-videos')
  expect(toolPath('en', getTool('instagram-reel'))).toBe('/en/instagram/reels-downloader') })
test('findTool ignora las ocultas', () => {
  expect(findTool('es', 'tiktok', 'descargar-fotos')?.id).toBe('tiktok-photo')
  expect(findTool('es', 'facebook', 'descargar-historias')).toBeUndefined() })
test('los slugs no chocan dentro de una red e idioma', () => { /* set por red+idioma */ })
test('hub solo con 2+ herramientas live', () => {
  expect(networkHasHub('tiktok')).toBe(true); expect(networkHasHub('x')).toBe(false)
  expect(networkHasHub('facebook')).toBe(false) })
test('resolveSection distingue red y legal', () => {
  expect(resolveSection('es', 'terminos')?.type).toBe('legal')
  expect(resolveSection('en', 'tiktok')?.type).toBe('network')
  expect(resolveSection('en', 'terminos')).toBeUndefined() })
```

- [ ] **Paso 2:** `bun test lib/tools` → falla (módulo inexistente).
- [ ] **Paso 3:** implementar tipos y registro.
- [ ] **Paso 4:** `bun test lib/tools` → pasa.
- [ ] **Paso 5:** commit `feat: add network and tool registry`.

### Tarea 3: enlaces — extraer, clasificar, elegir herramienta

**Archivos:** `lib/url/extract.ts`, `classify.ts`, `pick-tool.ts` y sus pruebas.

**Consume:** registro (tarea 2). **Produce:**

```ts
extractUrl(text: string): string | null
type Classification =
  | { ok: true; url: URL; network: NetworkId; kind: ToolKind | 'unknown' }
  | { ok: false }
classifyUrl(input: string): Classification
pickToolForUrl(c: Classification & { ok: true }): Tool | undefined   // solo live
```

`extractUrl` devuelve el primer enlace `http(s)` del texto; si no hay ninguno y
el texto empieza por un dominio conocido, le antepone `https://`.
`classifyUrl` exige protocolo `https`, sin usuario, sin puerto, y dominio
exactamente igual a uno de la lista de la red. Tipo por ruta: Instagram
`/stories/` historia, `/reel/` `/reels/` `/tv/` video, `/p/` desconocido;
TikTok `/photo/` foto, `/video/` video, enlaces cortos desconocido; Facebook
`/stories/` historia, resto video; X video. `pickToolForUrl`: el tipo decide;
con tipo desconocido, TikTok → `tiktok-video`, Instagram → `instagram-photo`.

- [ ] **Paso 1: pruebas que fallan**

```ts
test('extrae el enlace de un texto compartido', () => {
  expect(extractUrl('  Mira esto https://vm.tiktok.com/ZMabc/ 😂 ')).toBe('https://vm.tiktok.com/ZMabc/') })
test('añade https a un dominio conocido', () => {
  expect(extractUrl('www.instagram.com/p/Cabc/')).toBe('https://www.instagram.com/p/Cabc/') })
test('sin enlace devuelve null', () => { expect(extractUrl('hola')).toBeNull() })
test.each([
  ['https://www.tiktok.com/@u/video/1', 'tiktok', 'video'],
  ['https://www.tiktok.com/@u/photo/1', 'tiktok', 'photo'],
  ['https://vm.tiktok.com/ZMabc/', 'tiktok', 'unknown'],
  ['https://www.instagram.com/reel/Cabc/', 'instagram', 'video'],
  ['https://www.instagram.com/p/Cabc/', 'instagram', 'unknown'],
  ['https://www.instagram.com/stories/user/123/', 'instagram', 'story'],
  ['https://fb.watch/abc/', 'facebook', 'video'],
  ['https://x.com/u/status/1', 'x', 'video'],
  ['https://twitter.com/u/status/1', 'x', 'video'],
])('clasifica %s', (u, network, kind) => {
  expect(classifyUrl(u)).toMatchObject({ ok: true, network, kind }) })
test.each([
  'http://www.tiktok.com/@u/video/1', 'https://tiktok.com.evil.com/x',
  'https://tiktok.com@evil.com/x', 'https://www.tiktok.com:8443/x',
  'https://127.0.0.1/x', 'https://evil.com/?u=tiktok.com', 'ftp://tiktok.com/x',
  'javascript:alert(1)', '',
])('rechaza %s', (u) => { expect(classifyUrl(u).ok).toBe(false) })
test('elige herramienta', () => { /* photo→tiktok-photo, /p/→instagram-photo,
  historia de instagram → undefined mientras esté oculta */ })
```

- [ ] **Paso 2:** `bun test lib/url` → falla.
- [ ] **Paso 3:** implementar con la API `URL`, sin expresiones regulares para
  el dominio.
- [ ] **Paso 4:** `bun test lib/url` → pasa.
- [ ] **Paso 5:** commit `feat: add url extraction and classification`.

### Tarea 4: idiomas

**Archivos:** `lib/i18n/config.ts`, `pick-locale.ts`, `get-dictionary.ts`,
`dictionaries/es.json`, `dictionaries/en.json`, `proxy.ts`, pruebas.

**Produce:**

```ts
const DEFAULT_LOCALE: Locale = 'en'
isLocale(v: string): v is Locale
pickLocale(acceptLanguage: string | null): Locale
getDictionary(locale: Locale): Promise<Dictionary>
type Dictionary = typeof import('./dictionaries/en.json')
```

Claves de primer nivel del diccionario: `site`, `landing`, `networks`
(por `NetworkId`), `tools` (por `ToolId`), `downloader`, `common`, `legal`,
`footer`. Cada entrada de `tools`:
`{ shortName, cardBlurb, metaTitle, metaDescription, h1, lead, steps: [3],
supports: string[], limits: string[], faq: { q, a }[] }`.
`downloader.errors` tiene una clave por cada código de error de la tarea 5.

`proxy.ts`: si la ruta no empieza por un idioma, redirige a
`/${pickLocale(...)}${ruta}`. No toca `/api`, `/_next`, `sitemap.xml`,
`robots.txt`, `llms.txt` ni archivos con extensión. Comprobar con ctx7 si
`next/root-params` es estable en 16.4; si no lo es, pasar `lang` por `params`.

- [ ] **Paso 1: pruebas que fallan**

```ts
test.each([['es-MX,es;q=0.9,en;q=0.8', 'es'], ['en-US,en;q=0.9', 'en'],
  ['fr-FR,fr;q=0.9', 'en'], ['fr;q=0.9,es;q=0.5', 'es'], [null, 'en'], ['*', 'en']])
  ('pickLocale(%s)', (h, l) => { expect(pickLocale(h)).toBe(l) })
test('es y en tienen exactamente las mismas claves', () => { /* comparación recursiva */ })
test('cada herramienta tiene contenido completo en ambos idiomas', () => {
  // por cada ToolId y Locale: steps.length === 3, faq.length >= 4,
  // metaTitle.length <= 60, metaDescription.length entre 120 y 160
})
test('ningún lead ni respuesta de FAQ se repite entre herramientas del mismo idioma', () => {})
test('hay un mensaje por cada código de error', () => {})
```

- [ ] **Paso 2:** `bun test lib/i18n` → falla.
- [ ] **Paso 3:** implementar y redactar los textos de las nueve herramientas
  en ambos idiomas, con la búsqueda principal en `metaTitle` y `h1`.
- [ ] **Paso 4:** `bun test lib/i18n` → pasa.
- [ ] **Paso 5:** commit `feat: add i18n dictionaries and locale redirect`.

### Tarea 5: motores

**Archivos:** `lib/engines/types.ts`, `mock.ts`, `cobalt.ts`, `index.ts`,
pruebas.

**Produce:**

```ts
type MediaType = 'video' | 'photo' | 'gif' | 'audio'
type MediaFile = { url: string; filename: string; type: MediaType }
type PickerItem = { type: 'video' | 'photo' | 'gif'; url: string; thumb?: string }
type ResolveErrorCode = 'invalid_url' | 'wrong_network' | 'private_or_gone'
  | 'rate_limited' | 'engine_down' | 'tool_disabled' | 'unsupported'
type ResolveResult =
  | { status: 'single'; file: MediaFile; suggestedTool?: ToolId }
  | { status: 'picker'; items: PickerItem[]; audio?: MediaFile; suggestedTool?: ToolId }
  | { status: 'error'; code: ResolveErrorCode; suggestedTool?: ToolId }
interface MediaEngine { resolve(input: { url: URL; tool: Tool }): Promise<ResolveResult> }
createCobaltEngine(cfg: { apiUrl: string; apiKey: string; fetch?: typeof fetch; timeoutMs?: number }): MediaEngine
createMockEngine(): MediaEngine
getEngines(env: Record<string, string | undefined>): Record<EngineId, MediaEngine>
```

Cobalt: `POST apiUrl` con `Accept` y `Content-Type` JSON y
`Authorization: Api-Key <clave>`. Cuerpo:
`{ url, alwaysProxy: true, filenameStyle: 'basic', videoQuality: 'max', tiktokFullAudio: true }`.
`timeoutMs` por defecto 20000. Mapeo de la respuesta: `tunnel` y `redirect` →
`single` (tipo según la extensión de `filename`); `picker` → `picker`, con
`audio` si viene. Errores por prefijo del código: `error.api.content.` →
`private_or_gone`; `error.api.link.` y `error.api.service.` → `unsupported`;
`error.api.rate_exceeded` y `error.api.fetch.rate` → `rate_limited`; cualquier
otro, fallo de red, tiempo agotado, estado HTTP inesperado o cuerpo que no es
JSON → `engine_down`.

Mock: según el texto del enlace. Contiene `picker` → tres fotos con audio;
`private` → `private_or_gone`; `down` → `engine_down`; resto → un video con URL
`https://media.invalid/tunnel?id=mock`.

`getEngines`: con `MEDIA_ENGINE=mock` ambos motores son el mock. Si no, `cobalt`
usa `COBALT_API_URL` y `COBALT_API_KEY`, y `stories` devuelve siempre
`unsupported` (llega en la fase 3).

- [ ] **Paso 1: pruebas que fallan** (con un `fetch` falso inyectado)

```ts
test('envía cabeceras y cuerpo correctos', async () => { /* Authorization: 'Api-Key k',
  body.alwaysProxy === true, body.tiktokFullAudio === true */ })
test('tunnel → single', async () => { /* filename 'a.mp4' → type 'video' */ })
test('picker con audio → picker + audio', async () => {})
test.each([['error.api.content.post.private', 'private_or_gone'],
  ['error.api.link.unsupported', 'unsupported'], ['error.api.rate_exceeded', 'rate_limited'],
  ['error.api.fetch.fail', 'engine_down'], ['error.api.auth.jwt.missing', 'engine_down']])
  ('%s → %s', async (code, expected) => {})
test('fetch que rechaza → engine_down', async () => {})
test('respuesta HTML 502 → engine_down', async () => {})
test('tiempo agotado → engine_down', async () => { /* timeoutMs: 10 con fetch que nunca resuelve */ })
```

- [ ] **Paso 2:** `bun test lib/engines` → falla.
- [ ] **Paso 3:** implementar.
- [ ] **Paso 4:** `bun test lib/engines` → pasa.
- [ ] **Paso 5:** commit `feat: add media engine interface with cobalt and mock adapters`.

### Tarea 6: `/api/resolve`

**Archivos:** `lib/resolve/rate-limit.ts`, `lib/resolve/resolve-request.ts`,
`app/api/resolve/route.ts`, pruebas.

**Consume:** tareas 2, 3 y 5. **Produce:**

```ts
createRateLimiter(o: { limit: number; windowMs: number; now?: () => number }):
  { check(key: string): { allowed: boolean; retryAfterSec: number } }
parseDisabledTools(value: string | undefined): Set<ToolId>
resolveRequest(body: unknown, deps: { engines: Record<EngineId, MediaEngine>;
  disabledTools: ReadonlySet<ToolId> }): Promise<{ http: number; result: ResolveResult }>
```

Orden en `resolveRequest`: cuerpo `{ url: string, tool: ToolId }` mal formado o
herramienta inexistente u oculta → `unsupported`; herramienta en
`disabledTools` → `tool_disabled`; `extractUrl` + `classifyUrl` fallan →
`invalid_url`; red distinta → `wrong_network` con `suggestedTool` de
`pickToolForUrl`; enlace de historia en herramienta que no es de historias →
se usa la herramienta de historias de esa red si está `live` y no apagada, si
no `unsupported`; después se llama al motor. Si el resultado es de otro tipo
que la herramienta (todo fotos en una de video, o un video en una de fotos) y
existe una herramienta `live` de ese tipo en la red, se añade `suggestedTool`.

HTTP: 200 éxito; 422 `invalid_url`, `wrong_network`, `unsupported`,
`private_or_gone`; 429 `rate_limited`; 503 `engine_down`, `tool_disabled`.

Ruta: límite de 20 peticiones por minuto por IP (primer valor de
`x-forwarded-for`), `DISABLED_TOOLS` leído en cada petición, respuesta con
`Cache-Control: no-store`, y ningún `console.log` del enlace.

- [ ] **Paso 1: pruebas que fallan**

```ts
test('limita a N por ventana y se recupera', () => { /* limit 2, reloj falso */ })
test('herramienta oculta → 422 unsupported', async () => {})
test('herramienta apagada → 503 tool_disabled', async () => {})
test('enlace inválido → 422 invalid_url sin llamar al motor', async () => { /* espía */ })
test('enlace de instagram en tiktok-video → wrong_network + suggestedTool instagram-photo', async () => {})
test('fotos en tiktok-video → 200 con suggestedTool tiktok-photo', async () => {})
test('historia de instagram con la herramienta oculta → 422 unsupported', async () => {})
test('texto compartido con enlace dentro → 200', async () => {})
```

- [ ] **Paso 2:** `bun test lib/resolve` → falla.
- [ ] **Paso 3:** implementar núcleo y ruta.
- [ ] **Paso 4:** `bun test lib/resolve` → pasa; con `MEDIA_ENGINE=mock bun dev`,
  `curl -X POST localhost:3000/api/resolve` con un enlace de TikTok devuelve
  `status: single`.
- [ ] **Paso 5:** commit `feat: add resolve endpoint with validation and rate limit`.

### Tarea 7: sistema visual y armazón

**Archivos:** `app/globals.css`, `app/[lang]/layout.tsx`,
`components/site/{header,footer,language-switch}.tsx`, `lib/theme/contrast.ts`
y su prueba. Se eliminan `app/layout.tsx` y `app/page.tsx` del esqueleto.

Cargar antes las skills `design-taste-frontend`, `modern-web-guidance` y
`vercel-react-best-practices`.

- Tokens de `DESIGN.md` como variables de tema de Tailwind (colores, radios,
  espaciado, escala tipográfica). Plus Jakarta Sans con `next/font`, variable,
  subconjunto `latin`.
- Utilidades `glass-1` y `glass-2` según los niveles 1 y 2 de `DESIGN.md`.
  Fondo "Twilight Mist" con degradados CSS estáticos.
- Variables de acento `--accent-from`, `--accent-via`, `--accent-to`,
  `--accent-ink`. Por defecto, la paleta Aurora de `DESIGN.md`. Las páginas de
  herramienta las sobrescriben con un `style` generado desde `Network.theme`.
- `LanguageSwitch` es un enlace a la misma página en el otro idioma; recibe la
  ruta alternativa ya calculada.
- Layout: `generateStaticParams` con los dos idiomas, `<html lang>`, enlace
  "saltar al contenido", cabecera y pie con términos, privacidad y aviso de no
  afiliación.

**Produce:** `contrastRatio(hexA: string, hexB: string): number`.

- [ ] **Paso 1: prueba que falla**

```ts
test('contraste de referencia', () => {
  expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0) })
test.each(NETWORKS)('el texto del botón de $id cumple AA sobre todo el degradado', (n) => {
  for (const stop of [n.theme.from, n.theme.via, n.theme.to].filter(Boolean))
    expect(contrastRatio(n.theme.ink, stop!)).toBeGreaterThanOrEqual(4.5) })
```

- [ ] **Paso 2:** `bun test lib/theme` → falla.
- [ ] **Paso 3:** implementar; ajustar los tonos de `Network.theme` hasta que la
  prueba pase (el spec deja los tonos exactos a criterio de quien construye).
- [ ] **Paso 4:** `bun test lib/theme` → pasa; `bun run build` sin errores.
- [ ] **Paso 5:** commit `feat: add design tokens, glass surfaces and site shell`.

### Tarea 8: descargador

**Archivos:** `lib/downloader/reducer.ts` y prueba;
`components/downloader/{downloader,result-single,result-picker}.tsx`.

**Produce:**

```ts
type DownloaderState =
  | { phase: 'idle' } | { phase: 'loading'; url: string }
  | { phase: 'single'; file: MediaFile; resolvedAt: number; url: string; suggestedTool?: ToolId }
  | { phase: 'picker'; items: PickerItem[]; audio?: MediaFile; selected: number[]
      resolvedAt: number; url: string; suggestedTool?: ToolId }
  | { phase: 'error'; code: ResolveErrorCode; suggestedTool?: ToolId }
type DownloaderAction =
  | { type: 'submit'; url: string } | { type: 'resolved'; result: ResolveResult; at: number }
  | { type: 'failed' } | { type: 'toggle'; index: number } | { type: 'selectAll' } | { type: 'reset' }
reducer(state: DownloaderState, action: DownloaderAction): DownloaderState
const STALE_AFTER_MS = 480_000
isStale(state: DownloaderState, now: number): boolean
<Downloader toolId={ToolId} locale={Locale} labels={Dictionary['downloader']} toolLinks={Record<ToolId, {href, name}>} />
```

Comportamiento del componente: campo con `inputmode="url"` y botón "Pegar"
(`navigator.clipboard.readText`, oculto si no existe la API); envío a
`/api/resolve`; resultados y errores anunciados con `aria-live`; un enlace de
descarga por archivo; en `picker`, casillas, "Seleccionar todo", "Descargar
seleccionadas" y, si hay audio, "Descargar audio (MP3)"; nota con enlace cuando
viene `suggestedTool`. Al pulsar una descarga con el resultado caducado
(`isStale`), se vuelve a resolver el mismo enlace antes de descargar. Al
montar, si existe `sessionStorage['mostsaver:pending-url']`, se usa y se borra.
El mecanismo de descarga múltiple se decide probando en Safari de iOS y Chrome
de Android (spec, sección 13).

- [ ] **Paso 1: pruebas que fallan**

```ts
test('submit pasa a loading', () => {})
test('submit mientras carga se ignora', () => { /* mismo objeto de estado */ })
test('resolved single/picker/error', () => { /* picker empieza con todo seleccionado */ })
test('failed → error engine_down', () => {})
test('toggle y selectAll', () => {})
test('caduca a los 8 minutos', () => {
  const s = reducer(loading, { type: 'resolved', result: single, at: 0 })
  expect(isStale(s, 479_999)).toBe(false); expect(isStale(s, 480_000)).toBe(true) })
```

- [ ] **Paso 2:** `bun test lib/downloader` → falla.
- [ ] **Paso 3:** implementar reductor y componentes.
- [ ] **Paso 4:** `bun test lib/downloader` → pasa.
- [ ] **Paso 5:** commit `feat: add downloader island`.

### Tarea 9: páginas

**Archivos:** `app/[lang]/page.tsx`, `app/[lang]/[section]/page.tsx`,
`app/[lang]/[section]/[tool]/page.tsx`, `app/[lang]/not-found.tsx`,
`components/site/{breadcrumbs,faq,tool-card}.tsx`,
`components/landing/universal-input.tsx`, `next.config.ts`.

- Todas con `generateStaticParams` desde el registro y `dynamicParams = false`.
- **Herramienta:** el orden del boceto del spec (sección 7). Migas de pan, H1,
  entradilla, descargador, tres pasos, "qué admite y qué no", otras
  herramientas de la red, preguntas frecuentes con `<details>`, otras redes.
- **Sección:** red con hub → lista de sus herramientas `live`; página legal →
  su texto, con el correo de contacto tomado de `NEXT_PUBLIC_LEGAL_EMAIL`. Si
  la variable no está, el párrafo de contacto no se muestra y
  `infra/README.md` lo lista como pendiente antes de publicar. Las redes sin
  hub se redirigen a su única herramienta desde
  `redirects()` de `next.config.ts`, generado con el registro (307, porque
  cambiará cuando salgan más herramientas).
- **Landing:** H1, campo universal, herramientas `live` agrupadas por red en el
  orden TikTok, Instagram, Facebook, X, y preguntas frecuentes.
- **Campo universal:** `extractUrl` → `classifyUrl` → `pickToolForUrl`; guarda
  el enlace en `sessionStorage['mostsaver:pending-url']` y navega a la
  herramienta. Si no reconoce el enlace, muestra el error `invalid_url`.

- [ ] **Paso 1:** implementar las páginas.
- [ ] **Paso 2:** verificar. `bun run build` lista como estáticas 2 landings,
  12 herramientas, 4 hubs (TikTok e Instagram) y 4 legales. Con
  `MEDIA_ENGINE=mock bun run start`, revisar en el navegador a 375 × 667 la
  landing y una herramienta de cada red, en ambos idiomas.
- [ ] **Paso 3:** commit `feat: add landing, network hubs, tool and legal pages`.

(La cobertura automática de estas páginas es la prueba de extremo a extremo de
la tarea 11.)

### Tarea 10: SEO

**Archivos:** `lib/seo/{site,alternates,jsonld,metadata}.ts` y pruebas,
`app/sitemap.ts`, `app/robots.ts`, `app/llms.txt/route.ts`, los dos
`opengraph-image.tsx`. Cargar la skill `seo-geo`.

**Produce:**

```ts
siteUrl(): string            // NEXT_PUBLIC_SITE_URL sin barra final; por defecto http://localhost:3000
alternatesFor(paths: Record<Locale, string>, current: Locale):
  { canonical: string; languages: { es: string; en: string; 'x-default': string } }
webApplicationLd(i: { name: string; description: string; url: string; locale: Locale }): object
faqLd(faq: { q: string; a: string }[]): object
breadcrumbLd(items: { name: string; url: string }[]): object
toolMetadata(locale: Locale, tool: Tool, dict: Dictionary): Metadata
```

`WebApplication` con `applicationCategory: 'MultimediaApplication'`,
`operatingSystem: 'Any'` y oferta de precio 0. JSON-LD serializado escapando
`<` como `<`. Sitemap: landing, hubs, herramientas `live` y legales, cada
entrada con sus alternativas `es`, `en` y `x-default`. `robots.txt` permite
todo salvo `/api/` y enlaza el sitemap. `llms.txt`: qué es el sitio y la lista
de herramientas `live` con su URL en ambos idiomas. Imágenes Open Graph de
1200 × 630 generadas con `next/og` en el color de la red.

- [ ] **Paso 1: pruebas que fallan**

```ts
test('x-default apunta al inglés y canonical al idioma actual', () => {
  const a = alternatesFor({ es: '/es/x/descargar-videos', en: '/en/x/video-downloader' }, 'es')
  expect(a.canonical).toEndWith('/es/x/descargar-videos')
  expect(a.languages['x-default']).toEndWith('/en/x/video-downloader') })
test('faqLd genera FAQPage con una Question por entrada', () => {})
test('breadcrumbLd numera posiciones desde 1', () => {})
test('el sitemap no incluye herramientas ocultas ni redes sin hub', () => {
  // ninguna URL contiene 'historias' ni 'story'; no está /es/x ni /es/facebook
  // todas las entradas tienen alternates.languages con es, en y x-default
})
test('toolMetadata usa metaTitle y metaDescription del diccionario', () => {})
```

- [ ] **Paso 2:** `bun test lib/seo` → falla.
- [ ] **Paso 3:** implementar y conectar `generateMetadata` y los JSON-LD en las
  páginas de la tarea 9.
- [ ] **Paso 4:** `bun test lib/seo` → pasa; `bun run build` sin errores.
- [ ] **Paso 5:** commit `feat: add metadata, structured data, sitemap and llms.txt`.

### Tarea 11: prueba de extremo a extremo en móvil

**Archivos:** `playwright.config.ts`, `e2e/site.spec.ts`,
`e2e/downloader.spec.ts`.

Configuración: solo Chromium, viewport 375 × 667, `isMobile` y `hasTouch`;
`webServer` con `MEDIA_ENGINE=mock bun run build && bun run start` en el
puerto 3100. Instalar el navegador con `bunx playwright install chromium`.

- [ ] **Paso 1: pruebas**

```ts
// site.spec.ts
test('/ redirige según Accept-Language', async () => { /* es-ES → /es ; fr → /en */ })
test('la landing enlaza las 6 herramientas live y ninguna de historias', async () => {})
test('una herramienta oculta da 404', async () => { /* /es/facebook/descargar-historias */ })
test('/es/x redirige a /es/x/descargar-videos', async () => {})
test('cabecera SEO de una herramienta', async () => {
  // <html lang="es">, canonical, hreflang es/en/x-default,
  // JSON-LD que se puede parsear y contiene FAQPage, WebApplication y BreadcrumbList
})
test('el cambio de idioma lleva a la misma herramienta en inglés', async () => {})
// downloader.spec.ts
test('campo y botón visibles sin desplazarse', async () => {
  // boundingBox().y + height <= 667 para ambos; altura de cada uno >= 44 })
test('enlace normal → aparece un enlace de descarga', async () => {})
test('enlace "picker" → 3 elementos, seleccionar todo y botón de audio', async () => {})
test('enlace de otra red → error con enlace a la herramienta correcta', async () => {})
test('enlace "private" → mensaje de contenido privado o eliminado', async () => {})
test('doble toque en Descargar hace una sola petición', async () => { /* contar requests */ })
test('la landing lleva el enlace pegado a su herramienta y lo resuelve', async () => {})
```

- [ ] **Paso 2:** `bun run test:e2e` → todo pasa. Corregir lo que falle en las
  tareas 7 a 10.
- [ ] **Paso 3:** commit `test: add mobile end-to-end coverage`.

### Tarea 12: Docker y despliegue

**Archivos:** `Dockerfile`, `.dockerignore`, `infra/docker-compose.yml`,
`infra/docker-compose.dev.yml`, `infra/Caddyfile`, `infra/.env.example`,
`infra/keys.example.json`, `infra/README.md`, `scripts/check-tools.ts`,
`scripts/check-links.json`.

- **`Dockerfile`:** varias etapas sobre `oven/bun`. `NEXT_PUBLIC_SITE_URL` como
  argumento de construcción (las páginas estáticas lo llevan dentro). Copiar
  `public` y `.next/static` junto a la salida `standalone`. Arrancar con
  `bun server.js`; si el servidor `standalone` no funciona bien con Bun en una
  prueba real, usar Node solo en la etapa final y anotarlo en el README.
- **`docker-compose.yml`:** `proxy` (Caddy, puertos 80 y 443), `web`, `cobalt`
  (`ghcr.io/imputnet/cobalt:11`, sin puertos publicados, `read_only`) y
  `watchtower` limitado a Cobalt. Entorno de Cobalt:
  `API_URL=https://${MEDIA_DOMAIN}/`, `API_KEY_URL=file:///keys.json`,
  `API_AUTH_REQUIRED=1`, `TUNNEL_LIFESPAN=600` (por encima de los 480 s de
  `STALE_AFTER_MS`). Entorno de `web`: `COBALT_API_URL=http://cobalt:9000/`,
  `COBALT_API_KEY`, `DISABLED_TOOLS`.
- **`Caddyfile`:** `{$SITE_DOMAIN}` → `web:3000` con compresión;
  `{$MEDIA_DOMAIN}` → solo `/tunnel*` hacia `cobalt:9000`, el resto 404.
- **`docker-compose.dev.yml`:** solo Cobalt en `127.0.0.1:9000` con
  `API_URL=http://localhost:9000/`, para desarrollo y para la tarea 13.
- **`check-tools.ts`:** por cada enlace de `check-links.json` (herramienta →
  enlaces públicos), llama a `/api/resolve` en `CHECK_BASE_URL` (por defecto
  `http://localhost:3000`), pide los primeros bytes del archivo devuelto y
  pinta una tabla. Sale con código distinto de 0 si algo falla.
- **`README.md`:** requisitos, DNS de los dos dominios, primer despliegue,
  actualización, apagado de una herramienta con `DISABLED_TOOLS`, comprobación
  con `check:tools`, cómo poner un CDN delante y dónde irán las cookies en la
  fase 2.

- [ ] **Paso 1:** escribir los archivos.
- [ ] **Paso 2:** verificar en local con dominios `localhost` y TLS interno de
  Caddy: `docker compose up --build`; la landing responde por el proxy; un
  `POST` directo a Cobalt desde fuera no es alcanzable; `/api/resolve` con un
  enlace real devuelve un túnel bajo el dominio de descargas y el archivo baja.
- [ ] **Paso 3:** commit `feat: add docker image, compose stack and deploy guide`.

### Tarea 13: prueba con enlaces reales

- [ ] **Paso 1:** reunir al menos tres enlaces públicos y distintos por cada
  una de las seis herramientas (cuentas oficiales o de marcas) en
  `scripts/check-links.json`. Incluir un carrusel mixto de Instagram, unas
  fotos de TikTok con sonido, un enlace corto de TikTok y uno de `fb.watch`.
- [ ] **Paso 2:** levantar Cobalt con `docker-compose.dev.yml`, arrancar la web
  y ejecutar `bun run check:tools`.
- [ ] **Paso 3:** en el navegador a 375 × 667, descargar de verdad un archivo
  con cada herramienta y comprobar que se abre.
- [ ] **Paso 4:** toda herramienta que no pase con sus tres enlaces queda
  `hidden` en el registro, y se anota el motivo en `infra/README.md`. Ajustar
  las pruebas que cuentan herramientas `live` si el número cambia.
- [ ] **Paso 5:** commit `chore: verify live tools against real links`.

### Tarea 14: auditorías y cierre

- [ ] **Paso 1:** con la build de producción, Lighthouse móvil sobre la landing
  y una herramienta de cada red, en ambos idiomas. Objetivo: ≥ 95 en las
  cuatro categorías. Corregir y repetir.
- [ ] **Paso 2:** pasar las skills `seo-audit`, `seo-geo`, `web-perf` y
  `web-design-guidelines`; corregir lo que encuentren o anotar por qué no.
- [ ] **Paso 3:** `bun test lib`, `bun run test:e2e`, `bun run lint` y
  `bun run build` en verde.
- [ ] **Paso 4:** revisión de la rama completa por un revisor independiente y
  corrección de lo que señale.
- [ ] **Paso 5:** commit final y resumen para el dueño: qué herramientas están
  `live`, resultados de Lighthouse y qué falta por su parte (VPS, dominio,
  correo legal).
