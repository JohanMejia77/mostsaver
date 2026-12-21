@AGENTS.md

# MostSaver

Sitio para descargar contenido público de TikTok, Facebook, Instagram y X, y,
con el botón MostSaver, las historias de Instagram y Facebook que la cuenta del
visitante puede ver (también privadas, desde el 2026-12-01) y las fotos de
perfil de Instagram (desde el 2026-12-02), en 30 idiomas, móvil primero.

- Diseño aprobado: `docs/superpowers/specs/2026-11-12-mostsaver-design.md`
- Plan de la fase 1: `docs/superpowers/plans/2026-11-12-fase-1-web-cobalt.md`
- Sistema visual: `DESIGN.md`

## Reglas del proyecto

- Bun para instalar, ejecutar scripts y pruebas (`bun test src/lib`). Nada de
  npm, pnpm ni yarn.
- Antes de usar una API de Next.js, leer su guía en `node_modules/next/dist/docs/`.
  Para Tailwind, shadcn y otras librerías, consultar la documentación actual
  con `npx ctx7@latest`.
- Cache Components está activo: no exportar `dynamicParams` ni `runtime`; las
  rutas desconocidas se resuelven con `notFound()`.
- 30 idiomas (`LOCALES` en `src/lib/tools/types.ts`, nombres y dirección en
  `src/lib/i18n/locales.ts`); inglés por defecto y como `x-default`. Cada
  diccionario tiene las mismas claves que `en.json`; solo `es` y `en` tienen
  slugs propios, el resto usa los ingleses. `ar`, `he` y `fa` van de derecha a
  izquierda: usar propiedades lógicas (`ps-`, `start-`), no `pl-` ni `left-`.
- El registro `src/lib/tools/registry.ts` es la única fuente de redes,
  herramientas, slugs y estados. Una herramienta `hidden` no genera página ni
  aparece en la landing ni en el sitemap.
- Solo se aceptan enlaces `https` cuyo dominio esté en la lista cerrada de su
  red. Nunca se guarda ni se registra un enlace pegado.
- Componentes de servidor por defecto. Islas de cliente: el descargador y el
  campo de la landing. Sin scripts de terceros.
- Los errores van a Sentry con `src/lib/monitoring`, sin su SDK: el navegador
  solo habla con `/api/monitoring`, y un aviso nunca lleva enlaces, lo que lee
  el botón, IP ni cookies. Lo que se añada a un aviso va en palabras fijas, y la
  política de privacidad dice qué sale (`infra/README.md`, "Errores").
- Las estadísticas van a Umami, en el propio servidor, con `src/lib/stats` y
  sin su script: el navegador solo habla con `/api/stats`, que comprueba cada
  campo. Se cuentan la ruta (nunca el fragmento ni la consulta), el dominio
  de origen y eventos con valores fijos; nunca enlaces, lo que lee el botón
  ni cookies. Un dato nuevo entra antes en la política de privacidad, en los
  30 idiomas (`infra/README.md`, "Estadísticas").
- Animación solo con CSS y respetando `prefers-reduced-motion`.
- Modo oscuro automático (`prefers-color-scheme`) con selector en la cabecera
  que escribe `<meta name="color-scheme">` (`light`, `dark` o `light dark`) y
  persiste el desvío en `localStorage`. Todo color va en un token de `:root` en
  `globals.css` y `@variant dark` lo redefine (nada de `bg-white` ni hex
  sueltos en componentes; usar `bg-card`, `raised`, `text-accent-fg`). Un color
  nuevo de noche entra en `src/lib/theme/brand.ts` y lo comprueba
  `contrast.test.ts`.
- Contraste AA, objetivos táctiles de 44 px o más, y campo y botón principal
  visibles sin desplazarse en 375 × 667.
- PWA instalable (`src/app/manifest.ts`, `src/app/[lang]/manifest.webmanifest`,
  `public/sw.js`, `public/offline.html`, `public/splash/`, `src/lib/pwa/`,
  `src/components/site/install-pwa.tsx`, `src/components/site/pwa-splash.tsx`):
  manifiesto localizado por idioma con `id: "/"` y `scope: "/"`, íconos PNG
  estándar/`maskable`, `apple-icon.png` y splash screens de iOS/iPadOS en claro
  y oscuro (`apple-touch-startup-image`), transición de splash en modo
  `standalone` (una vez por sesión, sin afectar visitas de navegador), botón de
  instalación en cabecera y menú móvil (`beforeinstallprompt` en Chromium y guía
  nativa `<dialog>` en iOS), aviso sin conexión y Web Share Target interceptado
  en cliente por el Service Worker (el enlace compartido nunca llega al
  servidor).
- Los textos no prometen contenido privado ni calidades que no se entregan, y
  no se repiten entre herramientas cambiando solo el nombre de la red. La
  única excepción al contenido privado son las historias de Instagram y
  Facebook que la cuenta del visitante ya ve, con el botón MostSaver: los
  textos dicen siempre ese límite y piden no volver a publicarlas sin permiso
  de su autor.
