// Pure poster logic: projection, DEM processing, contour extraction, clipping,
// OSM water parsing and SVG assembly. No DOM or network access here.
(function (root) {
  'use strict';

  const TILE = 256;

  // ---------- Web Mercator (zoom-0 pixel space: 0..256) ----------
  const lonToX = (lon) => ((lon + 180) / 360) * TILE;
  const latToY = (lat) => {
    const s = Math.sin((lat * Math.PI) / 180);
    return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE;
  };
  const xToLon = (x) => (x / TILE) * 360 - 180;
  const yToLat = (y) => {
    const n = Math.PI - (2 * Math.PI * y) / TILE;
    return (180 / Math.PI) * Math.atan(Math.sinh(n));
  };
  const metersPerPixel = (lat, z) =>
    (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** z;

  // ---------- Poster layout (all units in mm) ----------
  const POSTER_SIZES = {
    '30x40': [300, 400],
    '40x50': [400, 500],
    '50x70': [500, 700],
    '61x91': [610, 910],
    A4: [210, 297],
    A3: [297, 420],
    A2: [420, 594],
  };

  // Proportions measured on the reference poster (605x808 px paper):
  // white frame 4.9% of width, footer 17% of width, title cap height ~4% of width.
  function posterLayout(W, H) {
    const margin = W * 0.049;
    const footer = W * 0.17;
    const mapBottom = H - footer;
    return {
      W,
      H,
      map: { x: margin, y: margin, w: W - 2 * margin, h: mapBottom - margin },
      titleSize: W * 0.057,
      titleY: mapBottom + W * 0.084,
      subtitleSize: W * 0.0168,
      subtitleY: mapBottom + W * 0.126,
    };
  }

  // Frame = { lat, lon, span } : centre + width in zoom-0 pixels.
  // Height follows from the map aspect, so the frame always matches the poster.
  function frameBox(frame, layout) {
    const cx = lonToX(frame.lon);
    const cy = latToY(frame.lat);
    const w = frame.span;
    const h = (w * layout.map.h) / layout.map.w;
    const box = { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 };
    box.scale = layout.map.w / w; // mm per zoom-0 pixel
    box.toMM = (x, y) => [
      layout.map.x + (x - box.x0) * box.scale,
      layout.map.y + (y - box.y0) * box.scale,
    ];
    box.bounds = {
      west: xToLon(box.x0),
      east: xToLon(box.x1),
      north: yToLat(box.y0),
      south: yToLat(box.y1),
    };
    return box;
  }

  function formatCoords(lat, lon) {
    return (
      `${Math.abs(lat).toFixed(5)}°${lat >= 0 ? 'N' : 'S'} / ` +
      `${Math.abs(lon).toFixed(5)}°${lon >= 0 ? 'E' : 'W'}`
    );
  }

  // Parses "41.58,-5.66" or the poster format "41.58234°N / 5.66414°W".
  // Returns [lat, lon] or null (e.g. free text).
  function parseCoords(text) {
    const n = '(\\d+(?:[.,]\\d+)?)';
    const hemi = text.match(new RegExp(`${n}\\s*°?\\s*([NS])\\W+${n}\\s*°?\\s*([EWO])`, 'i'));
    let lat;
    let lon;
    if (hemi) {
      lat = parseFloat(hemi[1].replace(',', '.')) * (/s/i.test(hemi[2]) ? -1 : 1);
      lon = parseFloat(hemi[3].replace(',', '.')) * (/[wo]/i.test(hemi[4]) ? -1 : 1);
    } else {
      const dec = text.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
      if (!dec) return null;
      lat = +dec[1];
      lon = +dec[2];
    }
    return Math.abs(lat) <= 85 && Math.abs(lon) <= 180 ? [lat, lon] : null;
  }

  // ---------- DEM planning and decoding ----------
  // maxZoom 13: EU-DEM is ~25 m; Terrarium z14+ only upsamples and has empty tiles.
  function chooseZoom(box, { targetPx = 1400, maxZoom = 13, maxTiles = 160 } = {}) {
    let z = 8;
    while (z < maxZoom && (box.x1 - box.x0) * 2 ** z < targetPx) z++;
    while (z > 8 && planDem(box, z, 0).tiles.length > maxTiles) z--;
    return z;
  }

  function planDem(box, z, marginPx) {
    const f = 2 ** z;
    const gx0 = Math.floor(box.x0 * f - marginPx);
    const gy0 = Math.floor(box.y0 * f - marginPx);
    const gx1 = Math.ceil(box.x1 * f + marginPx);
    const gy1 = Math.ceil(box.y1 * f + marginPx);
    const tx0 = Math.floor(gx0 / TILE);
    const ty0 = Math.floor(gy0 / TILE);
    const tx1 = Math.floor((gx1 - 1) / TILE);
    const ty1 = Math.floor((gy1 - 1) / TILE);
    const tiles = [];
    for (let ty = ty0; ty <= ty1; ty++)
      for (let tx = tx0; tx <= tx1; tx++) tiles.push({ x: tx, y: ty, z });
    return { z, gx0, gy0, w: gx1 - gx0, h: gy1 - gy0, tx0, ty0, tx1, ty1, tiles };
  }

  function decodeTerrarium(rgba, w, h) {
    const out = new Float32Array(w * h);
    for (let i = 0, j = 0; i < out.length; i++, j += 4)
      out[i] = rgba[j] * 256 + rgba[j + 1] + rgba[j + 2] / 256 - 32768;
    return out;
  }

  const NODATA = -32000; // Terrarium nodata decodes to -32768
  const isNoData = (v) => v <= NODATA || v > 9000;
  const countNoData = (a) => a.reduce((n, v) => n + isNoData(v), 0);

  // Fills nodata pixels of a 256² tile from an ancestor tile `dz` levels up;
  // (qx, qy) is the tile's position inside the ancestor, in child-tile units.
  function fillFromAncestor(child, parent, dz, qx, qy) {
    const f = 2 ** dz;
    const at = (x, y) => parent[Math.min(255, Math.max(0, y)) * 256 + Math.min(255, Math.max(0, x))];
    for (let j = 0; j < 256; j++)
      for (let i = 0; i < 256; i++) {
        const k = j * 256 + i;
        if (!isNoData(child[k])) continue;
        const px = (qx * 256 + i + 0.5) / f - 0.5;
        const py = (qy * 256 + j + 0.5) / f - 0.5;
        const x0 = Math.floor(px);
        const y0 = Math.floor(py);
        const tx = px - x0;
        const ty = py - y0;
        const c = [at(x0, y0), at(x0 + 1, y0), at(x0, y0 + 1), at(x0 + 1, y0 + 1)];
        if (c.some(isNoData)) continue;
        child[k] = (c[0] * (1 - tx) + c[1] * tx) * (1 - ty) + (c[2] * (1 - tx) + c[3] * tx) * ty;
      }
  }

  // Remaining nodata -> 0 m; bathymetry (often garbage near coasts) clamped to
  // -10 m so smoothing doesn't drag coastal contours seawards.
  function cleanDem(a) {
    for (let i = 0; i < a.length; i++) a[i] = isNoData(a[i]) ? 0 : Math.max(a[i], -10);
    return a;
  }

  function gaussianBlur(src, w, h, sigma) {
    if (!(sigma > 0.3)) return Float32Array.from(src);
    const r = Math.ceil(sigma * 3);
    const k = new Float32Array(2 * r + 1);
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += k[i + r] = Math.exp((-i * i) / (2 * sigma * sigma));
    for (let i = 0; i < k.length; i++) k[i] /= sum;
    const tmp = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let acc = 0;
        for (let i = -r; i <= r; i++) {
          const xx = x + i < 0 ? 0 : x + i >= w ? w - 1 : x + i;
          acc += src[row + xx] * k[i + r];
        }
        tmp[row + x] = acc;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let acc = 0;
        for (let i = -r; i <= r; i++) {
          const yy = y + i < 0 ? 0 : y + i >= h ? h - 1 : y + i;
          acc += tmp[yy * w + x] * k[i + r];
        }
        out[y * w + x] = acc;
      }
    }
    return out;
  }

  // contoursFn: d3.contours (injected so this module has no hard dependency).
  function extractContours(values, w, h, interval, contoursFn) {
    let min = Infinity;
    let max = -Infinity;
    for (const v of values) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const thresholds = [];
    // Only land contours: bathymetry (<= 0 m) lies under the sea layer.
    for (let t = Math.max(Math.ceil(min / interval), 1) * interval; t <= max; t += interval)
      thresholds.push(t);
    const gen = contoursFn().size([w, h]).smooth(true).thresholds(thresholds);
    return {
      min,
      max,
      levels: gen(values).map((c) => ({
        value: c.value,
        rings: c.coordinates.flat(1), // every ring of every polygon
      })),
    };
  }

  // ---------- Geometry helpers ----------
  function simplify(pts, tol) {
    if (pts.length < 3) return pts;
    const keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    const t2 = tol * tol;
    while (stack.length) {
      const [a, b] = stack.pop();
      const [ax, ay] = pts[a];
      const dx = pts[b][0] - ax;
      const dy = pts[b][1] - ay;
      const len2 = dx * dx + dy * dy;
      let best = -1;
      let bestD = t2;
      for (let i = a + 1; i < b; i++) {
        let px = pts[i][0] - ax;
        let py = pts[i][1] - ay;
        let d;
        if (len2 === 0) d = px * px + py * py;
        else {
          const c = px * dy - py * dx;
          d = (c * c) / len2;
        }
        if (d > bestD) {
          bestD = d;
          best = i;
        }
      }
      if (best >= 0) {
        keep[best] = 1;
        stack.push([a, best], [best, b]);
      }
    }
    return pts.filter((_, i) => keep[i]);
  }

  function polylineLength(pts) {
    let l = 0;
    for (let i = 1; i < pts.length; i++)
      l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    return l;
  }

  // Liang–Barsky segment clip; returns [p, q, t0, t1] or null.
  function clipSegment(a, b, r) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    let t0 = 0;
    let t1 = 1;
    const p = [-dx, dx, -dy, dy];
    const q = [a[0] - r.x, r.x + r.w - a[0], a[1] - r.y, r.y + r.h - a[1]];
    for (let i = 0; i < 4; i++) {
      if (p[i] === 0) {
        if (q[i] < 0) return null;
      } else {
        const t = q[i] / p[i];
        if (p[i] < 0) {
          if (t > t1) return null;
          if (t > t0) t0 = t;
        } else {
          if (t < t0) return null;
          if (t < t1) t1 = t;
        }
      }
    }
    return [
      [a[0] + t0 * dx, a[1] + t0 * dy],
      [a[0] + t1 * dx, a[1] + t1 * dy],
      t0,
      t1,
    ];
  }

  function clipPolyline(pts, r) {
    const out = [];
    let cur = null;
    for (let i = 0; i < pts.length - 1; i++) {
      const s = clipSegment(pts[i], pts[i + 1], r);
      if (!s) {
        if (cur) out.push(cur);
        cur = null;
        continue;
      }
      if (!cur || s[2] > 0) {
        if (cur) out.push(cur);
        cur = [s[0]];
      }
      cur.push(s[1]);
      if (s[3] < 1) {
        out.push(cur);
        cur = null;
      }
    }
    if (cur) out.push(cur);
    return out.filter((p) => p.length > 1);
  }

  // Sutherland–Hodgman polygon clip to an axis-aligned rectangle.
  function clipPolygon(pts, r) {
    const edges = [
      [(p) => p[0] >= r.x, (a, b) => lerpX(a, b, r.x)],
      [(p) => p[0] <= r.x + r.w, (a, b) => lerpX(a, b, r.x + r.w)],
      [(p) => p[1] >= r.y, (a, b) => lerpY(a, b, r.y)],
      [(p) => p[1] <= r.y + r.h, (a, b) => lerpY(a, b, r.y + r.h)],
    ];
    let poly = pts;
    for (const [inside, cut] of edges) {
      if (!poly.length) break;
      const next = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        const ia = inside(a);
        const ib = inside(b);
        if (ia) next.push(a);
        if (ia !== ib) next.push(cut(a, b));
      }
      poly = next;
    }
    return poly;
  }
  const lerpX = (a, b, x) => [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
  const lerpY = (a, b, y) => [a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]), y];

  // ---------- OSM water (Overpass "out geom") ----------
  const LINE_KINDS = ['river', 'canal', 'stream', 'drain', 'ditch'];

  // Green categories: OSM key=value -> category id.
  const GREEN_TAGS = {
    forest: [['landuse', 'forest'], ['natural', 'wood']],
    park: [['leisure', 'park'], ['leisure', 'garden'], ['landuse', 'recreation_ground']],
    grass: [['landuse', 'grass'], ['landuse', 'meadow'], ['landuse', 'village_green'], ['natural', 'grassland']],
    scrub: [['natural', 'scrub'], ['natural', 'heath']],
    orchard: [['landuse', 'orchard'], ['landuse', 'vineyard']],
  };
  const GREEN_KINDS = Object.keys(GREEN_TAGS);

  function greenKind(tags) {
    for (const k of GREEN_KINDS)
      if (GREEN_TAGS[k].some(([key, v]) => tags[key] === v)) return k;
    return null;
  }

  // Road layers (bottom-to-top drawing order): OSM highway=* -> base width (mm).
  const ROAD_GROUPS = {
    r_path: { label: 'Senderos', kinds: { path: 0.15, footway: 0.15, cycleway: 0.15, bridleway: 0.15, steps: 0.15 } },
    r_track: { label: 'Caminos', kinds: { track: 0.2 } },
    r_service: { label: 'Vías de servicio', kinds: { service: 0.25 } },
    r_street: { label: 'Calles', kinds: { residential: 0.45, living_street: 0.45, pedestrian: 0.35 } },
    r_minor: {
      label: 'Carreteras secundarias',
      kinds: { unclassified: 0.45, tertiary: 0.6, tertiary_link: 0.4, secondary: 0.7, secondary_link: 0.45 },
    },
    r_major: {
      label: 'Carreteras principales',
      kinds: { primary: 0.8, primary_link: 0.5, trunk: 0.9, trunk_link: 0.55, motorway: 1, motorway_link: 0.6 },
    },
  };
  const ROAD_KIND_GROUP = Object.fromEntries(
    Object.entries(ROAD_GROUPS).flatMap(([g, def]) => Object.keys(def.kinds).map((k) => [k, g]))
  );

  function overpassQuery(b, { water = true, green = true, roads = false } = {}) {
    const bb = `${b.south},${b.west},${b.north},${b.east}`;
    const sel = [];
    const add = (key, v) => sel.push(`way["${key}"="${v}"](${bb});`, `relation["${key}"="${v}"](${bb});`);
    if (water) {
      add('natural', 'water');
      add('landuse', 'reservoir');
      add('waterway', 'riverbank');
      sel.push(`way["natural"="coastline"](${bb});`);
      sel.push(`way["waterway"~"^(${LINE_KINDS.join('|')})$"](${bb});`);
    }
    if (green) for (const k of GREEN_KINDS) for (const [key, v] of GREEN_TAGS[k]) add(key, v);
    if (roads) {
      sel.push(`way["highway"~"^(${Object.keys(ROAD_KIND_GROUP).join('|')})$"](${bb});`);
      add('landuse', 'residential'); // urban core, used as a reference layer
    }
    return `[out:json][timeout:90];\n(\n  ${sel.join('\n  ')}\n);\nout geom;`;
  }

  const toLL = (geom) => geom.map((p) => [p.lon, p.lat]);
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];

  function assembleRings(parts) {
    const pool = parts.filter((p) => p.length > 1).map((p) => p.slice());
    const rings = [];
    while (pool.length) {
      let ring = pool.pop();
      let grown = true;
      while (!same(ring[0], ring[ring.length - 1]) && grown) {
        grown = false;
        const end = ring[ring.length - 1];
        for (let i = 0; i < pool.length; i++) {
          const p = pool[i];
          if (same(p[0], end)) ring = ring.concat(p.slice(1));
          else if (same(p[p.length - 1], end)) ring = ring.concat(p.slice(0, -1).reverse());
          else continue;
          pool.splice(i, 1);
          grown = true;
          break;
        }
      }
      if (ring.length > 2) rings.push(ring);
    }
    return rings;
  }

  // Returns { water: { areas, lines }, green: { forest: [areas], ... } }.
  // An area is an array of rings [[lon,lat],...] (drawn with even-odd fill).
  // Returns also roads: { lines: [{ kind, coords }], urban: [areas] }.
  function parseOsm(json) {
    const water = { areas: [], lines: [], coast: [] };
    const green = Object.fromEntries(GREEN_KINDS.map((k) => [k, []]));
    const roads = { lines: [], urban: [] };
    for (const el of json.elements || []) {
      const tags = el.tags || {};
      let rings = null;
      if (el.type === 'way' && el.geometry) {
        const coords = toLL(el.geometry);
        if (LINE_KINDS.includes(tags.waterway)) {
          water.lines.push({ kind: tags.waterway, coords });
          continue;
        }
        if (tags.natural === 'coastline') {
          water.coast.push(coords); // must not fall through: closed coastlines are islands
          continue;
        }
        if (ROAD_KIND_GROUP[tags.highway]) {
          roads.lines.push({ kind: tags.highway, coords });
          continue;
        }
        if (coords.length > 3 && same(coords[0], coords[coords.length - 1])) rings = [coords];
      } else if (el.type === 'relation' && el.members) {
        rings = assembleRings(
          el.members.filter((m) => m.type === 'way' && m.geometry).map((m) => toLL(m.geometry))
        );
      }
      if (!rings || !rings.length) continue;
      const g = greenKind(tags);
      if (g) green[g].push(rings);
      else if (tags.landuse === 'residential') roads.urban.push(rings);
      else water.areas.push(rings);
    }
    return { water, green, roads };
  }

  // ---------- OSM via vector tiles (OpenMapTiles schema, e.g. OpenFreeMap) ----------
  // Input: [{ z, x, y, extent, layers: { name: [{ type, props, geom }] } }] where
  // type is 1/2/3 (point/line/polygon) and geom is a list of rings/lines of
  // [x, y] tile coordinates. Output: the same model as parseOsm, plus
  // water.sea (ocean polygons) and fillRule 'nonzero': tiles overlap in their
  // buffers and MVT rings have consistent winding, so even-odd would punch holes.
  const OMT_ROAD = {
    motorway: 'motorway', trunk: 'trunk', primary: 'primary', secondary: 'secondary',
    tertiary: 'tertiary', minor: 'residential', service: 'service', track: 'track',
  };
  const OMT_PATH = ['pedestrian', 'footway', 'cycleway', 'steps', 'bridleway', 'path'];

  function omtGreen(cls, sub) {
    if (cls === 'wood') return 'forest';
    if (cls === 'grass') {
      if (['park', 'garden', 'recreation_ground'].includes(sub)) return 'park';
      if (['scrub', 'heath'].includes(sub)) return 'scrub';
      return 'grass';
    }
    if (cls === 'farmland' && ['orchard', 'vineyard'].includes(sub)) return 'orchard';
    return null;
  }

  function parseMvt(tiles) {
    const water = { areas: [], lines: [], coast: [], sea: [] };
    const green = Object.fromEntries(GREEN_KINDS.map((k) => [k, []]));
    const roads = { lines: [], urban: [] };
    for (const t of tiles) {
      const n = 2 ** t.z;
      const ll = ([x, y]) => [
        xToLon(((t.x + x / t.extent) / n) * TILE),
        yToLat(((t.y + y / t.extent) / n) * TILE),
      ];
      const area = (f) => f.geom.map((r) => r.map(ll));
      const feats = (name, type) => (t.layers[name] || []).filter((f) => f.type === type);
      for (const f of feats('water', 3))
        if (f.props.class === 'ocean') water.sea.push(area(f));
        else if (f.props.class !== 'swimming_pool') water.areas.push(area(f));
      for (const f of feats('waterway', 2))
        if (LINE_KINDS.includes(f.props.class))
          for (const l of f.geom) water.lines.push({ kind: f.props.class, coords: l.map(ll) });
      for (const f of feats('landcover', 3)) {
        const g = omtGreen(f.props.class, f.props.subclass);
        if (g) green[g].push(area(f));
      }
      for (const f of feats('landuse', 3)) if (f.props.class === 'residential') roads.urban.push(area(f));
      for (const f of feats('transportation', 2)) {
        const kind = f.props.class === 'path'
          ? (OMT_PATH.includes(f.props.subclass) ? f.props.subclass : 'path')
          : OMT_ROAD[f.props.class];
        if (kind) for (const l of f.geom) roads.lines.push({ kind, coords: l.map(ll) });
      }
    }
    return { water, green, roads, fillRule: 'nonzero' };
  }

  // Tiles of zoom z covering geographic bounds.
  function tilesFor(b, z) {
    const n = 2 ** z;
    const tx = (lon) => Math.floor((lonToX(lon) / TILE) * n);
    const ty = (lat) => Math.floor((latToY(lat) / TILE) * n);
    const out = [];
    for (let y = ty(b.north); y <= ty(b.south); y++)
      for (let x = tx(b.west); x <= tx(b.east); x++) out.push({ z, x, y });
    return out;
  }

  // ---------- SVG assembly ----------
  const fmt = (n) => Math.round(n * 100) / 100;

  function pathData(polylines, close) {
    let d = '';
    for (const p of polylines) {
      d += `M${fmt(p[0][0])},${fmt(p[0][1])}L`;
      for (let i = 1; i < p.length; i++) d += `${fmt(p[i][0])},${fmt(p[i][1])} `;
      if (close) d += 'Z';
    }
    return d;
  }

  function contourPaths(contours, dem, box, layout, opts) {
    const f = 2 ** dem.z;
    const rect = layout.map;
    const tol = 0.03;
    const minor = [];
    const major = [];
    for (const lvl of contours.levels) {
      const step = Math.round(lvl.value / opts.interval);
      const isMajor = opts.majorEvery > 0 && step % opts.majorEvery === 0;
      const target = isMajor ? major : minor;
      for (const ring of lvl.rings) {
        const mm = ring.map(([x, y]) => box.toMM((dem.gx0 + x) / f, (dem.gy0 + y) / f));
        if (opts.minLength > 0 && polylineLength(mm) < opts.minLength) continue;
        for (const piece of clipPolyline(mm, rect)) {
          const s = simplify(piece, tol);
          if (s.length > 1) target.push(s);
        }
      }
    }
    return { minor: pathData(minor, false), major: pathData(major, false) };
  }

  function areaPolys(areas, box, rect) {
    const proj = ([lon, lat]) => box.toMM(lonToX(lon), latToY(lat));
    const polys = [];
    for (const area of areas)
      for (const ring of area) {
        const c = clipPolygon(simplify(ring.map(proj), 0.02), rect);
        if (c.length > 2) polys.push(c);
      }
    return polys;
  }

  // Returns { areas: d, lines: { kind: polylines } }.
  function waterPaths(water, box, layout, opts) {
    const rect = layout.map;
    const proj = ([lon, lat]) => box.toMM(lonToX(lon), latToY(lat));
    const lines = {};
    for (const l of water.lines) {
      if (!opts.layers['w_' + l.kind]) continue;
      for (const piece of clipPolyline(l.coords.map(proj), rect))
        (lines[l.kind] = lines[l.kind] || []).push(simplify(piece, 0.02));
    }
    const areas = opts.layers.waterAreas ? pathData(areaPolys(water.areas, box, rect), true) : '';
    // Sea: ready-made ocean polygons (vector tiles) or built from coastlines
    // (Overpass). Both have sea clockwise / land anticlockwise: nonzero fill.
    const sea = !opts.layers.sea
      ? ''
      : pathData(water.sea
        ? areaPolys(water.sea, box, rect)
        : seaPolygons((water.coast || []).map((c) => c.map(proj)), rect, opts.allSea), true);
    return { areas, lines, sea };
  }

  // ---------- Sea from OSM coastlines ----------
  // Coastlines are lines with land on the left and sea on the right. We clip them
  // to the frame and close the sea side by walking the frame border clockwise
  // (screen coordinates, y down). Closed rings inside the frame are islands and
  // become holes (even-odd fill). With no coastline crossing the frame, the
  // whole frame is sea when there are islands or when `allSea` says so (DEM).
  function seaPolygons(chainsMM, r, allSea) {
    const P = 2 * (r.w + r.h);
    const x1 = r.x + r.w;
    const y1 = r.y + r.h;
    const perim = ([x, y]) => {
      // Snap to the nearest edge: top, right, bottom, left.
      const d = [y - r.y, x1 - x, y1 - y, x - r.x].map(Math.abs);
      const edge = d.indexOf(Math.min(...d));
      if (edge === 0) return Math.min(Math.max(x - r.x, 0), r.w);
      if (edge === 1) return r.w + Math.min(Math.max(y - r.y, 0), r.h);
      if (edge === 2) return r.w + r.h + Math.min(Math.max(x1 - x, 0), r.w);
      return 2 * r.w + r.h + Math.min(Math.max(y1 - y, 0), r.h);
    };
    const pointAt = (t) => {
      t = ((t % P) + P) % P;
      if (t <= r.w) return [r.x + t, r.y];
      if (t <= r.w + r.h) return [x1, r.y + t - r.w];
      if (t <= 2 * r.w + r.h) return [x1 - (t - r.w - r.h), y1];
      return [r.x, y1 - (t - 2 * r.w - r.h)];
    };
    const corners = [0, r.w, r.w + r.h, 2 * r.w + r.h];
    const cw = (a, b) => (((b - a) % P) + P) % P; // clockwise distance a -> b

    const pieces = [];
    const islands = [];
    for (const chain of mergeChains(chainsMM)) {
      const closed = chain.length > 3 && same(chain[0], chain[chain.length - 1]);
      const inside = chain.every(([x, y]) => x >= r.x && x <= x1 && y >= r.y && y <= y1);
      if (closed && inside) {
        islands.push(chain);
        continue;
      }
      let parts = clipPolyline(chain, r);
      // A closed chain starting inside the frame is split at its start: rejoin.
      if (closed && parts.length > 1 && same(parts[0][0], chain[0]))
        parts = [parts[parts.length - 1].concat(parts[0].slice(1)), ...parts.slice(1, -1)];
      for (const pts of parts) pieces.push({ pts, tin: perim(pts[0]), tout: perim(pts[pts.length - 1]) });
    }

    const rings = [];
    const used = new Set();
    for (const start of pieces) {
      if (used.has(start)) continue;
      used.add(start);
      const ring = start.pts.map(pointCopy);
      let cur = start;
      for (let guard = 0; guard <= pieces.length; guard++) {
        let next = null;
        let best = Infinity;
        for (const q of pieces) {
          if (used.has(q) && q !== start) continue;
          const d = cw(cur.tout, q.tin);
          if (d < best) {
            best = d;
            next = q;
          }
        }
        for (const c of corners
          .map((c) => [cw(cur.tout, c), c])
          .filter(([d]) => d > 0 && d < best)
          .sort((a, b) => a[0] - b[0]))
          ring.push(pointAt(c[1]));
        if (next === start || !next) break;
        used.add(next);
        ring.push(...next.pts);
        cur = next;
      }
      rings.push(ring);
    }
    if (!pieces.length && (islands.length || allSea))
      rings.push([0, r.w, r.w + r.h, 2 * r.w + r.h].map(pointAt));
    return rings.concat(islands).filter((ring) => ring.length > 2);
  }
  const pointCopy = (p) => [p[0], p[1]];

  // Joins coastline ways end-to-start (they share orientation).
  function mergeChains(lines) {
    const byStart = new Map();
    const key = (p) => p[0].toFixed(4) + ',' + p[1].toFixed(4);
    for (const l of lines) if (l.length > 1) byStart.set(key(l[0]), (byStart.get(key(l[0])) || []).concat([l]));
    const used = new Set();
    const chains = [];
    const take = (l) => {
      used.add(l);
      const lst = byStart.get(key(l[0]));
      lst.splice(lst.indexOf(l), 1);
    };
    // Start from ways that nobody continues into, then whatever is left (rings).
    const ends = new Set(lines.map((l) => key(l[l.length - 1])));
    const order = lines.filter((l) => !ends.has(key(l[0]))).concat(lines);
    for (const first of order) {
      if (used.has(first) || first.length < 2) continue;
      take(first);
      let chain = first.slice();
      for (;;) {
        const nexts = byStart.get(key(chain[chain.length - 1]));
        if (!nexts || !nexts.length || same(chain[0], chain[chain.length - 1])) break;
        const n = nexts[0];
        take(n);
        chain = chain.concat(n.slice(1));
      }
      chains.push(chain);
    }
    return chains;
  }

  // Returns { kind: d } for enabled green categories.
  function greenPaths(green, box, layout, opts) {
    const out = {};
    for (const k of GREEN_KINDS)
      if (opts.layers['g_' + k] && green[k].length)
        out[k] = pathData(areaPolys(green[k], box, layout.map), true);
    return out;
  }

  // Returns { urban: d, groups: { groupId: [{ width, d }] } } for enabled groups.
  // The urban area is always computed: hidden in the SVG when its layer is off.
  function roadPaths(roads, box, layout, opts) {
    const rect = layout.map;
    const proj = ([lon, lat]) => box.toMM(lonToX(lon), latToY(lat));
    const byKind = {};
    for (const l of roads.lines) {
      if (!opts.layers[ROAD_KIND_GROUP[l.kind]]) continue;
      for (const piece of clipPolyline(l.coords.map(proj), rect))
        (byKind[l.kind] = byKind[l.kind] || []).push(simplify(piece, 0.02));
    }
    const groups = {};
    for (const [g, def] of Object.entries(ROAD_GROUPS))
      groups[g] = Object.entries(def.kinds)
        .filter(([k]) => byKind[k])
        .map(([k, w]) => ({ width: w, d: pathData(byKind[k], false) }));
    const urban = pathData(areaPolys(roads.urban, box, rect), true);
    return { urban, groups };
  }

  // Lays out a string with an opentype.js font and returns SVG path data.
  function textToPath(font, text, cx, baseline, size, tracking) {
    const glyphs = font.stringToGlyphs(text);
    const sc = size / font.unitsPerEm;
    const adv = glyphs.map((g, i) => {
      let a = g.advanceWidth * sc;
      if (i < glyphs.length - 1)
        a += font.getKerningValue(g, glyphs[i + 1]) * sc + tracking * size;
      return a;
    });
    let x = cx - adv.reduce((s, a) => s + a, 0) / 2;
    let d = '';
    glyphs.forEach((g, i) => {
      d += g.getPath(x, baseline, size).toPathData(3);
      x += adv[i];
    });
    return d;
  }

  const esc = (s) =>
    String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  function textElement(font, text, layout, y, size, tracking, color, weight) {
    if (!text) return '';
    if (font)
      return `<path fill="${color}" d="${textToPath(font, text, layout.W / 2, y, size, tracking)}"/>`;
    return `<text x="${fmt(layout.W / 2)}" y="${fmt(y)}" font-family="Jost, Futura, sans-serif" font-weight="${weight}" font-size="${fmt(size)}" letter-spacing="${fmt(tracking * size)}" text-anchor="middle" fill="${color}">${esc(text)}</text>`;
  }

  const WATER_WIDTH = { river: 1, canal: 0.6, stream: 0.4, drain: 0.25, ditch: 0.25 };
  const LABELS = {
    river: 'Ríos', canal: 'Canales', stream: 'Arroyos', drain: 'Desagües', ditch: 'Acequias',
    forest: 'Bosque', park: 'Parques y jardines', grass: 'Prados y hierba',
    scrub: 'Matorral', orchard: 'Frutales y viñedo',
  };

  // Inkscape layer: one per UI checkbox, emitted even when empty so the
  // document structure always mirrors the selection.
  const layer = (id, label, body) =>
    `<g id="${id}" inkscape:groupmode="layer" inkscape:label="${label}">${body ? '\n' + body + '\n' : ''}</g>`;

  // Bottom-to-top drawing order of the water line layers.
  const WATER_ORDER = ['ditch', 'drain', 'stream', 'canal', 'river'];

  function buildSvg({ layout, contourD, waterD, greenD, roadD, style, layers, title, subtitle, fonts, fillRule = 'evenodd' }) {
    const { W, H, map } = layout;
    const L = layers;
    const p = (attrs, d) => (d ? `<path ${attrs} d="${d}"/>` : '');
    const out = [
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">`,
      layer('papel', 'Papel', `<rect width="${W}" height="${H}" fill="${style.paper}"/>`),
      layer('fondo-mapa', 'Fondo del mapa',
        `<rect x="${fmt(map.x)}" y="${fmt(map.y)}" width="${fmt(map.w)}" height="${fmt(map.h)}" fill="${style.mapBg}"/>`),
    ];
    for (const k of GREEN_KINDS)
      if (L['g_' + k])
        out.push(layer('verde-' + k, 'Verde - ' + LABELS[k],
          p(`fill="${style.green}" fill-opacity="${style.greenOpacity}" fill-rule="${fillRule}"`, greenD && greenD[k])));
    // Urban area (OSM landuse=residential): visible when its layer is on; when
    // off it is still emitted, hidden, as a clipping template for Inkscape.
    const urban = layer('casco-urbano', L.urban ? 'Casco urbano' : 'Casco urbano (oculta)',
      p(`fill="${style.urban}" fill-rule="${fillRule}"`, roadD && roadD.urban));
    out.push(L.urban ? urban : urban.replace('<g ', '<g style="display:none" '));
    const cAttrs = `fill="none" stroke="${style.contour}" stroke-linejoin="round" stroke-linecap="round"`;
    if (L.minor) out.push(layer('curvas', 'Curvas de nivel', p(`${cAttrs} stroke-width="${style.minorWidth}"`, contourD.minor)));
    if (L.major) out.push(layer('curvas-maestras', 'Curvas maestras', p(`${cAttrs} stroke-width="${style.majorWidth}"`, contourD.major)));
    if (L.sea)
      out.push(layer('mar', 'Agua - Mar', p(`fill="${style.water}" fill-rule="nonzero"`, waterD && waterD.sea)));
    if (L.waterAreas)
      out.push(layer('agua-laminas', 'Agua - Láminas', p(`fill="${style.water}" fill-rule="${fillRule}"`, waterD && waterD.areas)));
    for (const kind of WATER_ORDER)
      if (L['w_' + kind]) {
        const lines = waterD && waterD.lines[kind];
        out.push(layer('agua-' + kind, 'Agua - ' + LABELS[kind],
          p(`fill="none" stroke="${style.water}" stroke-linejoin="round" stroke-linecap="round" stroke-width="${fmt(WATER_WIDTH[kind] * style.waterWidth)}"`,
            lines && pathData(lines, false))));
      }
    const rAttrs = `fill="none" stroke="${style.road}" stroke-linejoin="round" stroke-linecap="round"`;
    for (const [g, def] of Object.entries(ROAD_GROUPS))
      if (L[g]) {
        const parts = ((roadD && roadD.groups[g]) || [])
          .map(({ width, d }) => p(`${rAttrs} stroke-width="${fmt(width * style.roadWidth)}"`, d));
        out.push(layer('vias-' + g.slice(2), def.label, parts.join('\n')));
      }
    // Hidden reference layer: show it in Inkscape to use as a clip for the core.
    if (L.title)
      out.push(layer('titulo', 'Título',
        textElement(fonts.title, title, layout, layout.titleY, layout.titleSize, 0.03, style.text, 500)));
    if (L.subtitle)
      out.push(layer('coordenadas', 'Coordenadas',
        textElement(fonts.subtitle, subtitle, layout, layout.subtitleY, layout.subtitleSize, 0.04, style.text, 400)));
    out.push('</svg>');
    return out.join('\n');
  }

  // Nominatim search results → { name, lat, lon, bounds }.
  function parsePlaces(json) {
    return json
      .map((p) => {
        const [south, north, west, east] = (p.boundingbox || []).map(Number);
        return Object.freeze({
          name: String(p.display_name || ''),
          lat: Number(p.lat),
          lon: Number(p.lon),
          bounds: { south, north, west, east },
        });
      })
      .filter((p) => [p.lat, p.lon, ...Object.values(p.bounds)].every(Number.isFinite));
  }

  // Nominatim reverse result → "TOWN, COUNTRY" in capitals, or null.
  function parsePlaceTitle(json) {
    const a = json.address || {};
    const town = a.city || a.town || a.village || a.municipality || a.hamlet;
    return town ? [town, a.country].filter(Boolean).join(', ').toLocaleUpperCase('es') : null;
  }

  const api = {
    lonToX, latToY, xToLon, yToLat, metersPerPixel,
    POSTER_SIZES, posterLayout, frameBox, formatCoords, parseCoords, parsePlaces, parsePlaceTitle,
    chooseZoom, planDem, decodeTerrarium, countNoData, fillFromAncestor, cleanDem,
    gaussianBlur, extractContours,
    simplify, clipPolyline, clipPolygon, assembleRings, seaPolygons,
    overpassQuery, parseOsm, parseMvt, tilesFor, contourPaths, waterPaths, greenPaths, roadPaths, buildSvg,
    LINE_KINDS, GREEN_KINDS, ROAD_GROUPS,
  };
  root.PosterCore = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
