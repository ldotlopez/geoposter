// UI wiring + network adapters (DEM tiles, vector tiles, Overpass, fonts).
// Logic lives in core.js.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '@fontsource/jost/400.css';
import '@fontsource/jost/500.css';
import opentype from 'opentype.js';
import { contours } from 'd3-contour';
import * as C from './core.js';
import jostMediumUrl from '@fontsource/jost/files/jost-latin-500-normal.woff';
import jostRegularUrl from '@fontsource/jost/files/jost-latin-400-normal.woff';

  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const DEM_URL = (t) =>
    `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${t.z}/${t.x}/${t.y}.png`;
  const NOMINATIM = 'https://nominatim.openstreetmap.org';
  const OFM_TILEJSON = 'https://tiles.openfreemap.org/planet';
  const MVT_MAX_TILES = 150;
  const OVERPASS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];
  const FONT_URLS = {
    title: jostMediumUrl,
    subtitle: jostRegularUrl,
  };
  const DEFAULT_VIEW = { lat: 41.5823406, lon: -5.6641425, zoom: 13.5 };
  const STORE_KEY = 'contour-poster-v2'; // serialized like the URL hash
  localStorage.removeItem('contour-poster-v1');

  // ---------- adapters: elevation ----------
  // Terrarium tiles sometimes come empty (nodata) at high zoom: holes are filled
  // by bilinear resampling from ancestor tiles (z-1 .. z-4).
  async function fetchDem(plan, onProgress) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const tileCache = new Map();
    const tileValues = (t) => {
      const key = `${t.z}/${t.x}/${t.y}`;
      if (!tileCache.has(key))
        tileCache.set(key, (async () => {
          const r = await fetch(DEM_URL(t));
          if (!r.ok) throw new Error(`tesela ${key}: HTTP ${r.status}`);
          const bmp = await createImageBitmap(await r.blob(), {
            colorSpaceConversion: 'none',
            premultiplyAlpha: 'none',
          });
          ctx.clearRect(0, 0, 256, 256);
          ctx.drawImage(bmp, 0, 0);
          return C.decodeTerrarium(ctx.getImageData(0, 0, 256, 256).data, 256, 256);
        })());
      return tileCache.get(key);
    };

    const cw = (plan.tx1 - plan.tx0 + 1) * 256;
    const mosaic = new Float32Array(cw * (plan.ty1 - plan.ty0 + 1) * 256);
    let done = 0;
    await Promise.all(
      plan.tiles.map(async (t) => {
        const v = Float32Array.from(await tileValues(t));
        for (let dz = 1; dz <= 4 && C.countNoData(v) > 0; dz++) {
          const p = { z: t.z - dz, x: t.x >> dz, y: t.y >> dz };
          C.fillFromAncestor(v, await tileValues(p), dz, t.x - (p.x << dz), t.y - (p.y << dz));
        }
        const ox = (t.x - plan.tx0) * 256;
        const oy = (t.y - plan.ty0) * 256;
        for (let j = 0; j < 256; j++) mosaic.set(v.subarray(j * 256, j * 256 + 256), (oy + j) * cw + ox);
        onProgress(++done, plan.tiles.length);
      })
    );
    const out = new Float32Array(plan.w * plan.h);
    const dx = plan.gx0 - plan.tx0 * 256;
    const dy = plan.gy0 - plan.ty0 * 256;
    for (let j = 0; j < plan.h; j++)
      out.set(mosaic.subarray((dy + j) * cw + dx, (dy + j) * cw + dx + plan.w), j * plan.w);
    return C.cleanDem(out);
  }

  // ---------- adapters: OSM via vector tiles (OpenFreeMap) ----------
  let mvtLibs = null;
  let mvtTemplate = null;
  const loadMvtLibs = () =>
    (mvtLibs ||= Promise.all([import('@mapbox/vector-tile'), import('pbf')]).then(([vt, pbf]) => ({
      VectorTile: vt.VectorTile,
      Pbf: pbf.default,
    })));
  const tileTemplate = () =>
    (mvtTemplate ||= fetch(OFM_TILEJSON)
      .then((r) => {
        if (!r.ok) throw new Error(`OpenFreeMap: HTTP ${r.status}`);
        return r.json();
      })
      .then((j) => j.tiles[0])
      .catch((e) => {
        mvtTemplate = null; // let a retry ask again
        throw e;
      }));

  async function pool(items, n, fn) {
    const out = new Array(items.length);
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(n, items.length) }, async () => {
        while (next < items.length) {
          const k = next++;
          out[k] = await fn(items[k]);
        }
      })
    );
    return out;
  }

  const MVT_LAYERS = ['water', 'waterway', 'landcover', 'landuse', 'transportation'];

  // Returns { model, z }. Zoom 14 has full detail; bigger frames drop to lower
  // zooms (less detail: tracks, paths and small features may disappear).
  async function fetchMvt(bounds, onProgress, cancelled) {
    const [{ VectorTile, Pbf }, tpl] = await Promise.all([loadMvtLibs(), tileTemplate()]);
    let z = 14;
    let tiles;
    while ((tiles = C.tilesFor(bounds, z)).length > MVT_MAX_TILES && z > 8) z--;
    let done = 0;
    const one = async (t) => {
      for (let attempt = 0; ; attempt++) {
        if (cancelled()) throw new Error('cancelado');
        try {
          const r = await fetch(tpl.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y));
          if (r.status === 204 || r.status === 404) return { ...t, extent: 4096, layers: {} };
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const vt = new VectorTile(new Pbf(await r.arrayBuffer()));
          const layers = {};
          let extent = 4096;
          for (const name of MVT_LAYERS) {
            const L = vt.layers[name];
            if (!L) continue;
            extent = L.extent;
            layers[name] = [];
            for (let i = 0; i < L.length; i++) {
              const f = L.feature(i);
              if (f.type === 1) continue;
              layers[name].push({
                type: f.type,
                props: f.properties,
                geom: f.loadGeometry().map((ring) => ring.map((p) => [p.x, p.y])),
              });
            }
          }
          return { ...t, extent, layers };
        } catch (e) {
          if (attempt >= 2) throw new Error(`tesela ${t.z}/${t.x}/${t.y}: ${e.message}`);
          await sleep(800 * (attempt + 1));
        }
      }
    };
    const decoded = await pool(tiles, 8, async (t) => {
      const d = await one(t);
      onProgress(++done, tiles.length, z);
      return d;
    });
    return { model: C.parseMvt(decoded), z };
  }

  // ---------- adapters: place search (Nominatim) ----------
  // Its usage policy forbids search-as-you-type: only call on explicit request.
  async function nominatim(path, params) {
    const q = new URLSearchParams({ ...params, format: 'jsonv2', 'accept-language': 'es' });
    const r = await fetch(`${NOMINATIM}/${path}?${q}`, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  const searchPlaces = async (query) => C.parsePlaces(await nominatim('search', { q: query, limit: 5 }));
  const placeTitle = async ([lat, lon]) => C.parsePlaceTitle(await nominatim('reverse', { lat, lon, zoom: 14 }));

  // ---------- adapters: OSM via Overpass ----------
  // Overpass is often saturated: every request has a timeout, and when all
  // endpoints fail we retry with growing waits. `cancelled()` stops old jobs.
  const OSM_TIMEOUT_MS = 100000;
  const OSM_BACKOFF_S = [0, 10, 20, 40, 60];

  // part: 'water' | 'green' | 'roads' (separate queries: the green one is heavy
  // and may time out without costing us the water).
  async function fetchOverpass(bounds, part, onProgress, cancelled) {
    const q = C.overpassQuery(bounds, { water: part === 'water', green: part === 'green', roads: part === 'roads' });
    const body = 'data=' + encodeURIComponent(q);
    let lastErr;
    for (let round = 0; round < OSM_BACKOFF_S.length; round++) {
      for (let s = OSM_BACKOFF_S[round]; s > 0; s--) {
        if (cancelled()) throw new Error('cancelado');
        onProgress(`servidor saturado; reintento ${round}/${OSM_BACKOFF_S.length - 1} en ${s} s`);
        await sleep(1000);
      }
      for (const url of OVERPASS) {
        if (cancelled()) throw new Error('cancelado');
        const host = new URL(url).host;
        onProgress(`consultando ${host}…`);
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), OSM_TIMEOUT_MS);
        try {
          const r = await fetch(url, {
            method: 'POST',
            body,
            signal: ctrl.signal,
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          });
          if (!r.ok) throw new Error(`${host}: HTTP ${r.status}`);
          const text = await r.text();
          if (!text.trimStart().startsWith('{')) throw new Error(`${host}: respuesta no válida`);
          const json = JSON.parse(text);
          // Server-side timeouts come back as HTTP 200 with partial data + remark.
          if (json.remark && /error/i.test(json.remark))
            throw new Error(`${host}: ${json.remark.replace(/^.*error:\s*/i, '').slice(0, 80)}`);
          return C.parseOsm(json)[part];
        } catch (e) {
          lastErr = e.name === 'AbortError' ? new Error(`${host}: sin respuesta`) : e;
        } finally {
          clearTimeout(timer);
        }
      }
    }
    throw lastErr;
  }

  // Local cache of Overpass results; data is fetched for an enlarged box so
  // small reframes reuse it. (Vector tiles rely on the browser HTTP cache.)
  const OSM_CACHE_KEY = 'contour-poster-osm-v3'; // v1: empty results; v2: no coastline
  for (const old of ['v1', 'v2']) localStorage.removeItem('contour-poster-osm-' + old);
  const contains = (o, i) =>
    o.west <= i.west && o.east >= i.east && o.south <= i.south && o.north >= i.north;
  const expand = (b, f) => {
    const dx = (b.east - b.west) * f;
    const dy = (b.north - b.south) * f;
    return { west: b.west - dx, east: b.east + dx, south: b.south - dy, north: b.north + dy };
  };
  const osmCacheList = () => {
    try {
      return JSON.parse(localStorage.getItem(OSM_CACHE_KEY)) || [];
    } catch {
      return [];
    }
  };
  const osmCacheGet = (part, b) =>
    (osmCacheList().find((e) => e.part === part && contains(e.bounds, b)) || {}).data || null;
  function osmCachePut(part, bounds, data) {
    const list = osmCacheList().slice(-5).concat([{ part, bounds, data }]);
    for (let i = 0; i < list.length; i++) {
      try {
        localStorage.setItem(OSM_CACHE_KEY, JSON.stringify(list.slice(i)));
        return;
      } catch {
        /* quota exceeded: drop the oldest entry and retry */
      }
    }
  }

  const fontsPromise = Promise.all(
    Object.entries(FONT_URLS).map(async ([k, url]) => {
      try {
        const buf = await (await fetch(url)).arrayBuffer();
        return [k, opentype.parse(buf)];
      } catch (e) {
        console.warn('Fuente no disponible, se usará <text>:', e);
        return [k, null];
      }
    })
  ).then(Object.fromEntries);

  // ---------- form state ----------
  const FIELDS = [
    'title', 'subtitle', 'size', 'customW', 'customH', 'interval', 'majorEvery',
    'smoothing', 'minLength', 'demZoom', 'minorWidth', 'majorWidth', 'waterWidth',
    'paper', 'mapBg', 'contour', 'water', 'green', 'greenOpacity', 'road', 'roadWidth', 'urban', 'text', 'source',
  ];
  const LAYERS = [
    'minor', 'major', 'sea', 'waterAreas', ...C.LINE_KINDS.map((k) => 'w_' + k),
    ...C.GREEN_KINDS.map((k) => 'g_' + k), ...Object.keys(C.ROAD_GROUPS), 'urban', 'title', 'subtitle',
  ];
  FIELDS.push(...LAYERS.map((l) => 'ly_' + l));
  const val = (id) => {
    const el = $(id);
    return el.type === 'checkbox' ? el.checked : el.type === 'number' ? +el.value : el.value;
  };

  // ---------- state: URL hash (permalink) + localStorage ----------
  // Format: f=lat,lon,widthMeters plus every field that differs from its
  // default. The frame is stored (not the map zoom) so a link reproduces the
  // same poster on any screen size.
  const DEFAULTS = Object.fromEntries(FIELDS.map((f) => [f, val(f)]));
  const enc = (v) => (typeof v === 'boolean' ? (v ? '1' : '0') : String(v).replace(/^#/, ''));
  const dec = (el, v) => {
    if (el.type === 'checkbox') el.checked = v === '1';
    else el.value = el.type === 'color' ? '#' + v : v;
  };

  function serializeState() {
    const q = new URLSearchParams();
    if (frameRect) {
      const f = getFrame();
      const width = f.span * C.metersPerPixel(f.lat, 0);
      q.set('f', `${f.lat.toFixed(6)},${f.lon.toFixed(6)},${Math.round(width)}`);
    }
    for (const f of FIELDS) {
      const v = val(f);
      if (v !== DEFAULTS[f] || f === 'subtitle') q.set(f, enc(v)); // the printed text always travels
    }
    return q.toString();
  }

  // Applies fields from a serialized state; returns its frame or null.
  function applyState(str) {
    const q = new URLSearchParams(str);
    for (const [k, v] of q) if (FIELDS.includes(k)) dec($(k), v);
    if ($('source').selectedIndex < 0) $('source').value = DEFAULTS.source;
    const m = (q.get('f') || '').split(',').map(Number);
    if (m.length !== 3 || m.some((n) => !Number.isFinite(n))) return null;
    if (!q.has('subtitle')) $('subtitle').value = C.formatCoords(m[0], m[1]);
    return { lat: m[0], lon: m[1], span: m[2] / C.metersPerPixel(m[0], 0) };
  }

  let restoring = true; // no saving while the initial state is applied
  let lastHash = '';
  function saveState() {
    if (restoring) return;
    const str = serializeState();
    lastHash = '#' + str;
    history.replaceState(null, '', lastHash);
    localStorage.setItem(STORE_KEY, str);
  }

  function posterSize() {
    const s = val('size');
    $('customSize').hidden = s !== 'custom';
    return s === 'custom' ? [val('customW'), val('customH')] : C.POSTER_SIZES[s];
  }

  // ---------- map + frame ----------
  const fromUrl = location.hash.length > 1;
  const initialFrame = applyState(fromUrl ? location.hash.slice(1) : localStorage.getItem(STORE_KEY) || '');
  const map = L.map('map', { zoomSnap: 0.1, zoomDelta: 0.25, wheelPxPerZoomLevel: 160, trackResize: false })
    .setView([DEFAULT_VIEW.lat, DEFAULT_VIEW.lon], DEFAULT_VIEW.zoom);
  const topo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
    maxZoom: 17,
    attribution: '© OpenStreetMap, SRTM | © OpenTopoMap (CC-BY-SA)',
  });
  const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap',
  }).addTo(map);
  L.control.layers({ OpenStreetMap: osm, OpenTopoMap: topo }).addTo(map);

  let frameRect = null;
  function layoutFrame() {
    const [W, H] = posterSize();
    const layout = C.posterLayout(W, H);
    const el = $('map');
    const cw = el.clientWidth;
    const ch = el.clientHeight;
    const a = layout.map.w / layout.map.h;
    const fw = Math.min(cw * 0.86, ch * 0.82 * a);
    const fh = fw / a;
    frameRect = { left: (cw - fw) / 2, top: (ch - fh) / 2, w: fw, h: fh };
    Object.assign($('frame').style, {
      left: frameRect.left + 'px',
      top: frameRect.top + 'px',
      width: fw + 'px',
      height: fh + 'px',
    });
    return layout;
  }

  // Exact frame of record: set when restored, re-read from the map only when the
  // user moves it (avoids drift from Leaflet's pixel rounding).
  let frameState = null;
  const getFrame = () => frameState || currentFrame();

  // Centres the map so the on-screen frame shows exactly `frame`.
  function showFrame(frame) {
    frameState = frame;
    layoutFrame();
    const snap = map.options.zoomSnap;
    map.options.zoomSnap = 0;
    map.setView([frame.lat, frame.lon], Math.log2(frameRect.w / frame.span), { animate: false });
    map.options.zoomSnap = snap;
  }

  function currentFrame() {
    const r = frameRect;
    const c = map.containerPointToLatLng([r.left + r.w / 2, r.top + r.h / 2]);
    const l = map.containerPointToLatLng([r.left, r.top + r.h / 2]);
    const rr = map.containerPointToLatLng([r.left + r.w, r.top + r.h / 2]);
    return { lat: c.lat, lon: c.lng, span: C.lonToX(rr.lng) - C.lonToX(l.lng) };
  }

  // ---------- panes (narrow screens show one at a time; see index.html) ----------
  const showView = (view) => (document.body.dataset.view = view);
  for (const b of document.querySelectorAll('#tabs button')) b.onclick = () => showView(b.dataset.view);

  // ---------- load progress ----------
  // Every data source has a state: off | loading | ok | error. While anything
  // is loading, its layers are locked and downloads are disabled; failures mark
  // the poster as incomplete (downloads then ask for confirmation).
  const SOURCES = { dem: 'Relieve', water: 'Agua', green: 'Vegetación', roads: 'Vías' };
  const OSM_PARTS = ['water', 'green', 'roads'];
  const progress = Object.fromEntries(Object.keys(SOURCES).map((k) => [k, { state: 'off', msg: '—' }]));

  function setProgress(key, state, msg) {
    progress[key] = { state, msg: msg ?? progress[key].msg };
    const li = $('pg_' + key);
    li.className = state;
    li.querySelector('span').textContent = progress[key].msg;
    li.querySelector('span').title = progress[key].msg;
    refreshUi();
  }

  const busy = () => Object.values(progress).some((p) => p.state === 'loading');
  const missing = () => Object.keys(SOURCES).filter((k) => progress[k].state === 'error').map((k) => SOURCES[k]);
  const pendingNames = () => Object.keys(SOURCES).filter((k) => progress[k].state === 'loading').map((k) => SOURCES[k].toLowerCase());

  // Each group has a switch for all its layers: on, off, or mixed.
  const groupInputs = (g) => [...g.querySelectorAll('.tgs input')];
  const groupSwitches = document.querySelectorAll('.tg.all input');
  for (const all of groupSwitches) {
    all.onchange = () => {
      for (const el of groupInputs(all.closest('.group'))) el.checked = all.checked;
      rerender();
    };
  }
  function syncGroupSwitches() {
    for (const all of groupSwitches) {
      const inputs = groupInputs(all.closest('.group'));
      const on = inputs.filter((el) => el.checked).length;
      all.checked = on === inputs.length;
      all.indeterminate = on > 0 && on < inputs.length;
    }
  }

  function refreshUi() {
    syncGroupSwitches();
    // Lock the layer switches whose data is still loading.
    for (const g of document.querySelectorAll('.group[data-src]')) {
      const st = progress[g.dataset.src].state;
      for (const tg of g.querySelectorAll('.tg')) {
        tg.classList.toggle('loading', st === 'loading');
        tg.classList.toggle('error', st === 'error');
        tg.querySelector('input').disabled = st === 'loading';
      }
    }
    // Preview badge.
    const badge = $('previewBadge');
    const stale = !$('stale').hidden;
    if (svgString && busy()) {
      badge.className = 'loading';
      badge.textContent = `Vista previa incompleta · cargando ${pendingNames().join(', ')}`;
    } else if (svgString && missing().length) {
      badge.className = 'error';
      badge.textContent = `Póster incompleto · falta: ${missing().join(', ').toLowerCase()}`;
    } else if (svgString && stale) {
      badge.className = 'stale';
      badge.textContent = 'La vista previa es del encuadre anterior';
    } else if (!svgString && busy()) {
      badge.className = 'loading';
      badge.textContent = `Cargando ${pendingNames().join(', ')}`;
    } else if (!svgString && missing().length) {
      badge.className = 'error';
      badge.textContent = `No se pudo cargar: ${missing().join(', ').toLowerCase()}`;
    } else {
      badge.className = '';
      badge.textContent = '';
    }
    badge.hidden = !badge.className;
    // Downloads.
    // Downloads stay enabled while loading: the note below tells what is missing.
    const canDl = !!svgString;
    for (const id of ['dlSvg', 'dlPdf']) {
      $(id).disabled = !canDl;
      $(id).classList.toggle('warn', canDl && (missing().length > 0 || stale));
    }
    const note = $('dlNote');
    if (!svgString) note.textContent = '';
    else if (busy()) note.textContent = `El póster puede estar incompleto: aún se carga ${pendingNames().join(', ')}.`;
    else if (missing().length) note.textContent = `Falta ${missing().join(', ').toLowerCase()}: el póster saldrá incompleto.`;
    else if (stale) note.textContent = 'Se descargará el encuadre generado, no el actual.';
    else note.textContent = '';
    note.className = '';
  }

  // ---------- pipeline ----------
  const cache = { frame: null, layoutKey: null, dem: null, raw: null, osm: null, contours: null, contourKey: null };
  let svgString = null;

  const status = (msg, cls = 'info', id = 'status') => {
    $(id).textContent = msg;
    $(id).className = msg ? 'banner ' + cls : 'banner';
  };
  const searchStatus = (msg, cls) => status(msg, cls, 'searchStatus');

  const emptyOsm = () => ({
    water: { areas: [], lines: [], coast: [] },
    green: Object.fromEntries(C.GREEN_KINDS.map((k) => [k, []])),
    roads: { lines: [], urban: [] },
    fillRule: 'evenodd',
  });

  let job = 0; // invalidates in-flight loads when generating again
  async function generate() {
    const myJob = ++job;
    const layout = layoutFrame();
    const frame = getFrame();
    const box = C.frameBox(frame, layout);
    const zSel = val('demZoom');
    const z = /^\d+$/.test(zSel) ? +zSel : C.chooseZoom(box);
    const mpp = C.metersPerPixel(frame.lat, z);
    const marginPx = Math.ceil((3 * val('smoothing')) / mpp) + 4;
    const plan = C.planDem(box, z, marginPx);
    status('');
    if (plan.tiles.length > 400) {
      status(`Área demasiado grande para la resolución ${z} (${plan.tiles.length} teselas): baja la resolución del relieve.`, 'err');
      showView('side'); // where the message is
      return;
    }
    showView('preview');
    $('retryOsm').hidden = true;
    svgString = null;
    $('preview').innerHTML = $('summary').textContent = '';
    cache.osm = null;
    const src = val('source');
    for (const k of OSM_PARTS) setProgress(k, src === 'none' ? 'off' : 'loading', src === 'none' ? 'desactivado' : 'en espera…');
    setProgress('dem', 'loading', `0/${plan.tiles.length} teselas`);
    try {
      const raw = await fetchDem(plan, (d, n) => myJob === job && setProgress('dem', 'loading', `${d}/${n} teselas`));
      if (myJob !== job) return;
      Object.assign(cache, {
        frame, dem: plan, raw, osm: src === 'none' ? null : emptyOsm(),
        seaFraction: raw.reduce((n, v) => n + (v <= 0), 0) / raw.length,
        contours: null, contourKey: null, layoutKey: layout.W + 'x' + layout.H,
      });
      $('stale').hidden = true;
      await rerender(); // contours appear now; OSM layers are added when they arrive
      const c = cache.contours;
      setProgress('dem', 'ok', `${c.min.toFixed(0)}–${c.max.toFixed(0)} m · ${c.levels.length} curvas`);
      if (src !== 'none') loadOsm(box.bounds, myJob);
    } catch (e) {
      if (myJob !== job) return;
      console.error(e);
      setProgress('dem', 'error', e.message);
      for (const k of OSM_PARTS) setProgress(k, 'off', '—');
    }
  }

  const summaries = {
    water: (o) => {
      const n = (k) => o.water.lines.filter((l) => l.kind === k).length;
      const sea = (o.water.sea && o.water.sea.length) || o.water.coast.length ? ' · mar' : '';
      return `${n('river') + n('canal') + n('stream') + n('ditch') + n('drain')} cauces · ${o.water.areas.length} láminas${sea}`;
    },
    green: (o) => `${Object.values(o.green).reduce((a, v) => a + v.length, 0)} zonas`,
    roads: (o) => `${o.roads.lines.length} tramos · ${o.roads.urban.length} cascos`,
  };

  async function loadOsm(bounds, myJob) {
    const cancelled = () => myJob !== job;
    $('retryOsm').hidden = true;
    const src = val('source');
    if (src === 'ofm') {
      try {
        const { model, z } = await fetchMvt(bounds, (d, n) => {
          if (cancelled()) return;
          for (const k of OSM_PARTS) setProgress(k, 'loading', `${d}/${n} teselas`);
        }, cancelled);
        if (cancelled()) return;
        cache.osm = model;
        await rerender();
        const detail = z < 14 ? ` · detalle reducido (z${z})` : '';
        for (const k of OSM_PARTS) setProgress(k, 'ok', summaries[k](model) + detail);
      } catch (e) {
        if (cancelled()) return;
        console.error(e);
        for (const k of OSM_PARTS) setProgress(k, 'error', e.message);
        $('retryOsm').hidden = false;
      }
      return;
    }
    // Overpass: one query per part, in order, each drawn as soon as it arrives.
    for (const part of OSM_PARTS) {
      if (progress[part].state === 'ok') continue; // retry only what failed
      setProgress(part, 'loading', 'en espera…');
    }
    for (const part of OSM_PARTS) {
      if (progress[part].state === 'ok') continue;
      let data = osmCacheGet(part, bounds);
      if (!data) {
        const big = expand(bounds, 0.15);
        try {
          data = await fetchOverpass(big, part, (m) => !cancelled() && setProgress(part, 'loading', m), cancelled);
          if (cancelled()) return;
          osmCachePut(part, big, data);
        } catch (e) {
          if (cancelled()) return;
          console.error(e);
          setProgress(part, 'error', e.message);
          continue;
        }
      }
      if (cancelled()) return;
      cache.osm[part] = data;
      cache.osm.fillRule = 'evenodd';
      await rerender();
      setProgress(part, 'ok', summaries[part](cache.osm));
    }
    $('retryOsm').hidden = !missing().length;
  }

  // Number of drawn pieces per layer, shown next to each switch.
  const pieces = (d) => (d ? (d.match(/M/g) || []).length : 0);
  function updateCounts(contourD, waterD, greenD, roadD) {
    const counts = { minor: pieces(contourD.minor), major: pieces(contourD.major) };
    if (waterD) {
      counts.sea = pieces(waterD.sea);
      counts.waterAreas = pieces(waterD.areas);
      for (const k of C.LINE_KINDS) counts['w_' + k] = (waterD.lines[k] || []).length;
    }
    if (greenD) for (const k of C.GREEN_KINDS) counts['g_' + k] = pieces(greenD[k]);
    if (roadD) {
      for (const g of Object.keys(C.ROAD_GROUPS))
        counts[g] = (roadD.groups[g] || []).reduce((a, p) => a + pieces(p.d), 0);
      counts.urban = pieces(roadD.urban);
    }
    for (const tg of document.querySelectorAll('.tg[data-layer]')) {
      const n = counts[tg.dataset.layer];
      const em = tg.querySelector('em');
      em.textContent = n === undefined ? '' : n;
      em.classList.toggle('zero', n === 0);
      em.title = n === undefined ? '' : `${n} elementos en el encuadre`;
    }
  }

  async function rerender() {
    saveState();
    if (!cache.raw) return refreshUi();
    const [W, H] = posterSize();
    if (W + 'x' + H !== cache.layoutKey) {
      $('stale').hidden = false; // aspect changed: needs a new frame
      layoutFrame();
      return refreshUi();
    }
    const layout = C.posterLayout(W, H);
    const box = C.frameBox(cache.frame, layout);
    const plan = cache.dem;
    const key = [val('interval'), val('smoothing')].join('|');
    if (cache.contourKey !== key) {
      const sigma = val('smoothing') / C.metersPerPixel(cache.frame.lat, plan.z);
      const values = C.gaussianBlur(cache.raw, plan.w, plan.h, sigma);
      cache.contours = C.extractContours(values, plan.w, plan.h, Math.max(0.5, val('interval')), contours);
      cache.contourKey = key;
    }
    // Counts are computed with every layer on, so switched-off layers still
    // show how much they would add.
    const all = Object.fromEntries(LAYERS.map((l) => [l, true]));
    const opts = {
      interval: Math.max(0.5, val('interval')),
      majorEvery: val('majorEvery'),
      minLength: val('minLength'),
      layers: all,
      allSea: cache.seaFraction > 0.5, // only used when no coastline crosses the frame
    };
    const contourD = C.contourPaths(cache.contours, plan, box, layout, opts);
    const osmD = cache.osm;
    const waterD = osmD ? C.waterPaths(osmD.water, box, layout, opts) : null;
    const greenD = osmD ? C.greenPaths(osmD.green, box, layout, opts) : null;
    const roadD = osmD ? C.roadPaths(osmD.roads, box, layout, opts) : null;
    updateCounts(contourD, waterD, greenD, roadD);
    const style = {
      paper: val('paper'), mapBg: val('mapBg'), contour: val('contour'),
      water: val('water'), green: val('green'), greenOpacity: val('greenOpacity'), road: val('road'),
      roadWidth: val('roadWidth'), urban: val('urban'), text: val('text'),
      minorWidth: val('minorWidth'), majorWidth: val('majorWidth'), waterWidth: val('waterWidth'),
    };
    svgString = C.buildSvg({
      layout, contourD, waterD, greenD, roadD, style,
      layers: Object.fromEntries(LAYERS.map((l) => [l, val('ly_' + l)])),
      title: val('title'), subtitle: val('subtitle'), fonts: await fontsPromise,
      fillRule: (osmD && osmD.fillRule) || 'evenodd',
    });
    $('preview').innerHTML = svgString;
    $('summary').textContent = `${W}×${H} mm · SVG ${(svgString.length / 1048576).toFixed(1)} MB`;
    refreshUi();
  }

  // ---------- export ----------
  const fileBase = () =>
    (val('title') || 'poster').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + posterSize().join('x');

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  // Never download an incomplete or outdated poster without saying so.
  // The note under the buttons already says what is missing; no dialogs.
  const confirmDownload = () => true;

  $('dlSvg').onclick = () => {
    if (!confirmDownload()) return;
    download(new Blob([svgString], { type: 'image/svg+xml' }), fileBase() + '.svg');
  };

  $('dlPdf').onclick = async () => {
    if (!confirmDownload()) return;
    const [W, H] = posterSize();
    $('dlPdf').disabled = true;
    status('Generando PDF…');
    try {
      const [{ jsPDF }] = await Promise.all([import('jspdf'), import('svg2pdf.js')]);
      const doc = new jsPDF({ unit: 'mm', format: [W, H], orientation: W > H ? 'l' : 'p', compress: true });
      await doc.svg($('preview').querySelector('svg'), { x: 0, y: 0, width: W, height: H });
      doc.save(fileBase() + '.pdf');
      status('');
    } catch (e) {
      console.error(e);
      status('Error al generar el PDF: ' + e.message, 'err');
    } finally {
      refreshUi();
    }
  };

  // ---------- events ----------
  $('generate').onclick = $('mapGenerate').onclick = generate;
  $('retryOsm').onclick = () => {
    if (!cache.frame) return;
    const box = C.frameBox(cache.frame, C.posterLayout(...posterSize()));
    if (val('source') === 'ofm') for (const k of OSM_PARTS) setProgress(k, 'loading', 'reintentando…');
    loadOsm(box.bounds, job);
  };
  // Only this button moves the map from the coordinates field; typing in it
  // just changes the poster text.
  $('goto').onclick = () => {
    const ll = C.parseCoords($('subtitle').value);
    if (!ll) {
      status('«Ir» necesita coordenadas en el campo (p. ej. 41.58,-5.66 o 41.58°N / 5.66°W).', 'err');
      return;
    }
    if ($('status').textContent.startsWith('«Ir»')) status('');
    map.setView(ll, map.getZoom()); // the frame is centred on the map
    showView('map');
    nameTitle(ll);
  };
  // Same rule for the title: typing only changes the text; searching moves the map.
  function goToPlace(p) {
    $('places').hidden = true;
    const b = p.bounds;
    const fit = map.getBoundsZoom([[b.south, b.west], [b.north, b.east]]);
    map.setView([p.lat, p.lon], Math.min(14, Math.max(11, fit)));
    showView('map');
  }
  function listPlaces(places) {
    $('places').replaceChildren(
      ...places.map((p) => {
        const li = document.createElement('li');
        const button = li.appendChild(document.createElement('button'));
        button.type = 'button';
        button.textContent = p.name;
        button.onclick = () => goToPlace(p);
        return li;
      })
    );
    $('places').hidden = !places.length;
  }
  let searchJob = 0; // drops the answer if the title changed meanwhile
  async function search() {
    const query = $('title').value.trim();
    if (!query || $('search').disabled) return;
    const mine = ++searchJob;
    $('search').disabled = true;
    listPlaces([]);
    searchStatus('Buscando…');
    try {
      const places = await searchPlaces(query);
      if (mine !== searchJob) return;
      searchStatus(places.length ? '' : `No se encontró «${query}».`, 'err');
      if (places.length === 1) goToPlace(places[0]);
      else listPlaces(places);
    } catch (e) {
      if (mine !== searchJob) return;
      console.error(e);
      searchStatus('Error al buscar: ' + e.message, 'err');
    } finally {
      $('search').disabled = false;
    }
  }
  // «Ir» also names the poster after the town at those coordinates.
  async function nameTitle(ll) {
    const mine = ++searchJob;
    listPlaces([]);
    searchStatus('');
    try {
      const title = await placeTitle(ll);
      if (mine !== searchJob) return;
      if (!title) return searchStatus('No hay ninguna población ahí: el título no cambia.');
      $('title').value = title;
      rerender(); // also saves state
    } catch (e) {
      if (mine !== searchJob) return;
      console.error(e);
      searchStatus('No se pudo obtener el nombre: ' + e.message, 'err');
    }
  }
  $('search').onclick = search;
  $('title').addEventListener('keydown', (e) => e.key === 'Enter' && search());
  $('title').addEventListener('input', () => {
    searchJob++;
    listPlaces([]);
    searchStatus('');
  });
  for (const f of FIELDS) $(f).addEventListener('change', rerender);
  // Changing the data source invalidates the downloaded data.
  $('source').addEventListener('change', () => {
    if (cache.raw) $('stale').hidden = false;
    refreshUi();
  });
  // Poster size changes the frame's aspect; keep its centre and width.
  for (const id of ['size', 'customW', 'customH'])
    $(id).addEventListener('change', () => quietShowFrame(getFrame()));
  // Moving the map updates the coordinates text; editing the text never moves
  // the map (it only changes what the poster says).
  map.on('moveend', () => {
    if (restoring) return; // keep the coordinates text from the restored state
    const f = (frameState = currentFrame());
    $('subtitle').value = C.formatCoords(f.lat, f.lon);
    if (cache.raw) {
      $('stale').hidden = false;
      rerender(); // also saves state
    } else saveState();
  });
  // Applies a frame without touching the coordinates text or saving midway.
  function quietShowFrame(frame) {
    const was = restoring;
    restoring = true;
    showFrame(frame);
    restoring = was;
  }

  // Window resize keeps the same piece of terrain inside the frame.
  let resizeTimer;
  window.addEventListener('resize', () => {
    const keep = getFrame();
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      restoring = true; // invalidateSize fires moveend
      map.invalidateSize({ pan: false });
      restoring = false;
      quietShowFrame(keep);
      saveState();
    }, 150);
  });

  // Pasting another permalink into the same tab only changes the hash.
  window.addEventListener('hashchange', () => {
    if (location.hash === lastHash) return;
    restoring = true;
    for (const f of FIELDS) dec($(f), enc(DEFAULTS[f]));
    const frame = applyState(location.hash.slice(1));
    restoring = false;
    if (frame) quietShowFrame(frame);
    saveState();
    if (frame) generate();
    else rerender();
  });

  layoutFrame();
  if (initialFrame) showFrame(initialFrame);
  refreshUi();
  setTimeout(() => {
    restoring = false; // after the moveend fired by the initial view
    saveState();
    if (fromUrl && initialFrame) generate();
  }, 0);
