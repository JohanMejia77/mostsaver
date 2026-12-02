# Historias de Facebook con el botón MostSaver — diseño corto

Fecha: 2026-11-29 · Estado: implementado a petición del dueño, pendiente de su
revisión

Las líneas marcadas **(mi decisión)** son elecciones mías; el dueño puede
cambiarlas al revisar.

## Qué pidió el dueño

"Implementa la descarga de historias de Facebook también", después de publicar
las de Instagram con el botón MostSaver
(`2026-11-24-instagram-historias-design.md`). El 2026-11-22 el dueño había
dejado oculta la herramienta porque Facebook solo enseña las historias a una
sesión iniciada y no quería una cuenta propia, una API de pago ni que el
visitante pegara el código fuente de la página. El botón no necesita nada de
eso: la historia se lee en el navegador del visitante, con su sesión de
facebook.com, y nada pasa por nuestro servidor.

## Lo que se comprobó antes de construir (29 de noviembre)

Con la sesión del dueño en el navegador integrado, sobre historias públicas de
páginas (National Geographic, la NBA, CNN, el FC Barcelona, Marvel, The
Economist):

- La página de una historia trae su "bucket" entero (las historias activas de
  esa cuenta) en el JSON de la propia página, con la consulta
  `StoriesSuspenseContentPaneRootWithEntryPointQuery` ya resuelta:
  `unified_stories_with_notes.edges[].node`. Solo si se pide como documento
  (`Accept: text/html`); con el `Accept` de un `fetch` normal llega la página
  sin datos.
- Cada historia ("card") trae su foto (`image.uri`, 1080×1920 o 1152×2048) o
  su video (`progressive_urls` con calidad HD y SD, y `preferred_thumbnail`).
  El HD es un MP4 de 720×1280 con H.264 y AAC (por ejemplo, 1,28 MB para 6 s).
  El DASH trae resoluciones mayores, pero con el audio aparte.
- La audiencia está en el bucket (`audience_mode`: PUBLIC, FRIENDS,
  FRIENDS_AND_CONNECTIONS o CUSTOM) y en cada historia
  (`story_card_info.story_audience_mode`, DEFAULT en las públicas;
  `has_explicit_privacy_row`). El propio código de Facebook, en la cabecera
  del visor, usa `audience_mode` para el icono (el globo es PUBLIC) salvo que
  la historia diga CLOSE_FRIENDS o SUBSCRIBERS, y muestra una fila de
  privacidad propia cuando `has_explicit_privacy_row` es verdadero.
- La dirección no sigue al visor: abierta en la primera historia de la NBA, el
  visor pasó por las once y la dirección siguió en la primera. La historia en
  pantalla es el único elemento con `data-id`, su id en base64
  (`S:_ISC:<número>`). Antes de pulsar "Haz clic para ver la historia" no hay
  ninguno. Un enlace compartido (`?view_single=1`) muestra solo esa historia.
- `facebook.com/<número>` lleva a `/stories/<bucket>/<historia>/?view_single=1`
  y su página trae ese bucket, sea cual sea la cuenta. Un número que no es una
  historia lleva a la página de error (`CometErrorRoot`).
  `/stories/<otro bucket>/<historia>/` trae el bucket de la dirección, no el
  de la historia.
- En el teléfono (Chrome de Android), facebook.com sirve otro cliente
  (WebLite, con Bloks) que no trae los datos de la historia: 92 KB y "Tap to
  view story". Con un navegador de escritorio en una ventana del tamaño de una
  tableta llega el cliente normal, así que el sitio de escritorio del
  navegador del teléfono sirve.
- El CDN (`scontent.*.fna.fbcdn.net`) responde sin cookies, con
  `access-control-allow-origin: *` y, con `dl=1`, como adjunto con su nombre,
  igual que el de Instagram. Los enlaces caducan a los pocos días (`oe`).
- La CSP de facebook.com no usa Trusted Types.

## Objetivo, no-objetivos y anti-objetivos

- **Objetivo:** publicar "Descargar historias de Facebook" con el mismo botón
  MostSaver que las de Instagram: video HD con sonido o foto, de páginas y
  perfiles, si la historia es pública.
- **No-objetivos:** historias de texto (no hay archivo que descargar); la
  música añadida a una historia de foto; el sitio de Facebook para teléfonos.
- **Anti-objetivos:** pedir usuario, contraseña o cookies; que la sesión, la
  cuenta o los enlaces del visitante pasen por nuestro servidor; ~~descargar
  historias para amigos, listas personalizadas, mejores amigos o suscriptores,
  aunque el visitante pueda verlas (la misma regla que en Instagram)~~. Desde
  el 2026-12-01, a petición del dueño, el botón entrega toda historia que la
  cuenta del visitante ve (`2026-12-01-historias-privadas-design.md`).

## Diseño

### Un solo botón para las dos redes **(mi decisión)**

El botón que se guarda desde la herramienta de Instagram o desde la de
Facebook es el mismo marcador "MostSaver": lleva la dirección de las dos
herramientas (en el idioma desde el que se guardó) y elige el lector por el
sitio en el que se pulsa. Fuera de las dos redes vuelve a la herramienta desde
la que se guardó, que pide abrir una historia. Así el visitante no acaba con
dos marcadores con el mismo nombre. Un botón de Instagram guardado antes de
hoy no lee Facebook: pulsado allí responde "abre una historia en
instagram.com", y basta con guardarlo de nuevo.

Código: `src/lib/story-button/` (`instagram.ts` y `facebook.ts` son los dos
lectores, sin cambios el de Instagram; `story-button.ts` arma el marcador y lee
lo que devuelve).

### El lector de Facebook

- En facebook.com (www, web, m) toma la historia que está en pantalla
  (`data-id`); si no hay ninguna, la de la dirección; si la dirección es
  `/stories/<bucket>/` sin historia, el bucket entero (hasta 20).
- Pide `facebook.com/<número>` (o la página del bucket) como documento, con la
  sesión del navegador, y busca en el JSON de la página el bucket que contiene
  la historia. No usa la API GraphQL ni ningún id de consulta: si Facebook
  cambia la consulta, la página la sigue resolviendo.
- ~~Solo entrega lo público, como lo dibuja el propio visor: bucket PUBLIC,
  historia DEFAULT y sin fila de privacidad propia. Cualquier otro valor, o
  uno desconocido, responde "no es pública". **(mi decisión: ante un valor
  nuevo, mejor negar que entregar algo privado)**~~ Desde el 2026-12-01
  entrega toda historia que trae la página, sea cual sea su audiencia; el
  error `private` desaparece de Facebook.
- Del video, el HD; si no hay, el SD. Con su miniatura.
- Vuelve a la herramienta con `#fb=` y su JSON (`b`, el bucket; `i`, las
  historias con su id), o con un error: `signed_out`, `private`, `gone`,
  `not_story`, `no_media` (historia de solo texto), `desktop_site` (el sitio
  para teléfonos) o `failed`.
- Solo lee: no marca nada como visto. Abrir la historia en el visor sí cuenta
  como vista, como en la app.

### La página

- `facebook-story` pasa a `live` con el motor `browser`, como la de
  Instagram: `/api/resolve` responde `login_required` a un enlace de historia
  de Facebook, y Videos de Facebook enlaza a Historias de Facebook.
- Con dos herramientas publicadas, Facebook tiene hub (`/es/facebook`).
- El panel del botón, los errores, el paso ilustrado (facebook.com con su
  icono) y la línea de estado usan los textos de cada red
  (`storyButton.instagram` y `storyButton.facebook`); el mensaje de
  `login_required` nombra la red (`{network}`).
- En el teléfono, la pista explica que hay que activar el sitio de escritorio
  del navegador.

### Textos

En los 30 idiomas: la herramienta (que ya no promete descargar sin sesión),
el panel y sus errores, el hub de Facebook (ahora nombra las historias), la
respuesta de la portada sobre iniciar sesión y la sección de privacidad del
botón, que ahora cubre las dos redes. El motor `stories`, que solo existía
para esta herramienta oculta, desaparece.

## Pruebas

- Unitarias del lector de Facebook (`facebook.test.ts`) contra páginas de
  Facebook simuladas con la forma real: historia en pantalla frente a la de la
  dirección, bucket entero, cada audiencia, texto solo, error, sitio para
  teléfonos y sesión cerrada. Las del marcador (`story-button.test.ts`) lo
  ejecutan entero sobre las dos redes.
- e2e: el panel de Facebook, la vuelta con un video, el error del sitio para
  teléfonos y una historia pegada en Videos.

## Verificación (29 de noviembre)

- Unitarias: 270 pasan; `tsc` y ESLint, sin errores. e2e: 34 de 35 pasan a la
  primera; la que no (la miniatura de un video normal, que este cambio no
  toca) pasa 3 de 3 al repetirla sola.
- En vivo, con la sesión del dueño: el lector, ejecutado en seco sobre la
  página, leyó la historia de foto de National Geographic desde un enlace
  compartido, el bucket de la NBA (11) y el del Barça (27, se entregan 20),
  respondió "ya no está" a una historia inexistente y a un bucket vacío, y
  "sitio de escritorio" en el sitio para teléfonos (Chrome de Android
  emulado). Ahí apareció un fallo: la página de error de escritorio también
  nombra módulos "WebBloks", y respondía "sitio de escritorio"; ahora solo lo
  hace si la página asigna `window.WebLite…`.
- El código del botón que da la página es idéntico al de la librería (mismo
  SHA-256). Ejecutado en una historia de la NBA después de pasar a la segunda
  en el visor (la dirección seguía en la primera), llevó a la herramienta con
  esa segunda historia: video HD, su miniatura y el enlace con `dl=1`, que se
  descarga sin cookies (200, `video/mp4` como adjunto, 720×1280 con AAC, 17 s,
  5,2 MB). Pulsado en instagram.com, el mismo botón volvió a la herramienta de
  Instagram.
- La página en español, en árabe (de derecha a izquierda) y el hub de
  Facebook, sin errores en la consola ni en el servidor.
- **Sin verificar:** una historia pública de un perfil personal (solo había
  páginas a mano), las historias para amigos o mejores amigos en vivo (no se
  abrieron historias de amigos del dueño; lo cubren las pruebas unitarias con
  los valores del código de Facebook), una historia de solo texto real, el
  sitio de escritorio en un teléfono de verdad, y pulsar un marcador real del
  navegador.

## Riesgos

- Si Facebook deja de traer las historias en el JSON de la página, cambia sus
  nombres (`unified_stories_with_notes`, `audience_mode`) o deja de marcar la
  historia en pantalla con `data-id`, el botón falla o vuelve a leer la
  historia de la dirección hasta que se corrija aquí y el visitante lo guarde
  de nuevo. `check:tools` no puede comprobar esta herramienta.
- Cada pulsación descarga la página de la historia (de 3 a 5 MB) desde el
  navegador del visitante.
- En el teléfono hace falta el sitio de escritorio; la app de Facebook no abre
  marcadores.
- Las peticiones son del propio visitante, con su sesión y su IP.
