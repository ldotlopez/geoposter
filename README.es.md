# GeoPoster

**▶ Úsalo en línea: <https://ldotlopez.github.io/geoposter/>** (se publica
automáticamente desde la rama `main`)

*[English version](README.md)*

Micro app web para crear **pósters cartográficos imprimibles** de cualquier lugar:
curvas de nivel, agua, vegetación y vías, con un marco blanco y un pie con el
nombre del sitio y sus coordenadas. Está pensada para pueblos pequeños, donde el
relieve cuenta más que el callejero.

El área no se limita a un término municipal: tú decides el encuadre a mano sobre
el mapa. El resultado es **100 % vectorial**: SVG con capas de Inkscape o PDF, y
el texto convertido a trazados, listo para imprenta.

![Estilo del póster: marco blanco, mapa, título y coordenadas](docs/poster-example.png)

## Qué hace

- **Curvas de nivel** calculadas en tu navegador a partir de un modelo digital
  del terreno (EU-DEM, unos 25 m de resolución), con equidistancia, curvas
  maestras y suavizado ajustables. Sin números ni símbolos: solo líneas.
- **Agua** de OpenStreetMap: mar, embalses y lagos, ríos, canales, arroyos,
  acequias y desagües.
- **Vegetación** de OpenStreetMap: bosque, parques, prados, matorral y frutales.
- **Vías** de OpenStreetMap separadas por tipo (carreteras, calles, caminos,
  senderos) y el casco urbano.
- **Pie del póster** con título y coordenadas, en las proporciones y colores de
  un póster de referencia.
- **Vista previa en vivo**: al activar o desactivar capas, o al cambiar colores
  y grosores, el póster se redibuja al instante. Cada capa indica cuántos
  elementos tiene en el encuadre.
- **Progreso visible**: el panel *Datos* muestra qué fuente se está cargando y
  de dónde. Mientras tanto, los interruptores de esas capas quedan en gris (ni
  activados ni desactivados) y, junto a los botones de descarga, una nota avisa
  de que el póster puede estar incompleto. Puedes descargar igualmente.
- **Exportación** a SVG (una capa de Inkscape por cada capa activa) y a PDF.
- **Permalink**: la URL guarda el encuadre y todos los ajustes.

No necesita servidor propio ni cuentas: todo se calcula en el navegador con
datos públicos.

## Cómo se usa

### Arrancarla

**En línea:** <https://ldotlopez.github.io/geoposter/>, sin instalar nada.

**En local** (Node 22+): las librerías se empaquetan con esbuild, así que el
código fuente necesita un paso de construcción. `npm run dev` construye, vigila
los cambios y sirve `dist/`:

```sh
npm ci && npm run dev
# abre http://localhost:8000
```

Necesita conexión a internet (mapas y datos). `npm run build` genera en `dist/`
el sitio minificado que se publica en GitHub Pages.

**Pruebas** (Node 22+, tras `npm ci`):

```sh
npm test               # pruebas unitarias de core.js
npm run test:smoke     # prueba de humo en navegador (Playwright); una vez: npx playwright install chromium
npm run check          # sintaxis de los scripts
```

### Crear un póster

En el móvil se ve un panel cada vez: se cambia con las pestañas **Ajustes**,
**Mapa** y **Póster** de la parte inferior.

1. **Busca el sitio.** Escribe su nombre en el campo *Título* y pulsa **Buscar**
   o Intro (si hay varios, elige de la lista); o escribe unas coordenadas en el
   campo *Coordenadas*
   (`41.58,-5.66` o `41.58°N / 5.66°W`) y pulsa **Ir**, o navega por el mapa.
2. **Encuadra.** El recuadro rojo es exactamente lo que saldrá en el póster.
   Mueve el mapa y haz zoom hasta que te guste. Su proporción se ajusta al
   tamaño de póster elegido (A4 por defecto).
3. **Pulsa «Generar».** El panel *Datos* muestra el estado de cada fuente
   (relieve, agua, vegetación y vías): en curso (con el detalle de lo que está
   haciendo), lista con un resumen, o con error. Las curvas aparecen enseguida y
   el resto se añade al llegar.
4. **Ajusta.** Activa o desactiva capas, una a una o el grupo entero con el
   interruptor junto a su nombre, y cambia colores (los círculos de cada
   grupo), equidistancia o grosores (*Ajustes avanzados*). La vista previa se
   actualiza sin volver a descargar nada.
5. **Pon el texto.** El *Título* es libre. El campo *Coordenadas* se rellena
   solo con el centro del encuadre cada vez que mueves el mapa. Puedes editarlo
   con cualquier texto: escribir en él no mueve el mapa, solo cambia lo que dice
   el póster. Solo el botón **Ir** centra el mapa en lo que haya escrito, y
   además pone como título el nombre de la población de ese punto.
6. **Descarga** en **SVG** (para retocar en Inkscape) o en **PDF** (para
   imprimir). Si aún falta algo por cargar, o algo falló, la nota bajo los
   botones lo indica.

Si mueves el encuadre después de generar, la vista previa avisa de que
corresponde al encuadre anterior: pulsa **Generar** otra vez.

### Fuente de datos

En *Datos → Fuente* eliges de dónde salen el agua, la vegetación y las vías:

| Fuente | Cómo es | Cuándo usarla |
|---|---|---|
| **OpenFreeMap** (por defecto) | Teselas vectoriales de OpenStreetMap servidas desde CDN. Carga en uno o dos segundos y no se satura | Casi siempre |
| **Overpass** | Consulta directa a OpenStreetMap, con todos los detalles | Si necesitas separar calles de carreteras locales, o te falta algo. A menudo está saturado y puede tardar minutos o fallar |
| **Ninguna** | Solo relieve | Pósters de curvas puras |

Diferencias de OpenFreeMap: las calles y las carreteras locales sin clasificar
vienen juntas en la capa *Calles*. Además, en encuadres muy grandes (decenas de
kilómetros) usa menos detalle y pueden desaparecer caminos, senderos y
elementos pequeños; el panel lo indica como «detalle reducido».

Si una carga falla, pulsa **Reintentar datos que faltan**: solo vuelve a pedir lo
que falló.

### Retocar en Inkscape

Cada capa activa en la interfaz es una capa con nombre en el SVG, en orden de
dibujo, aunque esté vacía. Así puedes ocultarla, borrarla o cambiarle el estilo
con comodidad.

Para quedarte solo con las calles del pueblo:

1. Muestra la capa **Casco urbano**. Si la dejaste desactivada en la app, está
   en el SVG igualmente, solo que oculta.
2. Agrupa las vías que quieras recortar, con una copia del polígono del casco encima.
3. Usa *Objeto → Recorte → Establecer recorte*.

### Compartir o guardar un diseño

La dirección de la página (`…/geoposter/#f=…`) cambia con cada ajuste.
Copiándola tienes un **permalink**: al abrirlo se reproduce el mismo encuadre,
en cualquier tamaño de pantalla, con los mismos ajustes, y el póster se genera
solo. Si abres la página sin `#…`, se recupera tu última sesión.

## Capas

| Grupo | Capa | Qué incluye | Por defecto | Notas |
|---|---|---|:---:|---|
| Relieve | **Curvas** | Curvas de nivel cada *equidistancia* metros (5 m por defecto) | ✔ | Solo por encima de 0 m. Se eliminan los anillos más pequeños que *Quitar anillos* |
| Relieve | **Maestras** | Una de cada *N* curvas (cada 25 m por defecto), más gruesa | ✔ | *Maestra cada N* = 0 las desactiva |
| Agua | **Mar** | El mar | ✔ | Las islas quedan como huecos |
| Agua | **Embalses y lagos** | Embalses, lagos, lagunas, balsas y cauces anchos (polígonos) | ✔ | Sin piscinas |
| Agua | **Ríos** | Ríos (líneas) | ✔ | La línea de agua más gruesa |
| Agua | **Canales** | Canales | ✔ | |
| Agua | **Arroyos** | Arroyos y regatos | ✔ | Muchos son intermitentes |
| Agua | **Acequias** | Acequias | ✔ | Muy numerosas en zonas de regadío |
| Agua | **Desagües** | Desagües y drenajes | | Muy numerosos en zonas de regadío |
| Vegetación | **Bosque** | Bosques y arboledas | ✔ | |
| Vegetación | **Parques** | Parques, jardines y zonas recreativas | ✔ | |
| Vegetación | **Prados** | Prados, praderas y césped | ✔ | |
| Vegetación | **Matorral** | Matorral y brezal | ✔ | |
| Vegetación | **Frutales y viña** | Frutales y viñedos | ✔ | |
| Vías | **Carreteras princ.** | Autopistas, autovías y carreteras principales | | La línea más gruesa |
| Vías | **Carreteras sec.** | Carreteras secundarias y terciarias (y locales con Overpass) | | Incluye travesías de pueblos |
| Vías | **Calles** | Calles residenciales, de coexistencia y peatonales (y locales con OpenFreeMap) | | La trama del pueblo |
| Vías | **Servicio** | Accesos, aparcamientos, patios | | |
| Vías | **Caminos** | Caminos agrícolas y forestales | | Muy numerosos en zonas rurales |
| Vías | **Senderos** | Sendas, aceras, carriles bici, escaleras | | La línea más fina |
| Vías | **Casco urbano** | Suelo residencial: la mancha urbana de cada pueblo, con relleno suave bajo las calles | | Desactivada, va igualmente en el SVG como capa **oculta**, como plantilla de recorte |
| Texto | **Título** | Nombre del lugar | ✔ | Texto convertido a trazados |
| Texto | **Coordenadas** | Texto bajo el título | ✔ | Texto convertido a trazados |

El número junto a cada capa es la cantidad de elementos que tiene dentro del
encuadre: un 0 significa que esa capa saldrá vacía. Las capas de agua,
vegetación y vías dependen de lo que esté cartografiado en OpenStreetMap; en
pueblos pequeños es normal que algunas estén vacías.

## Ajustes

| Ajuste | Para qué sirve |
|---|---|
| Tamaño | A4 (por defecto), A3, A2, 30×40, 40×50, 50×70, 61×91 cm o personalizado |
| Colores | Los círculos junto a cada grupo: papel y fondo, curvas, agua, vegetación, vías, casco urbano y texto |
| Equidistancia (m) | Separación en altura entre curvas. En terreno llano, de 2 a 5 m; en montaña, de 10 a 25 m |
| Maestra cada N | Cada cuántas curvas se dibuja una más gruesa |
| Suavizado (m) | Suaviza el relieve antes de trazar: más valor, curvas más limpias y menos detalle |
| Quitar anillos < mm | Elimina los circulitos pequeños, que suelen ser ruido |
| Grosores y factores | Grosor de curvas y maestras en mm; factores multiplicadores para ríos y vías; opacidad de la vegetación |
| Resolución relieve | *auto* o zoom 11–13. El 13 es la resolución real del modelo |

## Limitaciones

- **Resolución del relieve:** unos 25 m. Es suficiente para un póster, pero no
  muestra taludes ni detalles de pocos metros.
- **Calidad de los datos:** la completitud de agua, vegetación y vías depende de
  lo que la comunidad haya cartografiado en OpenStreetMap.
- **Overpass se satura a menudo.** Por eso la fuente por defecto es OpenFreeMap.

## Créditos y licencias de datos

- Cartografía © colaboradores de [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL),
  servida por [OpenFreeMap](https://openfreemap.org/) o la API Overpass.
- Elevación: [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)
  (Mapzen), con EU-DEM (Copernicus) y SRTM como fuentes.
- Tipografía [Jost](https://fonts.google.com/specimen/Jost) (SIL OFL).
- Librerías: Leaflet, d3-contour, @mapbox/vector-tile, pbf, opentype.js, jsPDF, svg2pdf.js.

Si publicas o vendes un póster, incluye la atribución a OpenStreetMap.

Documentación técnica: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
