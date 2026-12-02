# Historias de Instagram con el botón MostSaver — diseño corto

Fecha: 2026-11-24 · Estado: implementado a petición del dueño, pendiente de su
revisión

Las líneas marcadas **(mi decisión)** son elecciones mías; el dueño puede
cambiarlas al revisar.

## Qué pidió el dueño

"Implementa la descarga de historias de Instagram pidiendo a los usuarios que
se requiere iniciar sesión." Entre las tres formas posibles (un marcador que se
pulsa en instagram.com, pegar la cookie de sesión o solo avisar sin descargar)
eligió el marcador: el visitante tiene la sesión iniciada en instagram.com en
su propio navegador, la historia se lee allí y su sesión nunca llega a
MostSaver.

Esto cambia una regla del producto (§3 de la especificación): "no se pide al
visitante que inicie sesión, nunca". Desde hoy, y solo para las historias de
Instagram, el visitante necesita la sesión iniciada en el propio Instagram.
MostSaver sigue sin pedir ni recibir contraseñas, cookies ni sesiones, y sigue
entregando solo contenido público.

## Lo que se comprobó antes de construir (24 de noviembre)

- La API oficial de Instagram, con inicio de sesión de Instagram o de Facebook,
  solo da acceso a las cuentas profesionales que el visitante administra:
  `GET /{ig-user-id}/stories` no lee historias de otras cuentas. Un botón
  "Iniciar sesión con Instagram" no sirve para esto.
- yt-dlp 2026.10.26 lee una historia con
  `GET https://www.instagram.com/api/v1/feed/reels_media/?reel_ids={id de la cuenta}`
  (cabeceras `X-IG-App-ID: 936619743392459`, `X-ASBD-ID`, `X-IG-WWW-Claim`) y
  las cookies de una sesión. Cobalt 11.7.1 obtiene el id de la cuenta con
  `/api/v1/users/web_profile_info/?username=` y el carrete por GraphQL.
- La CSP de instagram.com no usa Trusted Types, y los navegadores no aplican la
  CSP de una página a los marcadores: un marcador puede pedir datos con la
  sesión del visitante. Un script externo, en cambio, quedaría bloqueado.
- Con la sesión del dueño en el navegador (comprobado ese mismo día, en vivo):
  esas dos rutas REST ya no le sirven a un navegador con sesión.
  `web_profile_info` responde 404 con una página HTML, en `www` y en `i.`, y
  `feed/reels_media` responde 500 con cualquier combinación de cabeceras. La
  web de Instagram carga las historias con la consulta GraphQL
  `PolarisStoriesV3ReelPageStandaloneQuery` (`POST /api/graphql`, `doc_id`
  39989351314045574 ese día, variables `reel_ids_arr` y una variable interna
  de Relay). La página expone su módulo `…$Parameters` (id del documento,
  nombre y variables internas), los tokens `DTSGInitialData` y `LSD`, y el id
  de la cuenta en el HTML de `/stories/{usuario}/`
  (`"page_id":"StoriesPage_<id>"`). La respuesta trae `user.is_private`,
  `audience` y los archivos (`video_versions`, `image_versions2`) en el CDN.
- Antes de reproducir una historia, la web pregunta «¿Ver como …?» y avisa de
  que el autor verá la visita. Solo la marca como vista una mutación aparte
  (`PolarisStoriesV3SeenMutation`), que el botón nunca envía.
- El CDN de Instagram (`instagram.*.fna.fbcdn.net`, `*.cdninstagram.com`)
  responde con `access-control-allow-origin: *` y, con `&dl=1` en la consulta,
  con `content-disposition: attachment`. También tras la redirección 302 de un
  video a `video.xx.fbcdn.net` (esa redirección no lleva cabecera CORS). Un
  enlace normal descarga el archivo sin pasar por nuestro servidor.

## Objetivo, no-objetivos y anti-objetivos

- **Objetivo:** publicar "Descargar historias de Instagram" con el botón
  MostSaver. El visitante abre la historia en instagram.com con su sesión,
  pulsa el botón y vuelve a MostSaver con la historia lista para descargar
  (video MP4 o foto JPEG).
- **No-objetivos:** destacadas; la música añadida a una historia de foto;
  bajar todas las historias de un perfil. El botón entrega la historia abierta.
  Una dirección `/stories/usuario/` sin id entrega las del carrete, hasta 20.
- **Anti-objetivos:** pedir usuario, contraseña o cookies; que la sesión, la
  cuenta o los enlaces del visitante pasen por nuestro servidor; ~~descargar
  historias de cuentas privadas o de Mejores amigos, aunque el visitante pueda
  verlas~~. El 2026-11-29 el dueño preguntó por descargarlas. Vistas las
  opciones (dejarlo así, solo las historias del propio visitante, o abrir las
  de cuentas privadas que sigue y las de Mejores amigos), eligió dejarlo así.
  El 2026-12-01 pidió permitirlas: el botón entrega toda historia que la
  cuenta del visitante ve (`2026-12-01-historias-privadas-design.md`).

## Diseño

### El botón (un marcador)

- Código propio y autocontenido (~~`src/lib/instagram/story-button.ts`~~
  `src/lib/story-button/instagram.ts` desde el 2026-11-29, cuando el mismo
  botón pasó a leer también las historias de Facebook:
  `2026-11-29-facebook-historias-design.md`). No carga scripts: la CSP de
  Instagram los bloquearía.
- En `instagram.com/stories/{usuario}/{id}/` pide la página de historias de
  la cuenta (para su id) y la consulta GraphQL de la propia web, con la sesión
  del navegador y los tokens de la página. El id del documento y las
  variables internas los lee del módulo `…$Parameters` de la página, así que
  una versión nueva de la consulta sigue funcionando sin cambiar el botón; si
  el módulo no está, usa el id del 24 de noviembre. Solo lee: no marca nada
  como visto. Abrir la historia en Instagram sí cuenta como vista, como en la
  app.
- ~~Solo cuentas públicas: una cuenta privada responde "privada". Una historia
  de Mejores amigos (`audience: "besties"`) también. **(mi decisión)**~~
  Comprobado en vivo el 2026-11-24: así marca Instagram esas historias. Desde
  el 2026-12-01 las dos se entregan; "privada" queda para un autor que la
  cuenta del visitante no puede ver (`unviewable_authors_infos`).
- Lleva al visitante de vuelta a la herramienta, en el idioma desde el que
  guardó el botón, con el resultado en el fragmento (`#ig=…`), que ningún
  navegador envía al servidor. El resultado son los enlaces del CDN (el video
  de mayor resolución o la foto más grande, y su miniatura), o un código de
  error: `signed_out`, `private`, `gone`, `not_story` o `failed`.
- El resultado lleva versión (`v: 1`), para poder pedir que se guarde de nuevo
  el botón si Instagram cambia.

### La página

- La herramienta pasa a `live` con el motor `browser`. `/api/resolve`
  responde `login_required` a un enlace de historia y, en Fotos o Reels de
  Instagram, sugiere Historias de Instagram.
- Sin resultado, el hueco del resultado muestra "Instagram pide iniciar
  sesión", con los tres pasos y el botón. En computadora se arrastra a la barra
  de marcadores. En el móvil se copia su código y se guarda como marcador. Con
  un enlace de historia pegado, el paso 2 enlaza a esa historia.
- Al volver con `#ig=…`, la página valida el contenido (solo `https` en
  `*.cdninstagram.com` y `*.fbcdn.net`, como mucho 20 elementos), borra el
  fragmento de la barra de direcciones y muestra la historia como cualquier
  resultado. Para un video usa la miniatura de Instagram, porque la
  redirección del video no deja leer su principio desde la página. Descargar
  es un enlace directo al CDN con `&dl=1`. Esos enlaces duran días, así que no
  se refrescan a los 8 minutos como los túneles. **(mi decisión: el nombre
  del archivo es el que da Instagram, porque solo pasando por un servidor o
  leyéndolo entero en la página se le podría poner otro)**
- Los errores del botón salen en la línea de estado: sin sesión, cuenta
  privada o de Mejores amigos, historia caducada, no es una historia y fallo
  de Instagram.

### Textos

La herramienta, la FAQ y el dato "Sin cuenta" de la landing, el hub de
Instagram, la FAQ de historias de TikTok y la privacidad cambian en los 30
idiomas. Ya no prometen que nunca se inicia sesión. Sí dicen que MostSaver
nunca pide la contraseña ni recibe la sesión.

## Pruebas

- Unitarias del botón contra una página de Instagram simulada: rutas, sin
  sesión, cuenta privada, Mejores amigos, historia caducada y errores. También
  del fragmento: dominios, tipos y límites.
- e2e: pegar una historia muestra los pasos, y volver con `#ig=…` muestra la
  historia con su descarga.
- En vivo: con la sesión del dueño en el navegador integrado y una historia
  pública activa.

## Verificación (24 de noviembre)

- Unitarias (`src/lib/instagram/story-button.test.ts`, hoy
  `src/lib/story-button/instagram.test.ts`): el código real del
  botón, ejecutado contra una página de Instagram simulada, y la validación
  del fragmento. e2e: las cuatro pruebas nuevas pasan. Las dos que fallan
  (`/` con `Accept-Language: fr` y el cambio de idioma) ya fallaban desde que
  el sitio pasó a 30 idiomas; no tienen que ver con este cambio.
- En el navegador (servidor de desarrollo, teléfono y escritorio, español y
  árabe): el panel con los pasos, el aviso al pegar una historia, el clic en
  el botón (no se ejecuta en la propia página, dice que se arrastre) y la
  vuelta del botón con enlaces reales del CDN de Instagram (un video y una
  foto públicos): miniatura, enlace con `&dl=1` (que el CDN sirve como
  adjunto), selector con dos historias, errores y fragmento borrado.
- Al probarlo apareció un fallo que ya existía: un nombre de archivo largo y
  sin espacios (el del CDN) ensanchaba la tarjeta del resultado más allá de la
  pantalla. El nombre ya no aporta ancho y se recorta con puntos suspensivos.
- En vivo, con la sesión del dueño en el navegador integrado: la primera
  versión del botón (rutas REST) fallaba con todas las cuentas, y se rehízo
  con la consulta GraphQL. La nueva leyó las historias activas de NASA,
  National Geographic, la NBA y el Real Madrid (fotos y videos, con
  miniatura). Respondió «caducada» con una cuenta sin historias, con una
  cuenta inexistente y con una historia que ya no estaba, y funcionó también
  sin el módulo `…$Parameters` (con el id de respaldo). Ejecutado como
  marcador sobre una historia de video de la NBA, llevó a la herramienta con
  la historia lista. Su enlace (`&dl=1`) se descarga sin cookies (302 y
  luego 206 `video/mp4` como adjunto, 1,36 MB).
- Durante la investigación se abrió en el visor una historia pública de NASA,
  que quedó vista con la cuenta del dueño.
- Con una cuenta privada que el dueño sigue, y en la que está en Mejores
  amigos (sin abrir la historia en el visor): el botón respondió «privada»
  porque la cuenta lo es (`user.is_private: true`). Su carrete tenía dos
  historias normales (`audience: null`) y una de Mejores amigos
  (`audience: "besties"`), el valor que el botón filtra.
- **Sin verificar:** que el filtro de Mejores amigos salte en una cuenta
  pública (no había ninguna con una historia así; lo cubre la prueba
  unitaria, ya con el valor real), y pulsar un marcador real del navegador:
  el botón se probó ejecutando su código en la página.

## Riesgos

- Si Instagram cambia cómo carga las historias (otra consulta, otro modo de
  dar el id de la cuenta o los tokens), el botón falla hasta que se corrija
  aquí y el visitante lo guarde de nuevo. Un cambio solo del id del documento
  o de las variables internas no lo rompe, porque los lee de la página.
  `check:tools` no puede comprobar esta herramienta, porque necesita una
  sesión.
- En el móvil, la app de Instagram no ejecuta marcadores: hay que abrir la
  historia en el navegador, con la sesión iniciada allí.
- Para Instagram, las peticiones del botón son del propio visitante, con su
  sesión y su IP. Nuestro servidor no interviene.
