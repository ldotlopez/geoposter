# Póster de curvas de nivel

*[English version](README.md)*

Micro app web para crear **pósters cartográficos imprimibles** de cualquier lugar:
curvas de nivel, agua, zonas verdes y vías, con un marco blanco y un pie con el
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
- **Agua** de OpenStreetMap: mar (construido a partir de la línea de costa),
  embalses y lagunas, ríos, canales, arroyos, acequias y desagües.
- **Zonas verdes** de OpenStreetMap: bosque, parques, prados, matorral y frutales.
- **Vías** de OpenStreetMap separadas por tipo: calles, carreteras, caminos y senderos.
- **Pie del póster** con título y coordenadas, en las proporciones y colores de
  un póster de referencia.
- **Vista previa en vivo**: al marcar o desmarcar capas, o al cambiar colores y
  grosores, el póster se redibuja al instante.
- **Exportación** a SVG (una capa de Inkscape por cada capa activa) y a PDF.
- **Permalink**: la URL guarda el encuadre y todos los ajustes.

No necesita servidor propio ni cuentas: todo se calcula en el navegador con
datos públicos.

## Cómo se usa

### Arrancarla

**En línea:** <https://ldotlopez.github.io/geoposter/>, sin instalar nada.

**En local:** basta con servir la carpeta con cualquier servidor web estático:

```sh
python3 -m http.server 8000
# abre http://localhost:8000
```

También funciona abriendo `index.html` directamente, pero es más fiable
servirla por HTTP. Necesita conexión a internet (mapas, datos y librerías).

### Crear un póster

1. **Busca el sitio.** Escribe unas coordenadas en el campo *Coordenadas*
   (`41.58,-5.66` o `41.58°N / 5.66°W`) y pulsa **Ir**, o navega por el mapa.
2. **Encuadra.** El recuadro rojo es exactamente lo que saldrá en el póster.
   Mueve el mapa y haz zoom hasta que te guste. Su proporción se ajusta al
   tamaño de póster elegido (A4 por defecto).
3. **Pulsa «Generar».** Las curvas aparecen enseguida; el agua, el verde y las
   vías se van añadiendo según llegan, lo que puede tardar entre unos segundos y
   un par de minutos si el servidor de OpenStreetMap está saturado.
4. **Ajusta.** Marca o desmarca capas y cambia equidistancia, grosores o
   colores. La vista previa se actualiza sin volver a descargar nada.
5. **Pon el texto.** El *Título* es libre. El campo *Coordenadas* se rellena
   solo con el centro del encuadre cada vez que mueves el mapa. Puedes editarlo
   con cualquier texto: escribir en él no mueve el mapa, solo cambia lo que dice
   el póster. Solo el botón **Ir** centra el mapa en lo que haya escrito.
6. **Descarga** en **SVG** (para retocar en Inkscape) o en **PDF** (para imprimir).

Si mueves el encuadre después de generar, aparece un aviso: pulsa **Generar**
otra vez para descargar los datos del área nueva.

### Retocar en Inkscape

Cada capa activa en la interfaz es una capa con nombre en el SVG, en orden de
dibujo, aunque esté vacía. Así puedes ocultarla, borrarla o cambiarle el estilo
con comodidad.

Para quedarte solo con las calles del pueblo:

1. Muestra la capa **Casco urbano**. Si la dejaste desmarcada en la app, está
   en el SVG igualmente, solo que oculta.
2. Agrupa las vías que quieras recortar, con una copia del polígono del casco encima.
3. Usa *Objeto → Recorte → Establecer recorte*.

Si el polígono de OpenStreetMap no se ajusta bien al pueblo, edítalo a mano antes.

### Compartir o guardar un diseño

La dirección de la página (`index.html#f=…`) cambia con cada ajuste. Copiándola
tienes un **permalink**: al abrirlo se reproduce el mismo encuadre, en cualquier
tamaño de pantalla, con los mismos ajustes, y el póster se genera solo. Si abres
la página sin `#…`, se recupera tu última sesión.

## Capas

| Capa | Qué incluye | Por defecto | Notas |
|---|---|:---:|---|
| **Curvas** | Curvas de nivel cada *equidistancia* metros (5 m por defecto) | ✔ | Solo por encima de 0 m. Se eliminan los anillos más pequeños que *Quitar anillos < (mm)* |
| **Curvas maestras** | Una de cada *N* curvas (cada 25 m por defecto), más gruesa | ✔ | Con *Maestra cada N curvas* = 0 no hay maestras |
| **Mar** | Mar construido a partir de la línea de costa de OSM | ✔ | Las islas quedan como huecos. Si no hay costa en el encuadre, se decide por la altitud |
| **Láminas de agua** | Embalses, lagunas, balsas y riberas de río (polígonos) | ✔ | `natural=water`, `landuse=reservoir`, `waterway=riverbank` |
| **Ríos** | Ríos (líneas) | ✔ | Línea más gruesa |
| **Canales** | Canales | ✔ | |
| **Arroyos** | Arroyos y regatos | ✔ | Muchos son intermitentes |
| **Desagües** | Desagües y drenajes | | Muy numerosos en zonas de regadío |
| **Acequias** | Acequias | | Muy numerosas en zonas de regadío |
| **Bosque** | Bosques y arboledas | ✔ | `landuse=forest`, `natural=wood` |
| **Parques** | Parques, jardines y zonas recreativas | ✔ | |
| **Prados** | Prados, praderas y césped | | |
| **Matorral** | Matorral y brezal | | |
| **Frutales/viña** | Frutales y viñedos | | |
| **Calles** | Calles residenciales, de coexistencia y peatonales | ✔ | La trama del pueblo |
| **Vías servicio** | Accesos, aparcamientos, patios | ✔ | |
| **Carreteras princ.** | Autovías, autopistas, carreteras nacionales y principales | ✔ | La línea más gruesa |
| **Carreteras secund.** | Carreteras secundarias, terciarias y locales | ✔ | Incluye travesías de pueblos |
| **Caminos** | Caminos agrícolas y forestales | ✔ | Muy numerosos en zonas rurales |
| **Senderos** | Sendas, aceras, carriles bici, escaleras | ✔ | La línea más fina |
| **Casco urbano** | Suelo residencial de OSM (la mancha urbana del pueblo), con relleno suave bajo las calles | | Desmarcada, va igualmente en el SVG como capa **oculta**: plantilla para recortar en Inkscape |
| **Título** | Nombre del lugar | ✔ | Texto convertido a trazados |
| **Coordenadas** | Texto bajo el título | ✔ | Texto convertido a trazados |

Las capas de agua, verde y vías dependen de lo que esté dibujado en
OpenStreetMap. En pueblos pequeños es normal que algunas salgan vacías. Tras
generar, la línea de estado indica cuántos elementos se han cargado de cada tipo.

## Ajustes

| Ajuste | Para qué sirve |
|---|---|
| Tamaño | A4 (por defecto), 30×40, 40×50, 50×70, 61×91 cm, A3, A2 o personalizado |
| Equidistancia (m) | Separación en altura entre curvas. En terreno llano, de 2 a 5 m; en montaña, de 10 a 25 m |
| Maestra cada N curvas | Cada cuántas curvas se dibuja una más gruesa |
| Suavizado (m) | Suaviza el relieve antes de trazar: más valor, curvas más limpias y menos detalle |
| Quitar anillos < (mm) | Elimina los circulitos pequeños, que suelen ser ruido |
| Resolución DEM | *auto* o zoom 11–13. El 13 es la resolución real del modelo |
| Grosores y factores | Grosor de curvas y maestras en mm; factores multiplicadores para agua y vías |
| Colores | Papel, fondo del mapa, curvas, agua, verde, vías, casco urbano y texto |

## Limitaciones

- **Resolución del relieve:** unos 25 m. Es suficiente para un póster, pero no
  muestra taludes ni detalles de pocos metros.
- **OpenStreetMap (Overpass) se satura a menudo.** La app reintenta sola y, si
  no lo consigue, muestra un botón **Reintentar OSM**. Las curvas no dependen de
  ello. Los datos descargados se guardan en el navegador, así que un retoque del
  encuadre no obliga a pedirlos otra vez.
- **Calidad de los datos:** la completitud de agua, verde y vías depende de lo
  que la comunidad haya cartografiado en OSM.

## Créditos y licencias de datos

- Cartografía © colaboradores de [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL).
- Elevación: [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)
  (Mapzen), con EU-DEM (Copernicus) y SRTM como fuentes.
- Tipografía [Jost](https://fonts.google.com/specimen/Jost) (SIL OFL).
- Librerías: Leaflet, d3-contour, opentype.js, jsPDF, svg2pdf.js.

Si publicas o vendes un póster, incluye la atribución a OpenStreetMap.

Documentación técnica: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
