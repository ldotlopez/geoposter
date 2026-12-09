import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contours } from 'd3-contour';
import * as C from '../core.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);
const rect = { x: 0, y: 0, w: 10, h: 10 };

test('Mercator projection round-trips', () => {
  for (const lon of [-180, -5.66, 0, 42.1, 179.9]) close(C.xToLon(C.lonToX(lon)), lon);
  for (const lat of [-84, -33.9, 0, 41.58, 84]) close(C.yToLat(C.latToY(lat)), lat);
  close(C.lonToX(0), 128);
  close(C.latToY(0), 128);
  close(C.metersPerPixel(0, 0), 156543.03392);
});

test('formatCoords and parseCoords agree', () => {
  const s = C.formatCoords(41.5823406, -5.6641425);
  assert.equal(s, '41.58234°N / 5.66414°W');
  assert.deepEqual(C.parseCoords(s), [41.58234, -5.66414]);
  assert.deepEqual(C.parseCoords('41.58, -5.66'), [41.58, -5.66]);
  assert.deepEqual(C.parseCoords('40,5°S 3,25°O'), [-40.5, -3.25]);
  assert.equal(C.parseCoords('Zamora'), null);
  assert.equal(C.parseCoords('89, 0'), null); // beyond Mercator range
});

test('posterLayout keeps the map inside the paper', () => {
  for (const [W, H] of Object.values(C.POSTER_SIZES)) {
    const { map, titleY, subtitleY } = C.posterLayout(W, H);
    assert.ok(map.x > 0 && map.y > 0 && map.w > 0 && map.h > 0);
    assert.ok(map.x + map.w < W && map.y + map.h < H);
    assert.ok(map.y + map.h < titleY && titleY < subtitleY && subtitleY < H);
  }
});

test('frameBox matches the map aspect and contains the centre', () => {
  const layout = C.posterLayout(300, 400);
  const box = C.frameBox({ lat: 41.58, lon: -5.66, span: 0.02 }, layout);
  close((box.y1 - box.y0) / (box.x1 - box.x0), layout.map.h / layout.map.w);
  const { west, east, south, north } = box.bounds;
  assert.ok(west < -5.66 && -5.66 < east && south < 41.58 && 41.58 < north);
  const [x, y] = box.toMM(box.x0, box.y0);
  close(x, layout.map.x);
  close(y, layout.map.y);
});

test('planDem covers the box with tiles', () => {
  const box = C.frameBox({ lat: 41.58, lon: -5.66, span: 0.02 }, C.posterLayout(300, 400));
  const z = C.chooseZoom(box);
  assert.ok(z >= 8 && z <= 13);
  const plan = C.planDem(box, z, 4);
  assert.equal(plan.tiles.length, (plan.tx1 - plan.tx0 + 1) * (plan.ty1 - plan.ty0 + 1));
  assert.ok(plan.tx0 * 256 <= plan.gx0 && (plan.tx1 + 1) * 256 >= plan.gx0 + plan.w);
});

test('DEM decoding and cleaning', () => {
  // Terrarium: (R*256 + G + B/256) - 32768
  const rgba = Uint8Array.from([128, 100, 128, 255, 0, 0, 0, 255]);
  const dem = C.decodeTerrarium(rgba, 2, 1);
  close(dem[0], 100.5);
  assert.equal(dem[1], -32768);
  assert.equal(C.countNoData(dem), 1);
  assert.deepEqual([...C.cleanDem(Float32Array.from([-32768, -50, 7]))], [0, -10, 7]);
});

test('fillFromAncestor fills only nodata pixels', () => {
  const parent = new Float32Array(256 * 256).fill(500);
  const child = new Float32Array(256 * 256).fill(10);
  child[0] = -32768;
  C.fillFromAncestor(child, parent, 1, 0, 0);
  close(child[0], 500, 1e-3);
  assert.equal(child[1], 10);
});

test('gaussianBlur preserves a constant field', () => {
  const out = C.gaussianBlur(new Float32Array(25).fill(3), 5, 5, 1.5);
  for (const v of out) close(v, 3, 1e-5);
});

test('extractContours traces land levels with d3-contour', () => {
  // A cone peaking at 100 m in the centre of a 40x40 grid.
  const w = 40;
  const h = 40;
  const values = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) values[y * w + x] = Math.max(0, 100 - 5 * Math.hypot(x - 20, y - 20));
  const c = C.extractContours(values, w, h, 25, contours);
  assert.equal(c.max, 100);
  assert.deepEqual(c.levels.map((l) => l.value), [25, 50, 75, 100]);
  assert.ok(c.levels[0].rings.length >= 1);
});

test('simplify drops collinear points', () => {
  assert.deepEqual(C.simplify([[0, 0], [1, 0], [2, 0], [3, 1]], 0.1), [[0, 0], [2, 0], [3, 1]]);
});

test('clipPolyline splits a line that leaves and re-enters', () => {
  const parts = C.clipPolyline([[-5, 5], [5, 5], [5, 15], [8, 5]], rect);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts[0], [[0, 5], [5, 5], [5, 10]]);
  assert.equal(C.clipPolyline([[20, 20], [30, 30]], rect).length, 0);
});

test('clipPolygon clips to the rectangle', () => {
  const poly = C.clipPolygon([[-5, -5], [5, -5], [5, 5], [-5, 5]], rect);
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  assert.deepEqual([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], [0, 5, 0, 5]);
});

test('assembleRings joins open ways into a ring', () => {
  const rings = C.assembleRings([[[0, 0], [1, 0]], [[1, 1], [1, 0]], [[1, 1], [0, 0]]]);
  assert.equal(rings.length, 1);
  assert.deepEqual(rings[0][0], rings[0][rings[0].length - 1]);
});

test('seaPolygons: one coastline across the frame closes the sea side', () => {
  // Coastline heading south (y grows downwards): land on its left (east),
  // sea on its right (west).
  const rings = C.seaPolygons([[[5, -1], [5, 11]]], rect, false);
  assert.equal(rings.length, 1);
  const xs = rings[0].map((p) => p[0]);
  assert.deepEqual([Math.min(...xs), Math.max(...xs)], [0, 5]);
  assert.deepEqual(C.seaPolygons([], rect, false), []);
  assert.equal(C.seaPolygons([], rect, true).length, 1);
});

test('overpassQuery includes only the requested layers', () => {
  const b = { south: 1, west: 2, north: 3, east: 4 };
  const q = C.overpassQuery(b, { water: true, green: false, roads: false });
  assert.match(q, /^\[out:json\]/);
  assert.match(q, /"natural"="water"\]\(1,2,3,4\)/);
  assert.doesNotMatch(q, /highway|forest/);
  assert.match(C.overpassQuery(b, { water: false, green: false, roads: true }), /highway/);
});

test('parseOsm sorts ways into water, green and roads', () => {
  const ring = [{ lon: 0, lat: 0 }, { lon: 1, lat: 0 }, { lon: 1, lat: 1 }, { lon: 0, lat: 0 }];
  const line = [{ lon: 0, lat: 0 }, { lon: 1, lat: 1 }];
  const osm = C.parseOsm({
    elements: [
      { type: 'way', tags: { waterway: 'river' }, geometry: line },
      { type: 'way', tags: { natural: 'coastline' }, geometry: ring },
      { type: 'way', tags: { highway: 'primary' }, geometry: line },
      { type: 'way', tags: { highway: 'raceway' }, geometry: line },
      { type: 'way', tags: { natural: 'wood' }, geometry: ring },
      { type: 'way', tags: { landuse: 'residential' }, geometry: ring },
      { type: 'way', tags: { natural: 'water' }, geometry: ring },
    ],
  });
  assert.equal(osm.water.lines[0].kind, 'river');
  assert.equal(osm.water.coast.length, 1);
  assert.deepEqual(osm.roads.lines.map((l) => l.kind), ['primary']);
  assert.equal(osm.green.forest.length, 1);
  assert.equal(osm.roads.urban.length, 1);
  assert.equal(osm.water.areas.length, 1);
});

test('parseMvt maps OpenMapTiles classes', () => {
  const sq = [[[0, 0], [4096, 0], [4096, 4096], [0, 0]]];
  const osm = C.parseMvt([{
    z: 0, x: 0, y: 0, extent: 4096,
    layers: {
      water: [{ type: 3, props: { class: 'ocean' }, geom: sq }, { type: 3, props: { class: 'lake' }, geom: sq }],
      landcover: [{ type: 3, props: { class: 'grass', subclass: 'park' }, geom: sq }],
      transportation: [{ type: 2, props: { class: 'path', subclass: 'steps' }, geom: [[[0, 0], [10, 10]]] }],
    },
  }]);
  assert.equal(osm.water.sea.length, 1);
  assert.equal(osm.water.areas.length, 1);
  assert.equal(osm.green.park.length, 1);
  assert.equal(osm.roads.lines[0].kind, 'steps');
  assert.equal(osm.fillRule, 'nonzero');
});

test('tilesFor covers the bounds', () => {
  assert.deepEqual(C.tilesFor({ west: -1, east: 1, north: 1, south: -1 }, 1), [
    { z: 1, x: 0, y: 0 }, { z: 1, x: 1, y: 0 }, { z: 1, x: 0, y: 1 }, { z: 1, x: 1, y: 1 },
  ]);
});

test('parsePlaces and parsePlaceTitle read Nominatim results', () => {
  const places = C.parsePlaces([
    { display_name: 'Molacillos', lat: '41.58', lon: '-5.66', boundingbox: ['41.5', '41.6', '-5.7', '-5.6'] },
    { display_name: 'Broken', lat: 'x', lon: '0', boundingbox: [] },
  ]);
  assert.equal(places.length, 1);
  assert.deepEqual(places[0].bounds, { south: 41.5, north: 41.6, west: -5.7, east: -5.6 });
  assert.ok(Object.isFrozen(places[0]));
  assert.equal(C.parsePlaceTitle({ address: { village: 'Molacillos', country: 'España' } }), 'MOLACILLOS, ESPAÑA');
  assert.equal(C.parsePlaceTitle({ address: {} }), null);
});

test('buildSvg emits one Inkscape layer per enabled layer', () => {
  const layout = C.posterLayout(300, 400);
  const box = C.frameBox({ lat: 41.58, lon: -5.66, span: 0.02 }, layout);
  const { west, east, south, north } = box.bounds;
  const mid = [(west + east) / 2, (south + north) / 2];
  const layers = { title: true, subtitle: true, minor: true, major: false, w_river: true, waterAreas: false, sea: false, urban: false, r_major: true };
  const opts = { layers };
  const waterD = C.waterPaths({ areas: [], lines: [{ kind: 'river', coords: [[west - 1, mid[1]], [east + 1, mid[1]]] }], coast: [] }, box, layout, opts);
  const roadD = C.roadPaths({ lines: [{ kind: 'primary', coords: [[mid[0], south - 1], [mid[0], north + 1]] }], urban: [] }, box, layout, opts);
  const greenD = C.greenPaths(Object.fromEntries(C.GREEN_KINDS.map((k) => [k, []])), box, layout, opts);
  const style = {
    paper: '#fff', mapBg: '#eee', green: '#0a0', greenOpacity: 0.5, urban: '#ccc', contour: '#333',
    minorWidth: 0.1, majorWidth: 0.3, water: '#00f', waterWidth: 1, road: '#000', roadWidth: 1, text: '#111',
  };
  const svg = C.buildSvg({
    layout, contourD: { minor: 'M0,0L1,1', major: '' }, waterD, greenD, roadD, style, layers,
    title: 'A & <B>', subtitle: C.formatCoords(41.58, -5.66), fonts: {},
  });
  assert.match(svg, /^<svg [^>]*width="300mm" height="400mm"/);
  assert.ok(svg.trimEnd().endsWith('</svg>'));
  for (const id of ['papel', 'fondo-mapa', 'curvas', 'agua-river', 'vias-major', 'titulo', 'coordenadas'])
    assert.match(svg, new RegExp(`<g id="${id}"`), id);
  assert.doesNotMatch(svg, /id="curvas-maestras"|id="mar"/);
  assert.match(svg, /<g style="display:none" id="casco-urbano"/);
  assert.match(svg, /A &amp; &lt;B&gt;/);
  assert.match(svg, /id="agua-river"[^>]*>\n<path [^>]*d="M/);
});
