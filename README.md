# Contour poster

*[Versión en español](README.es.md)*

A tiny web app to create **printable map posters** of any place: contour lines,
water, green areas and roads, with a white frame and a footer showing the
place's name and coordinates. It's designed for small villages, where the
terrain says more than the street plan.

The area is not limited to a municipality: you frame it by hand on the map. The
output is **100 % vector**: SVG with Inkscape layers, or PDF, with the text
converted to outlines, ready for a print shop.

![Poster style: white frame, map, title and coordinates](docs/poster-example.png)

## What it does

- **Contour lines** computed in your browser from a digital elevation model
  (EU-DEM, about 25 m resolution), with adjustable interval, index contours and
  smoothing. No labels or symbols: just lines.
- **Water** from OpenStreetMap: sea (built from the coastline), reservoirs and
  ponds, rivers, canals, streams, irrigation ditches and drains.
- **Green areas** from OpenStreetMap: forest, parks, meadows, scrub and orchards.
- **Roads** from OpenStreetMap, split by type: streets, roads, tracks and paths.
- **Poster footer** with title and coordinates, using the proportions and colours
  of a reference poster.
- **Live preview**: ticking layers on or off, or changing colours and widths,
  redraws the poster instantly.
- **Export** to SVG (one Inkscape layer per enabled layer) and to PDF.
- **Permalink**: the URL stores the frame and every setting.

No server of its own and no accounts: everything is computed in the browser
from public data.

## Usage

### Starting it

**Online:** <https://ldotlopez.github.io/geoposter/>. Nothing to install.

**Locally:** serve the folder with any static web server:

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

Opening `index.html` directly also works, but serving it over HTTP is more
reliable. An internet connection is required (maps, data and libraries).

### Making a poster

1. **Find the place.** Type coordinates in the *Coordenadas* field
   (`41.58,-5.66` or `41.58°N / 5.66°W`) and press **Ir** (go), or browse the map.
2. **Frame it.** The red rectangle is exactly what goes on the poster. Pan and
   zoom until you like it. Its aspect follows the chosen poster size (A4 by
   default).
3. **Press "Generar".** Contours appear right away; water, green areas and
   roads are added as they arrive. That can take from a few seconds to a couple
   of minutes when the OpenStreetMap server is busy.
4. **Adjust.** Toggle layers and change the interval, widths or colours. The
   preview updates without downloading anything again.
5. **Set the text.** The *Título* is free text. The *Coordenadas* field fills
   in automatically with the frame's centre whenever you move the map. You can
   type any text into it: typing never moves the map, it only changes what the
   poster says. Only the **Ir** button centres the map on what's written there.
6. **Download** as **SVG** (to retouch in Inkscape) or **PDF** (to print).

If you move the frame after generating, a notice appears: press **Generar**
again to download data for the new area.

### Retouching in Inkscape

Every layer enabled in the interface becomes a named layer in the SVG, in
drawing order, even when empty. That makes it easy to hide, delete or restyle any
of them.

To keep only the village's streets:

1. Show the **Casco urbano** layer (urban area). If you left it unticked in the
   app, it is still in the SVG, just hidden.
2. Group the roads you want to trim, with a copy of the urban-area polygon on top.
3. Use *Object → Clip → Set Clip*.

If the OpenStreetMap polygon doesn't fit the village well, edit it by hand first.

### Sharing or saving a design

The page address (`index.html#f=…`) changes with every setting. Copy it and you
have a **permalink**: opening it reproduces the same frame, on any screen size,
with the same settings, and generates the poster automatically. Opening the page
without `#…` restores your last session.

## Layers

The interface is in Spanish; the first column shows each layer's label.

| Layer (UI label) | Contents | Default | Notes |
|---|---|:---:|---|
| **Curvas** | Contour lines every *interval* metres (5 m by default) | ✔ | Only above 0 m. Rings smaller than *Quitar anillos < (mm)* are removed |
| **Curvas maestras** | Index contours: one every *N* lines (every 25 m by default), thicker | ✔ | *Maestra cada N curvas* = 0 disables them |
| **Mar** | Sea, built from the OSM coastline | ✔ | Islands become holes. With no coastline in the frame, elevation decides |
| **Láminas de agua** | Reservoirs, lakes, ponds, river areas (polygons) | ✔ | `natural=water`, `landuse=reservoir`, `waterway=riverbank` |
| **Ríos** | Rivers (lines) | ✔ | Thickest water line |
| **Canales** | Canals | ✔ | |
| **Arroyos** | Streams | ✔ | Often intermittent |
| **Desagües** | Drains | | Very numerous in irrigated areas |
| **Acequias** | Irrigation ditches | | Very numerous in irrigated areas |
| **Bosque** | Forest and woodland | ✔ | `landuse=forest`, `natural=wood` |
| **Parques** | Parks, gardens, recreation grounds | ✔ | |
| **Prados** | Meadows, grassland, lawns | | |
| **Matorral** | Scrub and heath | | |
| **Frutales/viña** | Orchards and vineyards | | |
| **Calles** | Residential, living and pedestrian streets | ✔ | The village's street grid |
| **Vías servicio** | Service roads: driveways, parking aisles, yards | ✔ | |
| **Carreteras princ.** | Motorways, trunk and primary roads | ✔ | Thickest line |
| **Carreteras secund.** | Secondary, tertiary and unclassified roads | ✔ | Includes roads through villages |
| **Caminos** | Agricultural and forest tracks | ✔ | Very numerous in rural areas |
| **Senderos** | Paths, footways, cycleways, steps | ✔ | Thinnest line |
| **Casco urbano** | OSM residential area (the village's built-up patch), soft fill under the streets | | Unticked, it is still in the SVG as a **hidden** layer: a template for clipping in Inkscape |
| **Título** | Place name | ✔ | Text converted to outlines |
| **Coordenadas** | Text below the title | ✔ | Text converted to outlines |

Water, green and road layers depend on what has been mapped in OpenStreetMap.
In small villages some will often be empty. After generating, the status line
shows how many features of each type were loaded.

## Settings

| Setting (UI label) | Purpose |
|---|---|
| Tamaño (size) | A4 (default), 30×40, 40×50, 50×70, 61×91 cm, A3, A2 or custom |
| Equidistancia (contour interval, m) | Height step between contours. Flat terrain: 2–5 m; mountains: 10–25 m |
| Maestra cada N curvas | How often an index contour is drawn |
| Suavizado (smoothing, m) | Smooths the terrain before tracing: higher means cleaner lines and less detail |
| Quitar anillos < (mm) | Removes tiny rings, which are usually noise |
| Resolución DEM | *auto* or zoom 11–13. 13 is the model's real resolution |
| Widths and factors | Contour and index widths in mm; multipliers for water and roads |
| Colours | Paper, map background, contours, water, green, roads, urban area and text |

## Limitations

- **Terrain resolution:** about 25 m. Enough for a poster, but small banks and
  features a few metres in size won't show.
- **OpenStreetMap (Overpass) is often overloaded.** The app retries on its own
  and, if that fails, shows a **Reintentar OSM** (retry) button. Contours don't
  depend on it. Downloaded data is cached in the browser, so a small reframe
  doesn't need it again.
- **Data quality:** how complete water, green areas and roads are depends on
  what the community has mapped in OSM.

## Credits and data licences

- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL).
- Elevation: [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)
  (Mapzen), sourced from EU-DEM (Copernicus) and SRTM.
- Typeface [Jost](https://fonts.google.com/specimen/Jost) (SIL OFL).
- Libraries: Leaflet, d3-contour, opentype.js, jsPDF, svg2pdf.js.

If you publish or sell a poster, include the OpenStreetMap attribution.

Technical documentation (in Spanish): [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
