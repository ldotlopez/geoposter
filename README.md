# GeoPoster

**▶ Use it online: <https://ldotlopez.github.io/geoposter/>** (deployed
automatically from the `main` branch)

*[Versión en español](README.es.md)*

A tiny web app to create **printable map posters** of any place: contour lines,
water, vegetation and roads, with a white frame and a footer showing the place's
name and coordinates. It's designed for small villages, where the terrain says
more than the street plan.

The area is not limited to a municipality: you frame it by hand on the map. The
output is **100 % vector**: SVG with Inkscape layers, or PDF, with the text
converted to outlines, ready for a print shop.

![Poster style: white frame, map, title and coordinates](docs/poster-example.png)

## What it does

- **Contour lines** computed in your browser from a digital elevation model
  (EU-DEM, about 25 m resolution), with adjustable interval, index contours and
  smoothing. No labels or symbols: just lines.
- **Water** from OpenStreetMap: sea, reservoirs and lakes, rivers, canals,
  streams, irrigation ditches and drains.
- **Vegetation** from OpenStreetMap: forest, parks, meadows, scrub and orchards.
- **Roads** from OpenStreetMap, split by type (roads, streets, tracks, paths),
  plus the built-up area.
- **Poster footer** with title and coordinates, using the proportions and colours
  of a reference poster.
- **Live preview**: toggling layers or changing colours and widths redraws the
  poster instantly. Each layer shows how many features it has in the frame.
- **Visible progress**: the *Datos* (data) panel shows which source is loading
  and from where. Meanwhile, those layers' switches turn grey (neither on nor
  off) and a note next to the download buttons warns that the poster may be
  incomplete. You can still download.
- **Export** to SVG (one Inkscape layer per enabled layer) and to PDF.
- **Permalink**: the URL stores the frame and every setting.

No server of its own and no accounts: everything is computed in the browser
from public data.

## Usage

### Starting it

**Online:** <https://ldotlopez.github.io/geoposter/>. Nothing to install.

**Locally** (Node 22+): the libraries are bundled with esbuild, so the sources
need a build step. `npm run dev` builds, watches and serves `dist/`:

```sh
npm ci && npm run dev
# open http://localhost:8000
```

An internet connection is required (maps and data). `npm run build` produces
the minified site in `dist/` that is deployed to GitHub Pages.

**Tests** (Node 22+, after `npm ci`):

```sh
npm test               # unit tests of core.js
npm run test:smoke     # browser smoke test (Playwright); run once: npx playwright install chromium
npm run check          # syntax check of the scripts
```

### Making a poster

The interface is in Spanish; button and field names are quoted as they appear.
On phones, one panel is shown at a time: switch with the **Ajustes** (settings),
**Mapa** (map) and **Póster** tabs at the bottom.

1. **Find the place.** Type its name in the *Título* field and press **Buscar**
   (search) or Enter, picking from the list if several match; or type coordinates in the
   *Coordenadas* field
   (`41.58,-5.66` or `41.58°N / 5.66°W`) and press **Ir** (go), or browse the map.
2. **Frame it.** The red rectangle is exactly what goes on the poster. Pan and
   zoom until you like it. Its aspect follows the chosen poster size (A4 by
   default).
3. **Press "Generar"** (generate). The *Datos* panel shows each source's status
   (relief, water, vegetation, roads): in progress (with what it's doing), done
   with a summary, or failed. Contours appear right away; the rest is added as
   it arrives.
4. **Adjust.** Toggle layers one by one, or a whole group with the switch next
   to its name, and change colours (the circles next to each group),
   contour interval or widths (*Ajustes avanzados*, advanced settings). The
   preview updates without downloading anything again.
5. **Set the text.** The *Título* (title) is free text. The *Coordenadas* field
   fills in automatically with the frame's centre whenever you move the map. You
   can type any text into it: typing never moves the map, it only changes what
   the poster says. Only the **Ir** button centres the map on what's written, and
   it also replaces the title with the name of the town there.
6. **Download** as **SVG** (to retouch in Inkscape) or **PDF** (to print). If
   something is still loading, or failed, the note under the buttons says so.

If you move the frame after generating, the preview warns that it shows the
previous frame: press **Generar** again.

### Data source

In *Datos → Fuente* you choose where water, vegetation and roads come from:

| Source | What it is | When to use it |
|---|---|---|
| **OpenFreeMap** (default) | OpenStreetMap vector tiles served from a CDN. Loads in a second or two and doesn't get overloaded | Almost always |
| **Overpass** | Direct OpenStreetMap queries, with every detail | When you need streets separated from minor local roads, or something is missing. Often overloaded: it can take minutes or fail |
| **Ninguna** (none) | Relief only | Pure contour posters |

How OpenFreeMap differs: streets and unclassified local roads are merged into
the *Calles* (streets) layer. Very large frames (tens of kilometres) use less
detail, so tracks, paths and small features may disappear; the panel shows this
as "detalle reducido" (reduced detail).

If a load fails, press **Reintentar datos que faltan** (retry missing data): it
only requests what failed.

### Retouching in Inkscape

Every layer enabled in the interface becomes a named layer in the SVG, in
drawing order, even when empty. That makes it easy to hide, delete or restyle
any of them.

To keep only the village's streets:

1. Show the **Casco urbano** (built-up area) layer. If you left it off in the
   app, it is still in the SVG, just hidden.
2. Group the roads you want to trim, with a copy of the built-up polygon on top.
3. Use *Object → Clip → Set Clip*.

### Sharing or saving a design

The page address (`…/geoposter/#f=…`) changes with every setting. Copy it and
you have a **permalink**: opening it reproduces the same frame, on any screen
size, with the same settings, and generates the poster automatically. Opening
the page without `#…` restores your last session.

## Layers

| Group | Layer (UI label) | Contents | Default | Notes |
|---|---|---|:---:|---|
| Relief | **Curvas** | Contour lines every *interval* metres (5 m by default) | ✔ | Only above 0 m. Rings smaller than *Quitar anillos* are removed |
| Relief | **Maestras** | Index contours: one every *N* lines (every 25 m by default), thicker | ✔ | *Maestra cada N* = 0 disables them |
| Water | **Mar** | Sea | ✔ | Islands become holes |
| Water | **Embalses y lagos** | Reservoirs, lakes, ponds and wide river areas (polygons) | ✔ | No swimming pools |
| Water | **Ríos** | Rivers (lines) | ✔ | Thickest water line |
| Water | **Canales** | Canals | ✔ | |
| Water | **Arroyos** | Streams | ✔ | Often intermittent |
| Water | **Acequias** | Irrigation ditches | ✔ | Very numerous in irrigated areas |
| Water | **Desagües** | Drains | | Very numerous in irrigated areas |
| Vegetation | **Bosque** | Forest and woodland | ✔ | |
| Vegetation | **Parques** | Parks, gardens, recreation grounds | ✔ | |
| Vegetation | **Prados** | Meadows, grassland, lawns | ✔ | |
| Vegetation | **Matorral** | Scrub and heath | ✔ | |
| Vegetation | **Frutales y viña** | Orchards and vineyards | ✔ | |
| Roads | **Carreteras princ.** | Motorways, trunk and primary roads | | Thickest line |
| Roads | **Carreteras sec.** | Secondary and tertiary roads (plus unclassified ones with Overpass) | | Includes roads through villages |
| Roads | **Calles** | Residential, living and pedestrian streets (plus unclassified roads with OpenFreeMap) | | The village's street grid |
| Roads | **Servicio** | Service roads: driveways, parking aisles, yards | | |
| Roads | **Caminos** | Agricultural and forest tracks | | Very numerous in rural areas |
| Roads | **Senderos** | Paths, footways, cycleways, steps | | Thinnest line |
| Roads | **Casco urbano** | Residential land use: each village's built-up patch, soft fill under the streets | | When off, it is still in the SVG as a **hidden** layer, as a clipping template |
| Text | **Título** | Place name | ✔ | Text converted to outlines |
| Text | **Coordenadas** | Text below the title | ✔ | Text converted to outlines |

The number next to each layer is how many features it has inside the frame: 0
means the layer will be empty. Water, vegetation and road layers depend on what
has been mapped in OpenStreetMap; in small villages some will often be empty.

## Settings

| Setting (UI label) | Purpose |
|---|---|
| Tamaño (size) | A4 (default), A3, A2, 30×40, 40×50, 50×70, 61×91 cm or custom |
| Colours | The circles next to each group: paper and background, contours, water, vegetation, roads, built-up area and text |
| Equidistancia (contour interval, m) | Height step between contours. Flat terrain: 2–5 m; mountains: 10–25 m |
| Maestra cada N | How often an index contour is drawn |
| Suavizado (smoothing, m) | Smooths the terrain before tracing: higher means cleaner lines and less detail |
| Quitar anillos < mm | Removes tiny rings, which are usually noise |
| Widths and factors | Contour and index widths in mm; multipliers for rivers and roads; vegetation opacity |
| Resolución relieve | *auto* or zoom 11–13. 13 is the model's real resolution |

## Limitations

- **Terrain resolution:** about 25 m. Enough for a poster, but small banks and
  features a few metres in size won't show.
- **Data quality:** how complete water, vegetation and roads are depends on what
  the community has mapped in OpenStreetMap.
- **Overpass is often overloaded.** That's why OpenFreeMap is the default source.

## Credits and data licences

- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL),
  served by [OpenFreeMap](https://openfreemap.org/) or the Overpass API.
- Elevation: [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)
  (Mapzen), sourced from EU-DEM (Copernicus) and SRTM.
- Typeface [Jost](https://fonts.google.com/specimen/Jost) (SIL OFL).
- Libraries: Leaflet, d3-contour, @mapbox/vector-tile, pbf, opentype.js, jsPDF, svg2pdf.js.

If you publish or sell a poster, include the OpenStreetMap attribution.

Technical documentation (in Spanish): [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
