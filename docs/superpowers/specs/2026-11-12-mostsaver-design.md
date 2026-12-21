# MostSaver — diseño

Fecha: 2026-11-12 · Estado: aprobado por el dueño

Las líneas marcadas **(mi decisión)** son elecciones mías que el dueño del
proyecto no pidió expresamente; puede cambiarlas al revisar.

## 1. Qué es y por qué

MostSaver es un sitio público para descargar contenido de TikTok, Facebook,
Instagram y X. La persona pega un enlace, ve lo que hay y lo descarga. Se usa
sobre todo desde el móvil, llegando desde Google con una búsqueda del tipo
"descargar video de tiktok sin marca de agua".

El objetivo de negocio es captar tráfico orgánico: cada herramienta tiene su
propia página, pensada para posicionar por su búsqueda concreta, en español e
inglés.

## 2. Objetivos, no-objetivos y anti-objetivos

**Objetivos**

- Nueve herramientas, cada una en su ruta, con la misma plantilla y el color de
  su red.
- Landing que presenta las herramientas agrupadas por red.
- Español e inglés con la internacionalización nativa de Next.js.
- Diseño móvil primero, basado en `DESIGN.md`.
- Excelencia técnica y on-page de SEO: Lighthouse móvil ≥ 95 en rendimiento,
  accesibilidad, buenas prácticas y SEO; Core Web Vitals en verde (LCP < 2,5 s,
  INP < 200 ms, CLS < 0,1).
- Motor de descarga propio, sin APIs de pago.

**No-objetivos de esta versión**

- Publicidad, ~~analítica,~~ cuentas de usuario, historial de descargas.
  Cambiado por el dueño el 2026-12-09: las visitas y el uso de las
  herramientas se cuentan con Umami en el propio servidor, sin script de
  terceros ni cookies (`infra/README.md`, "Estadísticas").
- ~~Modo oscuro (`DESIGN.md` solo define el claro). **(mi decisión)**~~
  Cambiado por el dueño el 2026-12-15: modo oscuro automático con selector en la
  cabecera (`prefers-color-scheme` por defecto y desvío en `<meta name="color-scheme">`
  y `localStorage`; `DESIGN.md`, "Night Scheme").
- ~~Unir fotos y audio de TikTok en un MP4. Se entregan por separado.~~
  Cambiado por el dueño el 2026-11-20: el video es la descarga por defecto
  (`2026-11-20-tiktok-video-de-fotos-design.md`).
- ~~PWA / "compartir con MostSaver" desde las apps.~~
  Cambiado por el dueño el 2026-12-21: PWA instalable con manifiesto localizado
  por idioma (`/[lang]/manifest.webmanifest`, `id: "/"`), Service Worker en
  `public/sw.js`, respaldo sin conexión (`public/offline.html`), splash screens
  nativas de iOS/iPadOS claro/oscuro (`public/splash/` + `apple-touch-startup-image`)
  y transición de arranque en modo `standalone`, botón/guía de instalación en
  cabecera y menú móvil, y Web Share Target interceptado en el cliente por el
  Service Worker para no enviar enlaces compartidos al servidor.
- Contratar el VPS, el dominio y desplegar en producción: se entregan los
  archivos y las instrucciones, el despliegue lo hace el dueño.
- Más idiomas o más redes (la estructura debe permitir añadirlos sin rehacer).

**Anti-objetivos** (sería un fracaso aunque "funcione")

- Publicar una herramienta que falla con enlaces reales. Una página rota daña
  el posicionamiento más que una que no existe.
- Sacrificar la velocidad en móvil por efectos visuales.
- Prometer en los textos algo que la herramienta no hace (contenido privado,
  "calidad 4K", etc.). Desde el 2026-12-01 el botón MostSaver sí entrega las
  historias privadas de Instagram y Facebook que la cuenta del visitante ve
  (`2026-12-01-historias-privadas-design.md`), y los textos lo dicen con ese
  límite.

**Límite honesto sobre el SEO.** Ser el primer resultado de Google no se puede
garantizar desde el código: depende también de la autoridad del dominio, los
enlaces entrantes y competidores ya establecidos. Este diseño cubre todo lo que
sí depende del sitio.

## 3. Herramientas

| Red | Herramienta | Motor | Requiere | Sale al lanzar |
|---|---|---|---|---|
| TikTok | Videos sin marca de agua | Cobalt | — | Sí |
| TikTok | Fotos (con o sin audio completo) | Cobalt | — | Sí |
| TikTok | Stories | ~~Cobalt o extractor propio (por verificar)~~ yt-dlp (servicio `ytdlp`) | ~~quizá cookies~~ — | Sí, desde el 2026-11-22 (`2026-11-22-tiktok-historias-design.md`) |
| Facebook | Videos y Reels | Cobalt | — | Sí |
| Facebook | Historias | ~~Extractor propio~~ El navegador del visitante, con el botón MostSaver | ~~cookies de una cuenta de Facebook~~ la sesión del visitante en facebook.com | ~~Cuando pase la prueba~~ ~~No: sigue oculta por decisión del dueño (2026-11-22, §10)~~ Sí, desde el 2026-11-29 (`2026-11-29-facebook-historias-design.md`) |
| Instagram | Fotos y carruseles | Cobalt | — | Sí |
| Instagram | Videos y Reels | Cobalt | — | Sí |
| Instagram | Historias | ~~Cobalt~~ El navegador del visitante, con el botón MostSaver | ~~cookies de una cuenta de Instagram~~ la sesión del visitante en instagram.com | ~~Cuando haya cookies~~ Sí, desde el 2026-11-24 (`2026-11-24-instagram-historias-design.md`) |
| Instagram | Fotos de perfil | El navegador del visitante, con el botón MostSaver | la sesión del visitante en instagram.com | Sí, desde el 2026-12-02 (`2026-12-02-instagram-foto-de-perfil-design.md`) |
| X | Videos | Cobalt | — | Sí |

Reglas:

- Cada herramienta tiene un estado en el registro: `live` u `oculta`. Una
  herramienta oculta no genera página, no aparece en la landing ni en el
  sitemap.
- **Listón para pasar a `live`** **(mi decisión)**: al menos tres enlaces
  públicos reales y distintos resueltos y descargados con Cobalt en Docker
  local, comprobado en viewport móvil. Lo cambia quien construye. Tras
  desplegar en el VPS se repite la comprobación desde allí con
  `bun run check:tools`, porque las redes tratan distinto a las IP de centros
  de datos.
- **Apagado sin redesplegar** **(mi decisión)**: la variable de entorno
  `DISABLED_TOOLS` (lista de herramientas) hace que `/api/resolve` responda
  `tool_disabled` y la página muestre "temporalmente no disponible". La URL
  sigue viva, sin 404. ~~No hay monitorización automática en esta versión.~~
  Desde el 2026-12-09, por decisión del dueño, los fallos del servidor, de los
  motores, del servicio `ytdlp` y de las páginas se avisan en Sentry en la nube,
  sin su SDK y sin datos del visitante (`infra/README.md`, "Errores"). El dueño
  ejecuta `bun run check:tools` cuando quiera comprobar el estado.
- "Solo contenido público" es una regla del producto. ~~No se pide al
  visitante que inicie sesión, nunca.~~ Desde el 2026-11-24 (Instagram) y el
  2026-11-29 (Facebook), por decisión del dueño, las historias de esas dos
  redes piden iniciar sesión en la propia red, que solo las enseña a una sesión
  iniciada: el botón MostSaver las lee en el navegador del visitante. MostSaver
  sigue sin pedir ni recibir contraseñas, cookies ni sesiones~~, y entrega solo
  historias públicas (ni de cuentas privadas, ni de Mejores amigos, ni para
  amigos, listas personalizadas o suscriptores)~~. Desde el 2026-12-01, por
  decisión del dueño, el botón entrega cualquier historia que la cuenta del
  visitante pueda ver, también las de cuentas privadas que sigue, Mejores
  amigos, amigos, listas personalizadas o suscriptores; nunca una que esa
  cuenta no vea (`2026-12-01-historias-privadas-design.md`). Desde el
  2026-12-02, el mismo botón trae también la foto de perfil de una cuenta de
  Instagram, que Instagram solo enseña a una sesión iniciada
  (`2026-12-02-instagram-foto-de-perfil-design.md`). Fuera del botón,
  "solo contenido público" sigue siendo la regla. Las cuentas dedicadas que
  aportan cookies no siguen a nadie, de modo que solo ven lo que es público.
- **Contenido que no coincide con la herramienta** **(mi decisión)**: dentro
  de la misma red se entrega igualmente. Un reel pegado en "Fotos de
  Instagram" se descarga, con una nota discreta que enlaza a la herramienta
  adecuada. La excepción son los enlaces de historias cuando esa herramienta
  está oculta o apagada: responden `unsupported`. Un enlace de historia de
  Instagram o de Facebook responde `login_required` (la lee el botón
  MostSaver) y, pegado en otra herramienta de su red, enlaza a las historias
  de esa red. Lo mismo vale para un perfil de Instagram, que lleva a Fotos de
  perfil.
- Fotos de TikTok: se muestran las fotos para elegir y, aparte, un botón
  "Descargar audio (MP3)" con el sonido completo. Desde el 2026-11-20, la
  descarga por defecto es un video con todas las fotos sobre el sonido
  completo (`2026-11-20-tiktok-video-de-fotos-design.md`).
- Carruseles de Instagram: se puede descargar un elemento, varios o todos.
- Videos de TikTok: se entrega la mejor calidad compatible (H.264). Ofrecer
  además la variante H.265 queda a criterio de quien construye.

## 4. Enfoques considerados

1. **API de terceros de pago.** Lo más rápido y cubre historias, pero con coste
   por uso y dependencia de un proveedor. Descartada por el dueño.
2. **Solo Cobalt autoalojado.** Seis herramientas sin cuentas y las historias
   de Instagram con cookies. Deja fuera las historias de Facebook y TikTok.
3. **Cobalt + extractor propio para historias de Facebook y TikTok.**
   **Elegida por el dueño.** Cubre las nueve; a cambio, esas dos herramientas
   son scrapers a medida con sesión iniciada: lo más frágil del sitio y con
   riesgo de bloqueo de la cuenta usada.
4. **yt-dlp con API propia.** Descartada: más trabajo y débil en fotos y
   carruseles.
5. **Scrapers dentro de Next.js.** Descartada: frágil, sin historias, y los
   archivos pasarían por el proceso que sirve las páginas.

Alojamiento: propuse la web en Vercel y el motor en un VPS. El dueño eligió
**todo junto en el VPS**: una sola máquina, un solo despliegue y sin depender
de Vercel. A cambio, el VPS es el único punto de fallo y no hay red de
distribución global salvo que se añada un CDN.

Cobalt es AGPL-3.0. Se usa sin modificar, como servicio aparte al que se llama
por HTTP, de modo que el código de MostSaver no queda sujeto a esa licencia. Si
algún día se modifica Cobalt, esos cambios sí habría que publicarlos.

## 5. Arquitectura

Todo corre en un solo VPS con Docker Compose. **Decidido por el dueño.**

```
                    ┌──────────────── VPS (Docker Compose) ────────────────┐
Navegador ──HTTPS──►│ proxy inverso (TLS)                                  │
                    │   ├─ dominio.com        ──► web Next.js              │
                    │   └─ media.dominio.com  ──► solo túneles de archivos │
                    │                                                      │
                    │ web: POST /api/resolve ─ valida el enlace            │
                    │        └─ interfaz MediaEngine (red interna)         │
                    │             ├─ cobalt  ──► Cobalt                    │
                    │             ├─ stories ──► servicio de historias     │
                    │             └─ mock    (tests y desarrollo sin red)  │
                    └──────────────────────────────────────────────────────┘
```

- **Web**: Next.js 16 (App Router), Bun, Tailwind, shadcn/ui, empaquetada como
  imagen Docker (salida `standalone`). Páginas estáticas generadas al
  construir la imagen.
- **Cobalt**: imagen oficial, protegida con clave de API. La web lo llama por
  la red interna de Docker. Desde fuera solo se exponen sus túneles de
  descarga; el punto de entrada que resuelve enlaces no es accesible desde
  internet. **(mi decisión)**
- **Servicio de historias**: servicio pequeño en Bun, en el mismo repositorio
  (`services/stories/`). Guarda las cookies en el VPS, fuera de la imagen y
  del repositorio. Responde con la misma forma que Cobalt para que el
  adaptador sea casi idéntico. **(mi decisión)**
- **Los archivos no pasan por la web.** `/api/resolve` devuelve enlaces de
  túnel y el navegador descarga directamente de Cobalt o del servicio de
  historias a través del proxy. Así una descarga grande no ocupa el proceso
  que sirve las páginas.
- **Proxy inverso**: termina TLS con certificados automáticos, comprime y
  cachea los recursos estáticos. Cuál usar queda a criterio de quien
  construye.
- **Infra**: `infra/docker-compose.yml` con los cuatro servicios, un
  `.env.example` y un README de despliegue y actualización.
- **CDN delante del VPS: recomendado, no obligatorio.** Sin CDN, la velocidad
  para un visitante lejano depende de dónde esté el VPS (ver riesgos). La guía
  de despliegue explica cómo poner uno, pero el sitio funciona sin él.
  **(mi decisión)**

### Interfaz interna

Todas las páginas hablan solo con `/api/resolve`. Petición: `{ url, tool }`.
Respuesta normalizada, una de:

- `single`: un archivo `{ url, filename, type, thumb? }` (`thumb`, la imagen
  de un video cuando su origen la da: una historia de Instagram).
- `picker`: varios elementos `{ type: photo|video|gif, url, thumb? }` y, si
  existe, `audio { url, filename }`.
- `error`: un código estable (`invalid_url`, `wrong_network`, `private_or_gone`,
  `rate_limited`, `engine_down`, `tool_disabled`, `unsupported`,
  `login_required`) que la interfaz traduce a un mensaje claro en cada idioma.

Las respuestas `single` y `picker` incluyen además `suggestedTool` cuando el
contenido corresponde a otra herramienta de la misma red.

Vista previa: un video único se muestra con una miniatura, en un marco con la
forma del propio video. Los motores no dan miniatura, así que la página lee
solo el principio del archivo (hasta 2 MB, en pasos), dibuja su primer
fotograma y corta la lectura; la forma sale de ese mismo principio. Si el
navegador no logra dibujarlo o el visitante pulsa Descargar antes, queda la
tarjeta con nombre y tipo. La tarjeta no muestra duración, resolución ni
formato: esa sección se quitó el 2026-11-23. Una foto única se muestra desde
su enlace. Las miniaturas del selector de varios elementos aparecen solo
cuando el motor las entrega.

Cambiar de motor en el futuro significa escribir otro adaptador; las páginas no
se tocan.

### Validación y abuso

- El servidor solo acepta enlaces `https` cuyo dominio pertenezca a la red de
  la herramienta (lista cerrada por red). Cualquier otro se rechaza sin llamar
  al motor. Esto también impide usar el sitio para alcanzar direcciones
  internas.
- Si el enlace es de otra red soportada, la respuesta `wrong_network` incluye
  la herramienta correcta y la interfaz ofrece ir a ella.
- Límite de peticiones por IP en `/api/resolve`, aplicado en la propia web
  (un solo proceso, contador en memoria) y leyendo la IP real que entrega el
  proxy. Los túneles llevan además los límites propios de Cobalt. Sin captcha
  en esta versión; Turnstile queda como palanca si hay abuso.
  **(mi decisión)**
- No se guarda ningún enlace ni archivo. Los registros no incluyen los enlaces
  pegados.

## 6. Rutas e idiomas

- Todo vive bajo `app/[lang]`, con `lang` ∈ `es`, `en`. Diccionarios JSON por
  idioma cargados en el servidor (`getDictionary` con `next/root-params`).
- `/` redirige a `/es` o `/en` según `Accept-Language` desde `proxy.ts`;
  inglés por defecto. Todas las páginas se generan estáticas.
- Slugs localizados y orientados a la búsqueda. **(mi decisión)**

| Página | Español | Inglés |
|---|---|---|
| Landing | `/es` | `/en` |
| Red | `/es/tiktok` | `/en/tiktok` |
| TikTok videos | `/es/tiktok/descargar-videos` | `/en/tiktok/video-downloader` |
| TikTok fotos | `/es/tiktok/descargar-fotos` | `/en/tiktok/photo-downloader` |
| TikTok stories | `/es/tiktok/descargar-historias` | `/en/tiktok/story-downloader` |
| Facebook videos y reels | `/es/facebook/descargar-videos` | `/en/facebook/video-downloader` |
| Facebook historias | `/es/facebook/descargar-historias` | `/en/facebook/story-downloader` |
| Instagram fotos | `/es/instagram/descargar-fotos` | `/en/instagram/photo-downloader` |
| Instagram videos y reels | `/es/instagram/descargar-reels` | `/en/instagram/reels-downloader` |
| Instagram historias | `/es/instagram/descargar-historias` | `/en/instagram/story-downloader` |
| Instagram fotos de perfil | `/es/instagram/descargar-foto-de-perfil` | `/en/instagram/profile-picture-downloader` |
| X videos | `/es/x/descargar-videos` | `/en/x/video-downloader` |
| Legales | `/es/terminos`, `/es/privacidad` | `/en/terms`, `/en/privacy` |

- Página de red (`/es/tiktok`): lista corta de las herramientas de esa red,
  para que la jerarquía de URLs y las migas de pan no lleven a un 404. X solo
  tiene una herramienta, así que `/es/x` redirige a ella. **(mi decisión)**
- **Registro único** (`lib/tools`): redes (nombre, colores, icono) y
  herramientas (slugs por idioma, motor, estado). De ahí salen las rutas
  estáticas, la landing, la navegación, el sitemap y los `hreflang`. Añadir una
  herramienta o un idioma es añadir datos, no páginas.

## 7. Diseño visual

Base: `DESIGN.md` ("Ethereal Reverie"). Se conserva el lienzo claro con
degradados suaves, los paneles de vidrio esmerilado, las formas de píldora, los
radios amplios y Plus Jakarta Sans con titulares ligeros. Se descartan las
piezas propias de un diario de sueños (esferas de ánimo, ondas de audio, barra
de navegación inferior).

- **Landing**: usa la paleta propia de `DESIGN.md` (coral → violeta → índigo)
  como marca de MostSaver.
- **Páginas de herramienta**: misma plantilla; un atributo con la red cambia
  las variables de color (degradado del botón principal, halo del foco, manchas
  del fondo, icono). Nada más cambia.

| Red | Colores de acento |
|---|---|
| TikTok | cian `#25F4EE`, rojo `#FE2C55`, negro |
| Facebook | azul `#0866FF` |
| Instagram | degradado `#F58529` → `#DD2A7B` → `#8134AF` → `#515BD4` |
| X | negro y blanco |

Restricciones:

- Contraste AA en todo texto, también sobre los botones con degradado (el cian
  de TikTok y el naranja de Instagram no admiten texto blanco tal cual).
- El desenfoque de fondo es caro en móviles: pocas capas de vidrio por
  pantalla, fondo hecho con degradados CSS estáticos, sin orbes animados con
  JavaScript.
- Animación solo con CSS, respetando `prefers-reduced-motion`. Sin GSAP en
  esta versión. **(mi decisión)**
- Objetivos táctiles de al menos 44 px; el campo y el botón principal quedan a
  la vista sin desplazarse en un móvil de 375 × 667.

### Plantilla de herramienta (móvil)

```
┌──────────────────────────────┐
│ MostSaver             ES | EN│
│ Inicio › TikTok › Videos     │
│                              │
│ Descargar videos de TikTok   │
│ sin marca de agua            │
│ Pega el enlace y guárdalo.   │
│ ┌──────────────────────────┐ │
│ │ https://…        [Pegar] │ │
│ └──────────────────────────┘ │
│ [        Descargar        ]  │
│                              │
│  (resultado: tarjeta por     │
│   archivo y su botón)        │
│                              │
│ Cómo se usa · 3 pasos        │
│ Más de TikTok: [Fotos][…]    │
│ Preguntas frecuentes  ▾      │
│ Otras redes: FB · IG · X     │
│ Términos · Privacidad        │
│ No afiliado a TikTok…        │
└──────────────────────────────┘
```

### Landing (móvil)

```
┌──────────────────────────────┐
│ MostSaver             ES | EN│
│ Guarda lo que ves en         │
│ tus redes                    │
│ ┌──────────────────────────┐ │
│ │ Pega cualquier enlace    │ │
│ └──────────────────────────┘ │
│ ── TikTok ─────────────────  │
│ [Videos] [Fotos] [Stories]   │
│ ── Instagram ──────────────  │
│ [Fotos] [Reels] [Historias]  │
│ ── Facebook ───────────────  │
│ [Videos y Reels] [Historias] │
│ ── X ──────────────────────  │
│ [Videos]                     │
│ Preguntas frecuentes  ▾      │
└──────────────────────────────┘
```

El campo de la landing detecta la red del enlace y lleva a la herramienta
correcta con el enlace ya puesto. No estaba en el pedido original; se puede
quitar. **(mi decisión)**

### Estados del descargador

Vacío → validando → cargando → resultado (uno o varios archivos) → error con
mensaje claro y, si aplica, enlace a la herramienta correcta. El botón "Pegar"
lee el portapapeles; si el navegador no lo permite, el campo sigue funcionando
a mano.

## 8. SEO y contenido

Cada página de herramienta, en cada idioma, lleva:

- `title`, descripción y H1 únicos, con la búsqueda principal.
- Texto visible propio: cómo se usa en tres pasos, qué admite y qué no, y
  preguntas frecuentes específicas de esa herramienta. Nada de texto duplicado
  entre herramientas cambiando solo el nombre de la red.
- `canonical`, `hreflang` (`es`, `en`, `x-default`) y Open Graph con imagen
  generada en el color de la red.
- Datos estructurados: `WebApplication`, `FAQPage` y `BreadcrumbList`.
- Enlaces internos: migas de pan, otras herramientas de la red y otras redes.

En el sitio: `sitemap.xml` con alternativas por idioma, `robots.txt`,
`llms.txt` para buscadores con IA, páginas de términos y privacidad, y el aviso
de no afiliación con las redes.

Rendimiento: componentes de servidor por defecto; el descargador es la única
isla con JavaScript de cliente. Fuente con `next/font`, sin imágenes pesadas
por encima del pliegue, sin scripts de terceros.

## 9. Pruebas y verificación

- Desarrollo guiado por pruebas con `bun test`: validación y clasificación de
  enlaces, registro de herramientas, adaptadores de motor (con respuestas
  simuladas), paridad de claves entre diccionarios `es` y `en`.
- Una prueba de extremo a extremo en viewport móvil, con el motor `mock`.
- Antes de marcar una herramienta como `live`: prueba manual con enlaces
  públicos reales contra Cobalt en Docker local.
- Auditorías finales con las skills `seo-audit`, `seo-geo`, `web-perf` y
  `web-design-guidelines`, y Lighthouse móvil sobre la landing y una
  herramienta de cada red.

## 10. Fases

Es un proyecto con tres partes que se pueden entregar por separado. Cada fase
tendrá su propio plan de implementación.

1. **Web + Cobalt, lista para publicar.** Sitio completo, i18n, SEO, seis
   herramientas `live` probadas contra Cobalt en Docker local, más todo lo
   necesario para salir a producción: imagen Docker de la web,
   `docker-compose` con web, Cobalt y proxy TLS, y guía de despliegue. El
   mismo `docker-compose` se prueba entero en local antes de entregarlo.
   Entregable: sitio que se puede lanzar solo, sin esperar a las otras fases.
2. **Historias de Instagram.** Cookies de la cuenta dedicada en Cobalt y
   verificación desde el VPS. Entregable: historias de Instagram `live`.
   Actualización del 2026-11-22: Instagram solo entrega una historia a una
   sesión iniciada. Se comprobó sin sesión con dos historias activas, una de
   video y otra de foto: la página de la historia solo trae al autor; su web,
   en escritorio y en móvil, muestra un muro de registro y no pide la
   historia; Cobalt 11.7.1 responde `error.api.link.unsupported` y yt-dlp
   2026.10.26 pide iniciar sesión. El dueño eligió mantener la herramienta
   oculta en vez de usar una cuenta dedicada o una API de pago. Si se retoma,
   los pasos con Cobalt están en `infra/README.md`.
   Actualización del 2026-11-24: el dueño pidió descargarlas pidiendo al
   visitante que inicie sesión, y entre un marcador, pegar la cookie de sesión
   o solo avisar, eligió el marcador: el botón MostSaver lee la historia en el
   navegador del visitante, con su sesión de instagram.com, y la página la
   descarga directamente del CDN de Instagram. La herramienta pasó a `live`
   con el motor `browser`, sin cuenta ni cookies en el servidor
   (`2026-11-24-instagram-historias-design.md`).
3. **Servicio de historias.** Empieza con una prueba corta: ¿resuelve Cobalt
   las stories de TikTok con un enlace real? Si sí, TikTok usa Cobalt y el
   servicio solo cubre Facebook. Entregable: las dos herramientas `live`, o un
   informe claro de por qué alguna no es viable.
   Actualización del 2026-11-22: las historias de TikTok se publicaron sobre el
   servicio `ytdlp`, sin cuenta (`2026-11-22-tiktok-historias-design.md`); el
   servicio de historias queda solo para Facebook.
   Actualización del 2026-11-22 (Facebook): Facebook solo entrega una historia
   a una sesión iniciada. Se comprobó sin sesión con dos historias activas que
   compartió el dueño, una de video y otra de foto (enlaces
   `/stories/{autor}/{id}/?view_single=1&source=shared_permalink`): llevan al
   login en www, m y mbasic, en escritorio y en móvil, igual que el número de
   la historia (`facebook.com/{n}`); el plugin público de inserción responde
   que no está disponible; yt-dlp 2026.10.26 no reconoce el enlace y Cobalt 11
   responde `error.api.link.unsupported`. Coincide con la comprobación del
   2026-11-18. El dueño eligió mantener la herramienta oculta en vez de usar
   una cuenta dedicada, una API de pago o el código fuente de la página pegado
   por el visitante, así que el servicio de historias no se construye.
   Actualización del 2026-11-29: el dueño pidió descargar también las
   historias de Facebook, y se publicaron con el mismo botón MostSaver que las
   de Instagram. El botón lee la historia de la propia página de Facebook, en
   el navegador del visitante y con su sesión, sin cuenta, sin API de pago y
   sin que nada se pegue ni pase por nuestro servidor; un solo marcador sirve
   para las dos redes (`2026-11-29-facebook-historias-design.md`).

## 11. Riesgos

- **Instagram bloquea IP de centros de datos.** Puede hacer falta poner cookies
  también para publicaciones normales, o un proxy residencial.
- **Historias de Facebook.** No hay motor abierto que las cubra. ~~Depende de
  un scraper propio con sesión. Puede romperse con cambios de Facebook y la
  cuenta usada puede ser bloqueada. Conviene una cuenta dedicada, no la
  personal.~~ Desde el 2026-11-29 las lee el botón MostSaver en el navegador
  del visitante, de los datos que trae la propia página de la historia: si
  Facebook los cambia, hay que corregir el botón y el visitante tiene que
  guardarlo de nuevo. En el teléfono hace falta el sitio de escritorio del
  navegador.
- **Stories de TikTok.** ~~Sin verificar hasta la prueba de la fase 3.~~
  Verificadas el 2026-11-22: se leen sin sesión, como cualquier publicación, y
  sin cuenta que deje rastro ante el autor.
- **Un solo servidor.** Si el VPS cae, cae todo el sitio. Las descargas y las
  páginas comparten CPU, memoria y ancho de banda, así que un pico de
  descargas puede ralentizar la web.
- **Velocidad lejos del VPS.** El objetivo de LCP < 2,5 s se mide desde la
  región del VPS. Para visitantes de otros continentes puede no cumplirse sin
  un CDN delante.
- **Las historias dejan rastro.** Al descargar una historia, la cuenta
  dedicada aparece como espectadora ante su autor. Es inherente a cómo
  funcionan las historias. Con el botón MostSaver (historias de Instagram y de
  Facebook) es la cuenta del propio visitante la que aparece, al abrir la
  historia en la red; la FAQ de cada herramienta lo dice.
- **Las redes cambian.** Cobalt se actualiza solo (watchtower); el servicio
  propio hay que mantenerlo a mano. El botón MostSaver pide las historias con
  la consulta GraphQL de la web de Instagram, cuyo id lee de la propia página;
  si Instagram cambia cómo las carga, hay que corregirlo aquí y el visitante
  tiene que guardarlo de nuevo, y `check:tools` no lo detecta porque necesita
  una sesión. El 2026-11-24 las rutas REST que usan Cobalt y yt-dlp para las
  historias (`web_profile_info`, `feed/reels_media`) ya no respondían a un
  navegador con sesión. En Facebook, el botón lee la historia en pantalla del
  JSON que trae la página de la historia, sin consulta propia.
- **Legal y de marca.** Descargar contenido ajeno puede infringir los términos
  de las redes y derechos de autor según el uso. El sitio incluye términos,
  aviso de no afiliación y un contacto para retiradas.

## 12. Pendiente del dueño

Nada de esto bloquea construir y probar la fase 1 en local. El VPS y el
dominio sí hacen falta para publicarla.

- VPS con Docker para todo el sitio, y en qué región (idealmente cerca del
  público principal).
- Dominio definitivo, con un subdominio para las descargas (mientras tanto,
  `NEXT_PUBLIC_SITE_URL`).
- Correo de contacto legal para términos y privacidad.
- ~~Cuenta dedicada de Instagram y otra de Facebook para las cookies.~~ Ya no
  hacen falta: el 2026-11-22 el dueño eligió mantener ocultas las historias de
  Instagram y las de Facebook (§10). Desde el 2026-11-24 las de Instagram, y
  desde el 2026-11-29 las de Facebook, usan la sesión del propio visitante,
  con el botón MostSaver.
- ~~Enlaces reales de stories de TikTok e historias de Facebook para las
  pruebas.~~ Recibidos el 2026-11-22.

## 13. A criterio de quien construye

- Estructura de componentes y nombres de archivos dentro de las convenciones de
  Next.js y shadcn.
- Mecanismo de descarga múltiple (descargas en serie o ZIP), tras probarlo en
  Safari de iOS y Chrome de Android.
- Cómo pasar el enlace de la landing a la herramienta sin que quede en la URL
  que llega al servidor.
- Textos finales de cada página, respetando las reglas de la sección 8.
- Tonos exactos y variantes accesibles de los colores de cada red.
- Framework del servicio de historias y forma exacta de su túnel.
