# Historias privadas de Instagram y Facebook con el botón MostSaver — diseño corto

Fecha: 2026-12-01 · Estado: implementado a petición del dueño, pendiente de su
revisión

Las líneas marcadas **(mi decisión)** son elecciones mías; el dueño puede
cambiarlas al revisar.

## Qué pidió el dueño

"Permite la descarga de historias privadas en Instagram y Facebook." El
2026-11-29, vistas las opciones, había elegido dejarlas fuera
(`2026-11-24-instagram-historias-design.md`,
`2026-11-29-facebook-historias-design.md`). Hoy esa regla cambia para las
historias que lee el botón MostSaver. Fuera del botón, "solo contenido público"
sigue igual.

## Qué cambia y qué no

- El botón entrega cualquier historia que la cuenta del visitante pueda ver,
  tal como se la enseña la propia red:
  - Instagram: cuentas públicas, cuentas privadas que sigue y Mejores amigos
    (`audience: "besties"`).
  - Facebook: públicas y para amigos, amigos y conexiones, listas
    personalizadas, mejores amigos y suscriptores, y las que llevan su propia
    fila de privacidad. **(mi decisión: las de suscriptores, que son de pago,
    entran también, porque la cuenta del visitante ya tiene acceso y Facebook
    las trata como una audiencia más. Dejarlas fuera es volver a filtrar
    `story_audience_mode === "SUBSCRIBERS"` en `facebook.ts` y añadir un
    error y su texto)**
- No cambia lo que protege al visitante y a los demás. El botón corre solo en
  el navegador del visitante, con su sesión; nada pasa por nuestro servidor;
  MostSaver no pide ni recibe contraseñas, cookies ni sesiones, y no usa
  cuentas propias. Por eso no puede traer una historia que esa cuenta no ve:
  Instagram deja al autor en `unviewable_authors_infos` (el botón responde
  "tu cuenta no puede verla") y Facebook no la pone en su página (responde "ya
  no está").
- Como antes, el botón solo lee: no marca la historia como vista. Abrirla en
  el visor de la red sí cuenta como vista.

## Diseño

### Los lectores

- `instagram.ts`: sin los filtros de `user.is_private` y de
  `audience: "besties"`. `private` queda solo para un autor que la cuenta no
  puede ver (cuenta privada que no sigue, o que le oculta sus historias).
- `facebook.ts`: sin el filtro de audiencia. El bucket completo se sigue
  reconociendo por tener `audience_mode`, sea cual sea su valor: la página
  trae también copias del bucket con solo los ids de sus historias. Un bucket
  sin historias responde `gone` (antes `private`). El error `private`
  desaparece de Facebook.

### La versión del botón y los marcadores guardados antes

- `STORY_BUTTON_VERSION` pasa a 2. La página acepta las versiones 1 y 2.
- Un marcador de la versión 1 sigue entregando historias públicas, pero ante
  una privada responde `private`, que ya no significaría lo mismo. La página
  lo muestra como `outdated`: "Tu marcador MostSaver es de una versión
  anterior, que solo traía historias públicas. Guarda el botón de nuevo…".
  **(mi decisión)** Ningún botón dice `outdated`: lo deduce la página.

### Textos

- En los 30 idiomas: las dos herramientas de historias (tarjeta, meta,
  entrada, qué funciona, límites y la FAQ sobre historias privadas), los hubs
  de Instagram y Facebook, la FAQ "¿Puedo descargar cualquier cosa?" y el dato
  "Sin cuenta" de la portada, los términos (qué hace MostSaver y tu
  responsabilidad, con la fecha de actualización), el pie, los errores del
  botón (`private` de Instagram con su nuevo sentido, `outdated` en las dos
  redes, sin el `private` de Facebook) y `llms.txt`.
- Los textos dicen siempre el límite ("que tu cuenta puede ver") y piden no
  volver a publicar ni pasar a otros una historia no pública sin permiso de su
  autor. **(mi decisión)**
- Las entradas de las herramientas conservan su largo (como mucho un 5 % más
  que antes). Con las primeras versiones, más largas, el video del botón
  bajaba de la primera pantalla en una computadora de 1280 × 800 (lo detectó
  la prueba e2e).
- Los cuatro videos del botón (español) terminaban en "Solo historias
  públicas". Ahora dicen "Públicas o privadas, si puedes verlas"; se
  renderizaron de nuevo y sus copias web también.

## Pruebas

- Unitarias del lector de Instagram: una cuenta privada que el visitante
  sigue y una historia de Mejores amigos se entregan (sola o con el resto del
  carrete); un autor que no puede ver responde `private`.
- Unitarias del lector de Facebook: cada audiencia de bucket (FRIENDS,
  FRIENDS_AND_CONNECTIONS, CUSTOM y una desconocida) y de historia
  (CLOSE_FRIENDS, SUBSCRIBERS, fila propia) se entrega; un bucket vacío
  responde `gone`.
- Unitarias del marcador: los dos lectores devuelven la versión 2; la
  versión 1 sigue entregando historias; su `private` pasa a `outdated`; un
  `private` de Facebook en la versión 2 y un `outdated` que diga un botón son
  `failed`.
- e2e: el `private` de Instagram muestra "Tu cuenta no puede ver…", y un
  marcador de la versión 1 que vuelve con `private` pide guardarlo de nuevo,
  en las dos redes.

## Verificación (1 de diciembre)

- Unitarias: todas pasan; `tsc` y ESLint, sin errores. e2e: 39 de 39.
- Videos: `check` de HyperFrames sin errores en las dos composiciones;
  revisados el fotograma final de los cuatro y fotogramas intermedios.
- En vivo, con permiso del dueño y su sesión en el navegador integrado, el
  mismo día. Se ejecutó el código real de cada lector en seco (con un
  `location` falso que recoge lo que el botón devolvería, sin navegar), sin
  abrir ninguna historia en el visor ni descargarla, y solo se leyeron
  recuentos, audiencias y tipos: ni nombres, ni enlaces, ni imágenes.
  - Instagram: de las 12 cuentas de la bandeja del dueño, una es privada y la
    sigue (una historia de video). El lector la entregó en la versión 2, con
    su miniatura y enlaces del CDN de Meta, desde el enlace de la cuenta y
    desde el de la historia, y pasa las reglas con que la página acepta lo que
    vuelve. Tras recargar, la bandeja seguía marcándola como no vista. No
    había ninguna historia de Mejores amigos activa: ese caso lo cubre la
    prueba unitaria, con el valor visto en vivo el 2026-11-24.
  - Facebook: de las 10 historias de la bandeja, 2 son solo para amigos
    (bucket `FRIENDS`, historia `DEFAULT`, un video cada una). Su página trae
    los datos con la misma forma que las públicas, y el lector entregó cada
    una por los tres caminos (enlace de la historia, historia en pantalla y
    enlace del bucket), con su miniatura y enlaces del CDN de Meta. No había
    historias activas para mejores amigos, listas personalizadas ni
    suscriptores: las cubren las pruebas unitarias.
- **Sin verificar:** el flujo completo hasta la página de MostSaver con una
  historia privada (mostraría su miniatura), que las pruebas e2e cubren con
  enlaces simulados, y descargar el archivo de una.

## Riesgos

- Privacidad de terceros: una historia no pública la compartió alguien con
  un público que eligió, y el botón no avisa al autor. Los textos piden no
  publicarla ni pasarla sin su permiso; MostSaver no puede impedirlo.
- Si Facebook diera otra forma a la página de una historia no pública (sin
  `audience_mode` en el bucket, por ejemplo), el botón respondería "ya no
  está". Comprobado en vivo solo con historias para amigos; las de mejores
  amigos, listas o suscriptores podrían llegar distintas.
- Los marcadores guardados antes de hoy siguen siendo de solo públicas hasta
  que el visitante los guarde de nuevo; el aviso `outdated` se lo pide.
