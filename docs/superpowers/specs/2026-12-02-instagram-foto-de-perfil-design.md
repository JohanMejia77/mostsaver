# Fotos de perfil de Instagram con el botón MostSaver — diseño corto

Fecha: 2026-12-02 · Estado: implementado a petición del dueño, pendiente de su
revisión

Las líneas marcadas **(mi decisión)** son elecciones mías; el dueño puede
cambiarlas al revisar.

## Qué pidió el dueño

"Implement profile picture download from Instagram." Hasta hoy la herramienta
de fotos de Instagram listaba las fotos de perfil entre lo que no admite.

Instagram ya no enseña perfiles sin sesión, así que se le ofrecieron tres
caminos:

- el botón MostSaver, como las historias;
- una cuenta de Instagram en el servidor;
- esperar.

Eligió el botón: "MostSaver button (Recommended)". La cuenta en el servidor ya
la había descartado para las historias: se puede limitar o bloquear, y
obligaría a guardar cookies de una cuenta.

## Lo comprobado en vivo (2 de diciembre)

### Sin sesión

- `instagram.com/<usuario>/` lleva a `/accounts/login/…is_from_rle`, tanto con
  curl como con un navegador real.
- `web_profile_info`, la API que usaban los descargadores, responde 404.

### Con sesión

Se probó con la sesión del dueño en el navegador integrado, solo en perfiles
públicos de marcas (NASA, National Geographic, Instagram).

- La página del perfil, pedida con `Accept: text/html`, trae
  `"page_id":"profilePage_<id>"`.
- Instagram usa la consulta GraphQL `PolarisProfilePageContentQuery`:
  - Su documento era el `29609640381972919`, leído del módulo
    `PolarisProfilePageContentQuery$Parameters`.
  - Toma `enable_integrity_filters`, `id` y 8 variables provistas.
  - Su `data.user` trae `hd_profile_pic_url_info.url`, `profile_pic_url`
    (150 px), `username`, `pk` e `is_private`.
  - `hd_profile_pic_url_info` solo trae la dirección, sin tamaño ni otras
    versiones: es la única copia mayor de 150 px que guarda Instagram. Medía
    1080 × 1080 para NASA y para la cuenta de Instagram, y 400 × 400 para
    National Geographic.
  - `data.viewer` es la cuenta del visitante: el botón no lo lee.
- `has_profile_pic` no es fiable: vale `null` para National Geographic, que sí
  tiene foto.
- Un usuario que no existe responde 200 con el título "Instagram" y sin
  `profilePage_`.

### El CDN

- Sirve la foto (200, `image/jpeg`) sin cookies y con
  `Access-Control-Allow-Origin: *`.
- Con `dl=1` la manda como adjunto (`content-disposition: attachment`).

## Diseño

### La herramienta

- `instagram-profile` es una herramienta nueva, de tipo `profile` y motor
  `browser`, en `/es/instagram/descargar-foto-de-perfil` y
  `/en/instagram/profile-picture-downloader`. **(mi decisión: una herramienta
  propia y no una opción de la de fotos, porque no tiene campo y se busca con
  otras palabras: "foto de perfil")**
- Como en las historias, el servidor solo responde `login_required`. Pasa lo
  mismo con un perfil pegado en otra herramienta de Instagram, que además
  enlaza a esta.
- La portada lleva un perfil pegado a esta herramienta.
- `classify.ts` reconoce un perfil con `INSTAGRAM_PROFILE_PATH`
  (`src/lib/url/instagram-profile.ts`), que acepta:
  - `/<usuario>/` y las pestañas `reels`, `tagged`, `saved`, `followers` y
    `following`;
  - nunca las rutas propias de Instagram (`p`, `reel`, `stories`, `explore`,
    `accounts`…).
- La página no tiene campo, como las historias. Muestra el panel del botón con
  sus pasos para perfiles y, si llegó un perfil pegado, el enlace "Abrir este
  perfil en Instagram".
- Desde el 3 de diciembre, los videos explicativos del botón ocupan el lugar del
  campo, como en las historias (ver "Los videos").

### El lector

`src/lib/story-button/instagram-profile.ts` lee la foto en instagram.com:

1. Comprueba que está en un perfil y con la sesión iniciada (la cookie
   `ds_user_id`).
2. Pide la página del perfil para sacar el id de la cuenta.
3. Hace la misma consulta que la web de Instagram, con el documento y las
   variables del módulo de la página. Si el módulo no está, usa los de hoy.
4. Comprueba que la respuesta es de esa cuenta (`pk`).
5. Devuelve `hd_profile_pic_url_info.url`, o `profile_pic_url` si no hay otra.

Errores:

- `signed_out`: no hay sesión.
- `gone`: el perfil no existe o no se le muestra al visitante.
- `not_profile`: no se pulsó en un perfil.
- `failed`: lo demás.

**(mi decisión)** No filtra cuentas privadas: Instagram enseña su foto a
cualquiera que abra el perfil.

### El botón, versión 3

- `STORY_BUTTON_VERSION` pasa a 3. Sigue siendo un solo botón para todas las
  herramientas, y su código lleva la dirección de cada una por id
  (`instagram-story`, `instagram-profile`, `facebook-story`).
- En instagram.com elige el lector por la página:
  - una historia va a Historias;
  - un perfil va a Fotos de perfil;
  - otra página va a la herramienta desde la que se guardó, si es de
    Instagram.
- Vuelve con `#igp=` y `{v, u, p}`: el usuario y la foto.
- La página solo acepta, como en las historias, un enlace `https` del CDN de
  Meta (`*.cdninstagram.com`, `*.fbcdn.net`). Le añade `dl=1` y lo muestra
  como una foto lista para descargar. Nada pasa por nuestro servidor.
- El archivo se llama como en el CDN, o `<usuario>.jpg` si ese nombre no
  sirve. **(mi decisión)**

### Los marcadores guardados antes

- Un botón de la versión 1 o 2 no conoce los perfiles. En un perfil ejecuta el
  lector de historias, que vuelve a Historias de Instagram con `not_story`.
- La página lo muestra como `not_story_outdated`: "Pulsa el botón con una
  historia abierta… Para las fotos de perfil, tu marcador es de una versión
  anterior: guarda el botón de nuevo…", con el enlace "Ir a Fotos de perfil de
  Instagram". **(mi decisión)**
- Las historias siguen llegando con los botones de las versiones 1 y 2.

### Los videos (3 de diciembre)

Hay dos por idioma y la página elige por el puntero: el vertical enseña el flujo
del teléfono y el horizontal, el de la computadora. Están en español y en inglés;
los demás idiomas ven los ingleses.

- Salen de las composiciones de los videos de las historias
  (`video/story-button/`), con `kind: profile`. Los videos de las historias no
  cambiaron.
- La cuenta, "Luna", es inventada y su foto es un gato dibujado. Su dirección se
  ve solo como `instagram.com/…`.
- Cierran con "Al mayor tamaño que guarda Instagram", que es lo que la
  herramienta ya dice. No mencionan las cuentas privadas, porque sus textos no
  las prometen.
- `STORY_VIDEO_LOCALES` y `storyVideos()` van por herramienta
  (`instagram-story`, `instagram-profile`, `facebook-story`) y ya no por red.
- **(mi decisión)** Se acortó la entrada de la herramienta en nueve idiomas (de,
  el, it, ja, nl, pl, pt, ru y uk). Con cinco líneas, el final del video quedaba
  cortado hasta 17 px en una pantalla de 1280 × 800.

### Textos

En los 30 idiomas:

- la herramienta nueva: tarjeta, meta, entrada, pasos, qué admite, límites y 5
  preguntas;
- el panel del botón para perfiles (cuerpo, pasos, pista del teléfono,
  errores) y el aviso de que el servidor no puede leer perfiles;
- `not_story_outdated`;
- el límite de la herramienta de fotos: "Destacadas, y fotos de perfil, que
  tienen su propia herramienta";
- la entrada y la descripción del hub de Instagram;
- la pregunta de la portada "¿Tengo que iniciar sesión en mis redes?";
- "Qué hace MostSaver" en los términos y "El botón MostSaver" en la
  privacidad, con la fecha de actualización (2 de diciembre de 2026);
- `llms.txt`.

Dos decisiones sobre los textos:

- **(mi decisión)** No prometen las fotos de cuentas privadas, porque no se
  comprobaron en vivo. Dicen "cualquier cuenta que puedas abrir en
  instagram.com".
- **(mi decisión)** La última pregunta pide no publicar ni usar la foto sin
  permiso de su dueño, porque suele mostrar a una persona.

Los pasos del panel se movieron de `storyButton.stepTitles` a cada herramienta
(`instagram`, `instagramProfile`, `facebook`), y `openStory` pasó a ser
`open`.

## Pruebas

### Unitarias

- `instagram-profile.test.ts` (11): el camino feliz, las pestañas y las
  mayúsculas, una cuenta privada, la foto pequeña cuando falta la grande, el
  módulo ausente (documento y variables de reserva), `not_profile`,
  `signed_out`, `gone`, la guarda `for (;;);`, los fallos y un enlace fuera
  del CDN.
- `story-button.test.ts`:
  - el ruteo por página y por sitio;
  - la versión 3;
  - `#igp=` aceptado y rechazado;
  - el resultado de un perfil;
  - los marcadores 1 y 2, con su `not_story` que pasa a `not_story_outdated`.
- `url.test.ts` y `resolve.test.ts`: los perfiles se clasifican y se mandan a
  su herramienta.
- `registry.test.ts`: 10 herramientas y los slugs nuevos.
- `seo.test.ts`: 16 páginas por idioma en el sitemap.

### e2e

- La página de la herramienta: sin campo, con sus videos (desde el 3 de
  diciembre) y con el código del botón.
- Un perfil pegado en la portada y otro en Fotos.
- El botón que vuelve con una foto (descarga con `dl=1`).
- El botón que vuelve con `gone` o con un enlace ajeno.
- Un marcador de la versión 2 pulsado fuera de una historia.

## Verificación (2 de diciembre)

### Pruebas

- Unitarias: 449 pasan (`bun test src/lib services`); `tsc` y ESLint, sin
  errores.
- e2e: 44 de 44.
- Ancho de los textos: en los 30 idiomas, las meta descripciones nuevas miden
  entre 120 y 160 y los títulos 60 o menos.

### La página

En el navegador integrado, contra el servidor de desarrollo:

- Español, inglés y árabe (de derecha a izquierda).
- Teléfono de 375 × 667 y computadora de 1280 × 800.
- Sin errores en la consola.

Medidas en el teléfono, antes de los videos del 3 de diciembre:

- El panel del botón empieza en la primera pantalla, a 449 px.
- El botón MostSaver queda unos 130 px por debajo, como en las historias,
  donde ese sitio lo ocupa el video.

En la computadora, el panel va junto al título y el botón queda en la primera
pantalla.

### En vivo, con la sesión del dueño

Se probó el mismo día en el navegador integrado, solo en perfiles públicos de
marcas:

- Se tomó el código del botón de la página y se comprobó que es idéntico, por
  SHA-256, al que genera el repositorio. Ese código se ejecutó en
  instagram.com.
- **En seco**, con un `location` falso que recoge a dónde volvería el botón,
  sin navegar:
  - `/nasa/`, `/natgeo/`, `/instagram/` y `/nasa/tagged/` vuelven con `#igp=`,
    la versión 3, el usuario y una foto de `scontent.cdninstagram.com`. Las
    fotos miden 1080, 400, 1080 y 1080 px de lado. El CDN responde 200
    `image/jpeg` con `dl=1` y sin cookies.
  - Un usuario que no existe responde `gone`.
  - `/explore/` y una publicación (`/p/…`) responden `not_profile`.
  - El documento de la consulta seguía siendo el `29609640381972919`, con 8
    variables provistas.
- **De verdad**, en `/nasa/`: el navegador volvió a
  `/es/instagram/descargar-foto-de-perfil` y la página leyó lo que traía y
  limpió la dirección. Mostró "Listo para descargar" con la foto de
  1080 × 1080, el nombre de archivo del CDN y el enlace con `dl=1`.
- No se pulsó Descargar, para no bajar un archivo sin permiso. Que el CDN lo
  manda como adjunto con `dl=1` se comprobó antes, el mismo día.
- **Sin verificar:**
  - la foto de una cuenta privada, que el lector no filtra pero los textos no
    prometen;
  - una cuenta sin foto;
  - un marcador real de la versión 2 pulsado en un perfil (lo cubren las
    pruebas unitarias y la e2e).

## Verificación de los videos (3 de diciembre)

- Unitarias: 450 pasan y 10 se omiten (`bun test src/lib services`); `tsc` y
  ESLint, sin errores.
- e2e: 46 de 46, dos veces seguidas. Antes fallaba una, distinta en cada pasada:
  la suite hace 21 peticiones a `/api/resolve` y el sitio admite 20 por minuto por
  visitante. Ahora cada prueba es un visitante distinto.
- `hyperframes check`: sin errores, ni en las composiciones ni en las cuatro
  variantes de fotos de perfil. Los fotogramas de los cuatro videos se revisaron.
- En los 30 idiomas, contra el servidor de desarrollo, el video está siempre en la
  primera pantalla: en un teléfono de 375 × 667 empieza a 350-471 px (410 en
  español) y en una computadora de 1280 × 800 termina a 696-786 px.

## Riesgos

- Instagram puede cambiar la consulta. El documento y las variables se leen de
  la página, así que un cambio de versión no rompe el botón; un cambio de
  forma, sí. El botón respondería `failed`.
- Una cuenta sin foto entrega la silueta gris por defecto de Instagram: no hay
  un dato fiable para saberlo (`has_profile_pic`).
- Los marcadores guardados antes de hoy no traen fotos de perfil hasta que el
  visitante guarda el botón de nuevo. El aviso `not_story_outdated` se lo
  pide.
