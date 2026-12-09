# Arquitectura

Documentación técnica del generador de pósters de curvas de nivel: cómo funciona,
por qué está hecho así y qué hay que saber antes de tocarlo. La guía de uso está
en [README.es.md](../README.es.md) / [README.md](../README.md).

## Origen y objetivo

La idea partió de [city-roads](https://anvaka.github.io/city-roads) (anvaka),
que dibuja todas las calles de una ciudad. Aquí el objetivo es otro:

- Un **póster imprimible** centrado en un pueblo pequeño (el caso de partida
  fue Molacillos, Zamora: 41.5823406, −5.6641425), donde el interés está en el
  **relieve** y no en el callejero.
- **Curvas de nivel limpias**, sin cotas ni símbolos, más cuerpos de agua.
  Después se añadieron zonas verdes, vías y mar.
- **Área delimitada a mano**, no circunscrita al término municipal.
- **Salida 100 % vectorial** para imprenta (SVG/PDF), incluido el pie con
  nombre y coordenadas.
- **Estilo copiado de un póster de referencia** (30×40 cm, «Zamora, España»):
  marco blanco, mapa y pie centrado. Por defecto A4.
- **Pensado para retocarse en Inkscape**: cada capa del interfaz es una capa
  separada en el SVG.

Se descartó clonar city-roads y se optó por una micro app propia: es más simple
y city-roads no resuelve ni las curvas ni el formato de póster.

## Visión general

Es una aplicación **100 % cliente**: un sitio estático sin backend. Las
librerías vienen de npm y `esbuild` las empaqueta en `dist/` (ya no se cargan
desde ningún CDN), así que **el código fuente necesita construirse**: el
`index.html` fuente no funciona abierto directamente. `npm run dev` construye,
vigila y sirve el sitio en local; `npm run build` genera `dist/` para publicar
(ver [Despliegue](#despliegue)). Los datos y mapas (teselas de elevación,
OpenFreeMap, Overpass, Nominatim, teselas base) sí se piden a servicios
externos.

```
index.html   maqueta, controles y estilos; enlaza app.css y carga el módulo app.js
core.js      lógica pura (sin DOM ni red): proyección, DEM, curvas, recortes,
             OSM → modelos, mar, montaje del SVG
app.js       interfaz y adaptadores (módulo ES, punto de entrada del empaquetado):
             Leaflet, descarga de teselas DEM, Overpass, fuentes, caché,
             permalink, exportación SVG/PDF
docs/        esta documentación y la imagen de ejemplo
scripts/build.mjs   construye dist/ con esbuild; con --dev/--preview lo sirve
test/        pruebas unitarias de core.js y prueba de humo (Playwright)
```

**Librerías** (npm, versiones fijadas en `package.json` y empaquetadas en `dist/`):

| Librería | Para qué |
|---|---|
| Leaflet 1.9.4 | Mapa interactivo para encuadrar. Su CSS e imágenes también salen de `dist/` |
| d3-contour 4.0.3 (+ d3-array) | Marching squares para las curvas de nivel |
| @mapbox/vector-tile 2.0.5 + pbf 4.0.2 | Decodificar teselas vectoriales (MVT). Se cargan con `import()` dinámico (trozo aparte) solo cuando se usan |
| opentype.js 1.3.4 | Convertir el texto del pie a trazados vectoriales |
| jsPDF 2.5.2 + svg2pdf.js 2.2.4 | Exportar el SVG a PDF vectorial en el navegador. Se cargan con `import()` dinámico solo al pulsar «Descargar PDF» |
| Fuente Jost 5.3.1 (@fontsource/jost) | Tipografía geométrica parecida a la del póster de referencia. El CSS y los ficheros WOFF/WOFF2 se sirven desde `dist/assets`; opentype.js lee los WOFF latinos de 400 y 500 |

### Separación core / app

Se siguen las reglas de arquitectura del usuario (núcleo sin E/S, adaptadores
finos y punto de entrada que solo conecta las piezas):

- **`core.js`** no toca ni el DOM ni la red. Recibe datos y devuelve datos o
  cadenas SVG. Las dependencias se inyectan: por ejemplo, `extractContours`
  recibe `contours` (de d3-contour) como argumento. Es un módulo ES con
  exportaciones con nombre (sin globales como `window.PosterCore`), así que
  **se puede probar en Node** sin navegador.
- **`app.js`** contiene los adaptadores (fetch de teselas, Overpass, fuentes,
  `localStorage`, `history`) y el cableado del interfaz.
- Ambos ficheros son módulos ES (`"type": "module"`); `app.js` importa `core.js`
  y las librerías, y esbuild los empaqueta.

## Flujo de datos

```
Leaflet + recuadro ──► frame {lat, lon, span}
                           │
             ┌─────────────┴───────────────┐
             ▼                             ▼
   DEM: planDem → teselas Terrarium    OSM: Overpass (agua, verde, vías)
   → decodificar → rellenar huecos      → parseOsm → modelos {water, green, roads}
   → cleanDem → raw (Float32Array)      → caché localStorage
             │                             │
             ▼                             │
   rerender(): gaussianBlur → extractContours (solo si cambian equidistancia/suavizado)
             │                             │
             ▼                             ▼
   contourPaths / waterPaths / greenPaths / roadPaths  (proyectar → recortar → simplificar)
             │
             ▼
   buildSvg → vista previa (innerHTML) → descarga SVG / PDF
```

**Dos niveles de trabajo:**

- **«Generar»** descarga datos: DEM y OSM para el encuadre.
- **`rerender()`** recalcula desde la caché en memoria (`cache`) con cada cambio
  de formulario. Las curvas solo se recalculan si cambian la equidistancia o el
  suavizado (`contourKey`). Cambiar colores, grosores, capas o texto solo vuelve
  a montar el SVG. Por eso la vista previa responde al instante.

## Geometría y proyección

- **Web Mercator** en «píxeles de zoom 0» (mundo = 256 unidades): `lonToX`,
  `latToY` y sus inversas.
- **El encuadre** se representa como `{lat, lon, span}`: centro y ancho en
  unidades de zoom 0. El alto se deduce de la proporción del área de mapa del
  póster, así que **el encuadre siempre coincide exactamente con el póster**.
- **`frameBox(frame, layout)`** devuelve los límites en zoom 0, la escala
  (mm por unidad), `toMM(x, y)` y los límites geográficos para Overpass.
- **Todo el SVG está en milímetros**: `viewBox="0 0 W H"` con
  `width="Wmm" height="Hmm"`, de modo que una unidad es un milímetro.
- **Recortes:**
  - Polilíneas: Liang–Barsky por segmento (`clipPolyline`), que parte la línea
    al salir y entrar del rectángulo.
  - Polígonos: Sutherland–Hodgman (`clipPolygon`).
  - No se usa `clipPath`: la geometría queda recortada de verdad. Así el SVG
    está limpio para Inkscape y no da problemas a svg2pdf ni a los RIP.
- **Simplificación:** Douglas–Peucker iterativo, con tolerancia de 0,03 mm en
  curvas y 0,02 mm en agua, verde y vías. Las coordenadas se redondean a
  0,01 mm.

## Maqueta del póster

Las proporciones se **midieron por píxeles** sobre la imagen de referencia
(papel de 605×808 px). Todo es relativo al **ancho** del papel `W`:

| Elemento | Valor |
|---|---|
| Marco blanco (márgenes laterales y superior) | 0,049·W |
| Pie (desde el borde inferior del mapa) | 0,17·W |
| Título: cuerpo / línea base bajo el mapa | 0,057·W / +0,084·W, interletrado 0,03 em, Jost 500 |
| Coordenadas: cuerpo / línea base | 0,0168·W / +0,126·W, interletrado 0,04 em, Jost 400 |

**Colores** muestreados de la imagen de referencia:

| Uso | Color |
|---|---|
| Fondo del mapa | `#eceae2` |
| Agua | `#a0c7bd` |
| Verde | `#b4cdaf` |
| Curvas (terracota de las carreteras del original) | `#ae7c61` |
| Texto | `#0e1111` |
| Papel | `#ffffff` |
| Vías | `#8c7b68` |
| Casco urbano (zona urbana del póster de referencia) | `#dcd3ce` |

Las vías no usan el terracota del original porque ya es el de las curvas y no
se distinguirían; se eligió un marrón más oscuro.

**Texto a trazados:** `textToPath` maqueta glifo a glifo con opentype.js
(avance + *kerning* + interletrado) y centra el resultado. Si la fuente no
carga, se recurre a un `<text>` normal con `font-family` Jost.

## Elevación (DEM)

**Fuente:** [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/),
formato **Terrarium** (PNG; `alt = R·256 + G + B/256 − 32768`). Permite CORS
(`Access-Control-Allow-Origin: *`). En España la fuente subyacente es **EU-DEM**,
de unos 25 m.

**Decisiones:**

- **Decodificación exacta.** Se usa
  `createImageBitmap(blob, {colorSpaceConversion: 'none', premultiplyAlpha: 'none'})`
  para que el navegador no aplique gestión de color ni premultiplicación, que
  corromperían los valores codificados en RGB.
- **Zoom máximo 13.** `chooseZoom` busca unos 1400 px de ancho y como mucho 160
  teselas. El zoom 13 equivale a unos 14 m/px a 40°N, ya por encima de la
  resolución real de EU-DEM.
  - Se probó el zoom 14: solo interpola y **tiene teselas enteras vacías**
    (nodata = −32768) y valores basura en el mar (−16854 m), por ejemplo junto
    al corte de 40°N cerca de Castellón.
  - El selector manual ofrece 11–13. Si un estado guardado trae otro valor, se
    usa el zoom automático.
- **Relleno de huecos.** Si una tesela tiene píxeles nodata (≤ −32000 o > 9000
  m), `fillFromAncestor` los rellena por interpolación bilineal desde la tesela
  antecesora (z−1 … z−4). Las teselas se cachean por clave durante la descarga
  para no repetir peticiones de antecesoras comunes.
- **`cleanDem`.** El nodata restante pasa a 0, y la batimetría se recorta a
  −10 m. Si no, al suavizar, las profundidades (a menudo erróneas) arrastrarían
  las curvas costeras hacia el mar.
- **Margen.** La rejilla se amplía `3·suavizado/mpp + 4` px por cada lado.
  Así el desenfoque no tiene efecto de borde y los anillos de d3 que siguen el
  contorno de la rejilla quedan fuera del recorte.
- **Suavizado.** Desenfoque gaussiano separable, con σ = suavizado en metros /
  metros por píxel. Así el parámetro no depende del zoom del DEM.
- **Curvas.** `d3.contours().smooth(true)` con umbrales múltiplos de la
  equidistancia y **solo por encima de 0 m**: la batimetría queda bajo el mar.
  Cada anillo se proyecta a mm, se descarta si mide menos que *Quitar anillos*,
  y luego se recorta y se simplifica. Las curvas maestras son los umbrales con
  `round(valor/equidistancia) % N == 0`.
- **`seaFraction`.** Es la fracción de la rejilla a ≤ 0 m. Se calcula al
  generar y sirve para decidir el mar cuando no hay costa en el encuadre.

## OpenStreetMap: fuentes de datos

Hay dos fuentes intercambiables (*Datos → Fuente*, campo `source`) que producen
**el mismo modelo** (`{water, green, roads, fillRule}`), así que el resto del
pipeline no distingue de dónde vienen los datos.

| Fuente | Adaptador | Parser (core) |
|---|---|---|
| `ofm` (por defecto) | `fetchMvt`: teselas vectoriales de OpenFreeMap | `parseMvt` |
| `overpass` | `fetchOverpass`: tres consultas a Overpass | `parseOsm` |
| `none` | — | Solo relieve |

### Por qué OpenFreeMap por defecto

Overpass público estuvo saturado durante buena parte del desarrollo (502, 504,
réplicas caídas, respuestas vacías con `remark`): un mismo póster podía tardar
minutos o salir sin agua. Alternativas evaluadas:

- **OpenFreeMap** (elegida): teselas vectoriales del esquema OpenMapTiles,
  gratis, sin clave, CORS `*`, servidas desde CDN, zoom máximo 14 con detalle
  casi completo. Cada tesela tarda de 30 a 150 ms; un encuadre de unos 6 km son
  unas 20 teselas, menos de un segundo en total. Incluye el mar como polígono
  (`water` con `class=ocean`), así que no hace falta reconstruirlo desde la
  costa.
- **VersaTiles** (esquema Shortbread) y **Protomaps**: viables, pero Protomaps
  alojado pide clave y Shortbread obligaría a escribir otro parser. No se usan.
- **MapTiler** y similares: piden clave.

Pérdidas frente a Overpass: OpenMapTiles agrupa `residential`, `unclassified` y
`living_street` en `class=minor`, que va a la capa *Calles*. Por debajo de
z14 se generaliza: desaparecen caminos, senderos y elementos pequeños. Overpass
se conserva como opción para quien necesite todo el detalle.

### Teselas vectoriales (`fetchMvt` / `parseMvt`)

- **TileJSON:** `https://tiles.openfreemap.org/planet` da la plantilla de URL
  versionada; se cachea en memoria y se vuelve a pedir si falla.
- **Zoom:** se usa z14 si el encuadre cabe en 150 teselas o menos; si no, se
  baja de zoom hasta que quepa (como mínimo z8) y el panel avisa de «detalle
  reducido».
- **Descarga:** hasta 8 teselas en paralelo; cada una con 3 intentos y espera
  creciente. Las respuestas 204/404 son teselas vacías. La caché HTTP del
  navegador hace de caché: no se usa `localStorage`.
- **Decodificación:** en el adaptador, de las capas `water`, `waterway`,
  `landcover`, `landuse` y `transportation`, a objetos planos
  `{type, props, geom}` en coordenadas de tesela (extent 4096). `parseMvt`
  (puro, se puede probar en Node) los convierte a lon/lat y los clasifica:

| Capa OMT | Regla | Destino |
|---|---|---|
| `water` | `class=ocean` | `water.sea` |
| `water` | cualquier otra salvo `swimming_pool` | `water.areas` |
| `waterway` | `class` ∈ river, canal, stream, drain, ditch | `water.lines` |
| `landcover` | `wood` → bosque; `grass` con subclase park/garden/recreation_ground → parques, scrub/heath → matorral, el resto → prados; `farmland` orchard/vineyard → frutales | `green` |
| `landuse` | `class=residential` | `roads.urban` |
| `transportation` | motorway…tertiary tal cual; `minor` → `residential`; `service`, `track`; `path` según subclase (footway, cycleway, steps, pedestrian…) | `roads.lines` con el `kind` de OSM, así que reutiliza `ROAD_GROUPS` y sus grosores |

- **Regla de relleno `nonzero`.** Los polígonos llegan recortados por tesela
  con un margen de solape. Con `evenodd`, las zonas solapadas se anularían y
  aparecerían agujeros. MVT garantiza la orientación (exteriores con área
  positiva y los huecos al revés), así que con `nonzero` los solapes suman y
  los huecos restan. El modelo lleva `fillRule` y `buildSvg` lo aplica a
  vegetación, láminas y casco urbano. El mar usa siempre `nonzero`: el de
  `seaPolygons` también tiene el mar en un sentido y las islas en el contrario
  (comprobado numéricamente: +4000 frente a −100).
- **Resultado visual.** No se ven costuras entre teselas, comprobado en
  Molacillos y en el Grau de Castellón. Las líneas sí quedan partidas por
  tesela, pero los extremos redondeados las hacen continuas.

## Overpass

### Consultas

**Tres consultas separadas** (`overpassQuery(bounds, {water, green, roads})`),
todas con `out geom`, que trae las coordenadas incrustadas y evita resolver
nodos:

| Parte | Etiquetas |
|---|---|
| `water` | `natural=water`, `landuse=reservoir`, `waterway=riverbank` (ways y relations); `waterway=river\|canal\|stream\|drain\|ditch`; `natural=coastline` |
| `green` | ver `GREEN_TAGS`: bosque (`landuse=forest`, `natural=wood`), parques (`leisure=park\|garden`, `landuse=recreation_ground`), prados (`landuse=grass\|meadow\|village_green`, `natural=grassland`), matorral (`natural=scrub\|heath`), frutales (`landuse=orchard\|vineyard`) |
| `roads` | `highway=` de los tipos de `ROAD_GROUPS`; `landuse=residential` (casco urbano) |

Se separan porque la consulta de verde es la más pesada y la que suele agotar el
tiempo del servidor. Así un fallo en ella no deja el póster sin ríos. Se piden
en orden (agua → verde → vías) y **cada parte se dibuja en cuanto llega**.

### Parseo (`parseOsm`)

Convierte a modelos `{water: {areas, lines, coast}, green: {kind: areas}, roads: {lines, urban}}`.
El orden de clasificación importa:

1. Una way con `waterway` lineal pasa a `water.lines`.
2. Con `natural=coastline` pasa a `water.coast`. Tiene que ir antes de la
   detección de áreas, porque las costas cerradas (islas) se tomarían si no
   por láminas de agua.
3. Con `highway` pasa a `roads.lines`.
4. Las ways cerradas y las relations se tratan como áreas. Para las relations,
   `assembleRings` une sus miembros extremo con extremo en anillos.
5. Cada área va a verde si su etiqueta está en `GREEN_TAGS`, al casco urbano
   si es `landuse=residential`, y a láminas de agua en otro caso.

Los anillos interiores no se distinguen de los exteriores: se dibujan con
`fill-rule="evenodd"`.

### Robustez

Overpass público está saturado con frecuencia: durante el desarrollo
`overpass-api.de` respondía con 502 *at capacity* y las réplicas con 500, 504 o
403. Medidas:

- **Servidores:** `overpass-api.de` → `overpass.private.coffee` →
  `overpass.kumi.systems`, por orden. Se probaron y descartaron
  `maps.mail.ru` (504), `overpass.openstreetmap.fr` (403, solo lista blanca) y
  `overpass.osm.jp` y `.ru` (sin respuesta).
- **Tiempos:** cada petición se corta a los 100 s (`AbortController`) y la
  consulta pide `[timeout:90]`.
- **Reintentos:** si fallan todos los servidores, se repite la ronda con esperas
  de 10, 20, 40 y 60 s, con cuenta atrás en el estado. Al final aparece el botón
  **Reintentar datos que faltan**, que solo repite lo que falló (no el DEM).
- **Respuestas no válidas.** Las que no son JSON (páginas HTML de error con
  código 200) se rechazan. **Las respuestas con `remark` de error también.**
  Overpass, al agotar el tiempo, puede devolver 200 con datos parciales o
  vacíos y un `remark: "runtime error: Query timed out…"`. Antes se guardaban en
  caché y el póster salía sin ríos de forma persistente.
- **Cancelación:** un contador `job` invalida las cargas anteriores al
  generar de nuevo.
- **Caché en `localStorage`** (`contour-poster-osm-v3`), una entrada por parte,
  de las 6 más recientes. Se piden datos de un área un 15 % mayor por lado, para
  que un retoque del encuadre reutilice la entrada (`contains(bounds)`). Si se
  llena la cuota, se descartan las entradas más antiguas.
  - Historial de versiones de la clave: v1 podía contener respuestas vacías; v2
    no traía la costa. Las claves antiguas se borran al cargar.
- **Overpass y los clientes no navegador.** `overpass-api.de` responde 406 a
  clientes sin User-Agent de navegador, y algunas réplicas piden un User-Agent
  significativo. Desde el navegador no hay problema; en las pruebas con Node
  hay que enviar `User-Agent`.

### Mar a partir de la costa (`seaPolygons`)

OSM **no tiene polígonos de mar**, solo líneas `natural=coastline` orientadas
con **la tierra a la izquierda y el agua a la derecha**. Algoritmo:

1. **`mergeChains`.** Une las ways de costa extremo con inicio (comparten
   orientación) en cadenas.
2. Proyecta a mm. Una cadena cerrada que queda entera dentro del encuadre es
   una **isla**. El resto se recorta al rectángulo con `clipPolyline`. Si una
   cadena cerrada empieza dentro del encuadre, el corte la parte por su inicio,
   y se vuelven a unir el último y el primer trozo.
3. Cada trozo entra y sale por el borde. Se calcula la **posición perimetral**
   de entrada y salida, recorriendo el borde en el sentido de las agujas del
   reloj en pantalla (y hacia abajo) desde la esquina superior izquierda.
4. **Construcción de los anillos:** desde la salida de un trozo se avanza por el
   borde en sentido horario hasta la entrada más cercana, añadiendo las
   esquinas que se pasan. Se repite hasta volver al trozo inicial. Con la y
   hacia abajo, recorrer con el interior a la derecha equivale al sentido
   horario en pantalla.
5. Las islas se añaden como anillos: con `evenodd` quedan como huecos.
6. **Sin trozos que crucen el encuadre**, el encuadre entero es mar si hay islas
   o si `allSea` (`seaFraction > 0.5`, del DEM). Si no, es tierra.

La construcción se verificó con casos sintéticos: costa en ambos sentidos,
costa partida en varias ways, isla, sin costa (mar y tierra) y corte de esquina.
También se probó en el Grau de Castellón (40, 0), donde los muelles del puerto
salen correctamente.

## Capas del SVG

`buildSvg` emite **una capa de Inkscape por cada casilla activa**, **aunque esté
vacía**, para que la estructura del documento refleje siempre la selección:

```xml
<g id="curvas" inkscape:groupmode="layer" inkscape:label="Curvas de nivel">…</g>
```

Los atributos de estilo van **en cada `<path>`**, no heredados del grupo. El
renderizador interno de ImageMagick no aplicaba el trazo heredado y algunos RIP
tampoco; el resultado es más robusto.

**Orden de dibujo**, de abajo arriba:

| Capa SVG (`id`) | Etiqueta |
|---|---|
| `papel` | Papel |
| `fondo-mapa` | Fondo del mapa |
| `verde-{forest,park,grass,scrub,orchard}` | Verde - … |
| `casco-urbano` | Casco urbano; si su casilla está desmarcada: «Casco urbano (oculta)» con `style="display:none"` |
| `curvas`, `curvas-maestras` | Curvas de nivel, Curvas maestras |
| `mar` | Agua - Mar |
| `agua-laminas` | Agua - Láminas |
| `agua-{ditch,drain,stream,canal,river}` | Agua - … |
| `vias-{path,track,service,street,minor,major}` | Senderos … Carreteras principales |
| `titulo`, `coordenadas` | Título, Coordenadas |

**Grosores base en mm** (A4), multiplicados por los factores del interfaz:

- **Agua:** río 1; canal 0,6; arroyo 0,4; desagüe y acequia 0,25.
- **Vías:** autovía o autopista 1; *trunk* 0,9; primaria 0,8; secundaria 0,7;
  terciaria 0,6; *unclassified* y residencial 0,45; peatonal 0,35; servicio
  0,25; camino 0,2; senderos 0,15. Los enlaces (`_link`) van algo más finos.

**Grupos de vías** (`ROAD_GROUPS`, de abajo arriba):

| Grupo | Tipos `highway` |
|---|---|
| Senderos | path, footway, cycleway, bridleway, steps |
| Caminos | track |
| Servicio | service |
| Calles | residential, living_street, pedestrian |
| Carreteras secundarias | unclassified, tertiary(_link), secondary(_link) |
| Carreteras principales | primary(_link), trunk(_link), motorway(_link) |

**Núcleo urbano.** Se discutieron tres opciones: filtrar solo por tipo (deja un
hueco donde la travesía cruza el pueblo), recortar por el casco urbano de OSM, o
dibujar el núcleo a mano. El usuario prefirió **incluirlo todo en capas
separadas y ajustarlo en Inkscape**. Por eso el casco urbano va siempre en el
SVG, listo para usarlo como recorte.

Al principio la capa iba **siempre oculta**, aunque su casilla estuviera
marcada, y eso confundía: la casilla parecía no hacer nada. Ahora la casilla
significa «visible en el póster». Si está marcada, se dibuja con un relleno
suave (`#dcd3ce`) debajo de las curvas y las vías. Si no, se emite oculta. Viene
desmarcada por defecto, para que el póster básico no cambie. svg2pdf respeta el
`display:none`, así que la capa oculta no sale en el PDF.

## Interfaz y estado de carga

**Búsqueda de lugares:** el campo *Título* sirve de buscador con Nominatim
(`searchPlaces` en `app.js`, `parsePlaces` en `core.js`). Solo se consulta al
pulsar «Buscar» o Intro: su política de uso prohíbe autocompletar. El texto del
título no se modifica; el zoom se ajusta al lugar, entre 11 y 14.
«Ir» (coordenadas) hace la búsqueda inversa y sí sustituye el título por
«POBLACIÓN, PAÍS» (`parsePlaceTitle`); mover el mapa no lo cambia.

**Interruptor de grupo:** el de cada cabecera activa o desactiva todas las capas
del grupo; con solo algunas activas se muestra a medias. No guarda estado propio
(se deduce de las capas), así que no aparece en el permalink.

**Pantallas estrechas** (≤ 900 px): en lugar de las tres columnas se muestra un
panel cada vez, elegido con las pestañas *Ajustes · Mapa · Póster*
(`body[data-view]`). Los paneles ocultos usan `visibility`, no `display`, para
que Leaflet conserve su tamaño y el encuadre no cambie al cambiar de pestaña.
El mapa tiene su propio botón «Generar», que lleva a la vista del póster, donde
están las descargas.

- **Distribución:** barra lateral (Póster, Datos, Capas, Ajustes avanzados
  plegables y barra de descarga fija), mapa con el recuadro y vista previa.
  Las capas van agrupadas (Fondo, Relieve, Agua, Vegetación, Vías y Texto),
  cada grupo con sus selectores de color, e interruptores en vez de casillas.
  Todos los `id` de los campos se conservaron, así que los permalinks antiguos
  siguen funcionando, salvo `useOsm`, sustituido por `source`.
- **Progreso por fuente:** el estado (`progress`) tiene cuatro entradas (dem,
  water, green y roads), cada una con un valor `off|loading|ok|error` y un
  mensaje. El panel *Datos* las muestra con un icono y un «micro-debug» de lo
  que se está haciendo («12/20 teselas», «consultando overpass-api.de…»,
  «servidor saturado; reintento 1/4 en 9 s») o un resumen final («55 cauces ·
  1 láminas»).
- **Bloqueo de capas:** mientras una fuente carga, los interruptores de su
  grupo (`.group[data-src]`) quedan desactivados y en un estado neutro, en
  gris y con la bola centrada: ni activados ni desactivados.
- **Descarga de pósters incompletos.** Al principio las descargas se
  bloqueaban hasta terminar todo y pedían confirmación con un diálogo si algo
  había fallado. El usuario prefirió **no bloquear**: la descarga está siempre
  disponible y una nota discreta bajo los botones avisa de que el póster
  puede estar incompleto, de qué falta o de que el encuadre cambió. La vista
  previa muestra además una etiqueta («Vista previa incompleta · cargando…»,
  «Póster incompleto · falta…», «La vista previa es del encuadre anterior»).
  Con eso el usuario decide.
- **Recuentos por capa:** junto a cada interruptor se muestra el número de
  trazados que la capa tiene dentro del encuadre. Se cuentan los `M` del path,
  calculando todas las capas aunque estén apagadas. Un 0 indica que la capa
  saldrá vacía.
- **Reintento:** «Reintentar datos que faltan» repite solo lo que falló. Con
  Overpass se saltan las partes que ya están en `ok`.
- **Cancelación:** un contador `job` invalida las cargas en curso al volver a
  generar.

## Exportación

- **SVG:** el mismo texto que se muestra en la vista previa, descargado como
  Blob.
- **PDF:** `jsPDF({unit: 'mm', format: [W, H]})` y `doc.svg(svgElement)`
  (svg2pdf.js) sobre el SVG de la vista previa, que ya está en el DOM. Al no
  haber `clipPath` ni texto (va convertido a trazados), la conversión es directa.
- **Nombre de fichero:** el título sin acentos convertido a *slug*, más el
  tamaño, por ejemplo `molacillos-espana-210x297.svg`.

## Estado, permalink y coordenadas

- **Serialización.** El estado se guarda como `URLSearchParams` en el hash:
  `#f=lat,lon,anchoMetros&campo=valor…`.
  - `f` es el **encuadre** (centro con 6 decimales y ancho en metros), no el
    zoom del mapa: así el enlace reproduce el mismo terreno con **cualquier
    tamaño de pantalla**. Al restaurar, `showFrame` calcula el zoom como
    `log2(anchoRecuadroPx / span)`, con `zoomSnap` a 0 de forma temporal.
  - Solo viajan los campos que difieren de los valores por defecto (leídos del
    HTML al arrancar), **salvo las coordenadas, que viajan siempre** porque son
    texto impreso. Si un enlace no las trae, se calculan a partir del encuadre.
  - Formato compacto: booleanos como `1`/`0` y colores sin `#`.
- **Persistencia.** `history.replaceState` en cada cambio (no crea entradas de
  historial) y la misma cadena en `localStorage` (`contour-poster-v2`).
- **Orden al cargar:** hash > `localStorage` > valores por defecto. Si el
  enlace trae encuadre, **el póster se genera solo**.
- **`hashchange`.** Pegar otro enlace en la misma pestaña no recarga la página.
  Se detecta el cambio, se restablecen los valores por defecto, se aplica el
  nuevo estado y se genera. Los cambios propios no lo disparan:
  `replaceState` no emite `hashchange` y además se compara con `lastHash`.
- **`frameState` (encuadre de referencia).** Se fija al restaurar y solo se
  relee del mapa cuando el usuario lo mueve. Sin ello, el redondeo a píxeles
  enteros de Leaflet desplazaba el centro unos 3 m en cada recarga o
  redimensionado, y el desfase se acumulaba.
- **Redimensionar la ventana** (`trackResize: false` más un manejador propio)
  conserva el mismo terreno: `invalidateSize`, y luego `showFrame(frameState)`.
  Cambiar el tamaño del póster conserva el centro y el ancho.
- **Bandera `restoring`.** Silencia `saveState` y el manejador de `moveend`
  mientras se aplica un estado, para que el `moveend` inicial no sobrescriba
  unas coordenadas editadas a mano.
- **Campo Coordenadas (único).** Al principio había dos campos: «Ubicación +
  Ir» para navegar y «Coordenadas» para el texto impreso. Eran redundantes, así
  que se fusionaron.
  - Cada `moveend` del usuario rellena el campo con `formatCoords` del centro
    del encuadre.
  - Escribir en él nunca mueve el mapa; solo cambia el texto del póster, hasta
    el siguiente movimiento.
  - El botón **Ir** es la única acción que lleva el campo al mapa:
    `parseCoords` acepta `lat,lon` decimal y el formato del póster
    (`41.58234°N / 5.66414°W`, con coma decimal y `O` como oeste). Con texto
    libre muestra un aviso y no hace nada.

## Despliegue

- **Repositorio:** [ldotlopez/geoposter](https://github.com/ldotlopez/geoposter).
- **Web:** <https://ldotlopez.github.io/geoposter/>, en GitHub Pages.
- **Método:** el workflow `.github/workflows/ci.yml` (los mismos jobs de
  comprobación y los de Pages), con la fuente de Pages configurada como
  «GitHub Actions». Es el método recomendado hoy en lugar de
  una rama `gh-pages`: no ensucia el historial con ficheros generados y el
  despliegue queda registrado en el entorno `github-pages`.
- **Funcionamiento:** el job `build` se ejecuta en cada *pull request*, en cada
  *push* a `main` y a mano (`workflow_dispatch`). Instala las dependencias de
  desarrollo (`npm ci`), ejecuta `npm run build` y publica `dist/` con
  `configure-pages`, `upload-pages-artifact` y `deploy-pages`.
- **Publicación solo tras la CI:** el job `deploy` espera a `Test`, `Lint`,
  `Smoke` y `build` (`needs: [test, lint, smoke, build]`) y solo se ejecuta en
  un *push* a `main` o con `workflow_dispatch` (`if: github.event_name !=
  'pull_request'`). Antes había dos workflows independientes (CI y Pages) y el
  despliegue podía terminar antes que la CI, o publicarse con la CI en rojo.
- **En las *pull requests*** se ejecutan las comprobaciones y el job `build`,
  pero no `deploy`, para que un fallo de la construcción o una actualización de
  Renovate de las acciones de Pages o de Node se detecte antes de llegar a
  `main`.
- **Construcción** (`scripts/build.mjs`; las librerías de ejecución son
  `dependencies`, el resto `devDependencies`):
  - **esbuild** empaqueta `app.js` (con `core.js` y las librerías) en formato
    ESM, minificado y con *source maps*, con *code splitting*: jsPDF + svg2pdf.js
    y @mapbox/vector-tile + pbf van en trozos (`dist/chunks/`) que se piden con
    `import()` solo cuando hacen falta. Sale `dist/app.js` y `dist/app.css`
    (CSS de Leaflet y de Jost). Las fuentes e imágenes (WOFF/WOFF2, PNG, SVG)
    se copian a `dist/assets/` con el cargador `file`; `app.js` importa los dos
    WOFF latinos para obtener su URL y dárselos a opentype.js.
  - `npm run dev` hace lo mismo con vigilancia (también de `index.html`) y sirve
    `dist/` en el puerto 8000; `npm run preview` construye una vez y sirve
    `dist/` en el 4173 (lo usa Playwright).
  - `index.html` se minifica con **html-minifier-terser**, incluidos su CSS y
    JS en línea.
  - `docs/` se copia tal cual.
  - `dist/` y `node_modules/` no se versionan.
- **Dos jobs** (`build` y `deploy`, que depende de `build` y de las
  comprobaciones). Con un solo job,
  `deploy-pages` llegó a buscar el artefacto 0,4 s después de subirlo y no lo
  encontró («No artifacts named github-pages»). Separados, el despliegue solo
  empieza cuando el artefacto ya está registrado.
- **Rutas:** todas las rutas son relativas (también las de `dist/assets`), así
  que la app funciona igual en `/geoposter/` que en local.

## Pruebas

### Integración continua

`.github/workflows/ci.yml` se ejecuta en cada *pull request* y en cada *push* a
`main` (y a mano con `workflow_dispatch`); además construye y publica el sitio
(ver [Despliegue](#despliegue)). Renovate fusiona automáticamente las
actualizaciones *patch* y *minor* cuando las comprobaciones de la rama pasan;
para que GitHub lo garantice, `Test`, `Lint`, `Smoke` y `build` deben ser
comprobaciones obligatorias en la protección de `main`:

- **`Test`:** `npm ci` y `npm test`, es decir, `node --test test/`. Las pruebas
  de `test/core.test.mjs` cargan `core.js` como módulo y cubren las funciones
  puras: proyección, coordenadas, maqueta, DEM, recortes, mar, Overpass, MVT,
  Nominatim y el montaje del SVG. `extractContours` usa `d3-contour` de npm,
  la misma dependencia que empaqueta la app.
- **`Lint`:** `npm ci`, `npm run check` (`node --check` de `core.js`, `app.js` y
  `scripts/build.mjs`) y `actionlint` sobre los workflows.
- **`Smoke`:** `npm ci`, `npx playwright install --with-deps chromium` y
  `npm run test:smoke`. `test/smoke.spec.mjs` (Playwright, solo Chromium)
  arranca `npm run preview`, es decir, el sitio construido en `dist/`, y bloquea
  toda petición que no sea local. Los servicios de datos se sustituyen por
  respuestas sintéticas: teselas Terrarium con una colina suave, TileJSON y
  teselas de OpenFreeMap vacías (así se cargan @mapbox/vector-tile y pbf),
  Overpass y Nominatim mínimos y teselas base de un píxel. La prueba pulsa
  «Generar», comprueba que la capa `<g id="curvas"` tiene trazados, espera a que
  relieve, agua, vegetación y vías terminen bien (así se ejercitan
  @mapbox/vector-tile y pbf), exige que el título y el subtítulo sean trazados
  (sin `<text>`, es decir, que las fuentes Jost cargan), que no haya errores ni
  avisos de consola ni de página, y descarga el SVG y el PDF (empiezan por
  `<svg` y `%PDF`). Cubre lo que las pruebas unitarias no ven, para que el
  *automerge* de Renovate sea seguro con las librerías de ejecución. Si falla,
  el job sube el informe de Playwright como artefacto.
- **`build`** (ver [Despliegue](#despliegue)): ejecuta `npm run build` y sube
  `dist/` como artefacto de Pages sin publicarlo.
- **`deploy`:** publica el artefacto solo cuando `Test`, `Lint`, `Smoke` y
  `build` han pasado, y solo fuera de las *pull requests*.

`app.js` (DOM, red, Leaflet) solo se cubre con la prueba de humo, no con pruebas unitarias.

### Verificación manual

Durante el desarrollo también se verificó así:

- **Núcleo en Node.** Se carga `core.js` y se ejecuta el
  pipeline completo con datos reales: `pngjs` para decodificar teselas,
  `d3-contour` y `opentype.js` de npm. Las dependencias se instalaron en un
  directorio temporal, no en el proyecto. También pruebas unitarias sintéticas
  de `seaPolygons` y `fillFromAncestor`.
- **Navegador.** Firefox *headless* manejado con **WebDriver BiDi**
  (`--remote-debugging-port`) desde un script de Node con el `WebSocket`
  nativo: carga de la página, pulsar «Generar», esperar a OSM, desmarcar capas,
  leer las etiquetas de capa del SVG, descargar el PDF, comprobar el permalink
  (recarga real, otro tamaño de ventana, `hashchange`) y hacer capturas.
  - Avisos para repetirlo: solo se admite **una sesión BiDi** por instancia,
    así que hay que lanzar un Firefox nuevo para cada prueba. Las descargas
    (PDF) van a `~/Downloads`. Las rutas relativas de las capturas se resuelven
    contra el directorio de trabajo.
- **Renderizado del SVG.** El renderizador interno de ImageMagick no es fiable
  con estilos heredados. Firefox *headless* (`--screenshot`) sí lo es.

**Casos de prueba de referencia:**

- Molacillos (41.5823406, −5.6641425), encuadre de unos 6 km: altitud
  628–721 m, unas 18–19 curvas cada 5 m. OSM: río Valderaduey, canales, 408
  vías, 4 polígonos de casco urbano y ninguna zona de bosque ni parque.
- Grau de Castellón (40, 0): costa, puerto y teselas de zoom 14 vacías.

## Problemas conocidos e ideas pendientes

- **Fuentes de relieve más finas.** El IGN (MDT05, MDT02) mejoraría mucho la
  resolución en España, pero exige un servicio WCS o descargas por hoja y
  gestionar CORS. Hoy no se usa.
- **Dependencia de Overpass.** Si los servidores públicos siguen saturados,
  habría que añadir un servidor propio o permitir importar un fichero OSM o
  GeoJSON local.
- **Calles diminutas en encuadres amplios.** En un encuadre de 6 km un pueblo
  pequeño ocupa muy poco. Se resuelve acercando el encuadre o subiendo el
  grosor de las vías.
- **Dibujar el núcleo urbano a mano en el mapa** (opción 3 de la discusión) no
  está implementado: se hace en Inkscape.
- **Islas en lagos interiores** y polígonos de mar muy complejos: no se han
  probado más allá de los casos descritos.
- **El interfaz solo está en español.**
