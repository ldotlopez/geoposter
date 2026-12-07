// UI wiring + network adapters (DEM tiles, Overpass, fonts). Logic lives in core.js.
(function () {
  'use strict';
  const C = window.PosterCore;
  const $ = (id) => document.getElementById(id);

  const DEM_URL = (t) =>
    `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${t.z}/${t.x}/${t.y}.png`;
  const OVERPASS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];
  const FONT_URLS = {
    title: 'https://cdn.jsdelivr.net/npm/@fontsource/jost@5/files/jost-latin-500-normal.woff',
    subtitle: 'https://cdn.jsdelivr.net/npm/@fontsource/jost@5/files/jost-latin-400-normal.woff',
  };
  const DEFAULT_VIEW = { lat: 41.5823406, lon: -5.6641425, zoom: 13.5 };
  const STORE_KEY = 'contour-poster-v2'; // serialized like the URL hash
  localStorage.removeItem('contour-poster-v1');

  // ---------- adapters ----------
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
          if (!r.ok) throw new Error(`Tesela DEM ${key}: HTTP ${r.status}`);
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
    let patched = 0;
    await Promise.all(
      plan.tiles.map(async (t) => {
        const v = Float32Array.from(await tileValues(t));
        for (let dz = 1; dz <= 4 && C.countNoData(v) > 0; dz++) {
          const p = { z: t.z - dz, x: t.x >> dz, y: t.y >> dz };
          C.fillFromAncestor(v, await tileValues(p), dz, t.x - (p.x << dz), t.y - (p.y << dz));
          if (dz === 1) patched++;
        }
        const ox = (t.x - plan.tx0) * 256;
        const oy = (t.y - plan.ty0) * 256;
        for (let j = 0; j < 256; j++) mosaic.set(v.subarray(j * 256, j * 256 + 256), (oy + j) * cw + ox);
        onProgress(++done, plan.tiles.length);
      })
    );
    if (patched) console.warn(`DEM: ${patched} teselas con huecos rellenadas desde zoom menor`);
    const out = new Float32Array(plan.w * plan.h);
    const dx = plan.gx0 - plan.tx0 * 256;
    const dy = plan.gy0 - plan.ty0 * 256;
    for (let j = 0; j < plan.h; j++)
      out.set(mosaic.subarray((dy + j) * cw + dx, (dy + j) * cw + dx + plan.w), j * plan.w);
    return C.cleanDem(out);
  }

  // Overpass is often saturated: every request has a timeout, and when all
  // endpoints fail we retry with growing waits. `cancelled()` stops old jobs.
  const OSM_TIMEOUT_MS = 100000;
  const OSM_BACKOFF_S = [0, 10, 20, 40, 60];

  // part: 'water' | 'green' (separate queries: the green one is heavy and may
  // time out without costing us the water).
  async function fetchOsm(bounds, part, onProgress, cancelled) {
    const q = C.overpassQuery(bounds, { water: part === 'water', green: part === 'green', roads: part === 'roads' });
    const body = 'data=' + encodeURIComponent(q);
    let lastErr;
    for (let round = 0; round < OSM_BACKOFF_S.length; round++) {
      for (let s = OSM_BACKOFF_S[round]; s > 0; s--) {
        if (cancelled()) throw new Error('cancelado');
        onProgress(`Overpass saturado (${lastErr && lastErr.message}). Reintento ${round}/${OSM_BACKOFF_S.length - 1} en ${s} s…`);
        await new Promise((r) => setTimeout(r, 1000));
      }
      for (const url of OVERPASS) {
        if (cancelled()) throw new Error('cancelado');
        const host = new URL(url).host;
        onProgress(`Pidiendo ${PART_LABEL[part]} a ${host}…`);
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

  // Local cache of OSM results; data is fetched for an enlarged box so small
  // reframes reuse it.
  const PART_LABEL = { water: 'agua', green: 'zonas verdes', roads: 'calles y caminos' };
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
    'paper', 'mapBg', 'contour', 'water', 'green', 'greenOpacity', 'road', 'roadWidth', 'urban', 'text', 'useOsm',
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
    const fw = Math.min(cw * 0.88, ch * 0.88 * a);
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

  // ---------- pipeline ----------
  const cache = { frame: null, layoutKey: null, dem: null, raw: null, osm: null, contours: null, contourKey: null };
  let svgString = null;

  const status = (msg, cls = '') => {
    $('status').textContent = msg;
    $('status').className = cls;
  };

  async function generate() {
    const layout = layoutFrame();
    const frame = getFrame();
    const box = C.frameBox(frame, layout);
    const zSel = val('demZoom');
    const z = /^\d+$/.test(zSel) ? +zSel : C.chooseZoom(box);
    const mpp = C.metersPerPixel(frame.lat, z);
    const marginPx = Math.ceil((3 * val('smoothing')) / mpp) + 4;
    const plan = C.planDem(box, z, marginPx);
    if (plan.tiles.length > 400) {
      status(`Área demasiado grande para zoom DEM ${z} (${plan.tiles.length} teselas). Baja el zoom DEM.`, 'err');
      return;
    }
    $('generate').disabled = true;
    try {
      status(`Descargando elevación (zoom ${z}, ${plan.tiles.length} teselas, ~${mpp.toFixed(0)} m/px)…`);
      const raw = await fetchDem(plan, (d, n) => status(`Elevación ${d}/${n} teselas…`));
      Object.assign(cache, {
        frame, dem: plan, raw, osm: null, seaFraction: raw.reduce((n, v) => n + (v <= 0), 0) / raw.length,
        contours: null, contourKey: null, layoutKey: layout.W + 'x' + layout.H,
      });
      $('stale').hidden = true;
      await rerender(); // contours appear now; OSM layers are added when they arrive
      if (val('useOsm')) loadOsm(box.bounds);
      else {
        osmJob++; // cancel any pending OSM load
        osmStatus('');
      }
    } catch (e) {
      console.error(e);
      status('Error: ' + e.message, 'err');
    } finally {
      $('generate').disabled = false;
    }
  }

  const osmStatus = (msg, cls = '') => {
    $('osmStatus').textContent = msg;
    $('osmStatus').className = cls;
  };

  let osmJob = 0;
  const osmSummary = (o) => {
    const n = (k) => o.water.lines.filter((l) => l.kind === k).length;
    const g = Object.values(o.green).reduce((a, v) => a + v.length, 0);
    return `ríos ${n('river')}, arroyos ${n('stream')}, canales ${n('canal')}, ` +
      `acequias/desagües ${n('ditch') + n('drain')}, láminas ${o.water.areas.length}, costa ${o.water.coast.length}, zonas verdes ${g}, ` +
      `vías ${o.roads.lines.length}, casco urbano ${o.roads.urban.length}`;
  };

  async function loadOsm(bounds) {
    const job = ++osmJob;
    const cancelled = () => job !== osmJob;
    $('retryOsm').hidden = true;
    cache.osm = {
      water: { areas: [], lines: [], coast: [] },
      green: Object.fromEntries(C.GREEN_KINDS.map((k) => [k, []])),
      roads: { lines: [], urban: [] },
    };
    const failed = [];
    for (const part of ['water', 'green', 'roads']) {
      let data = osmCacheGet(part, bounds);
      if (!data) {
        const big = expand(bounds, 0.15);
        try {
          data = await fetchOsm(big, part, (m) => !cancelled() && osmStatus(m), cancelled);
          if (cancelled()) return;
          osmCachePut(part, big, data);
        } catch (e) {
          if (cancelled()) return;
          console.error(e);
          failed.push(`${PART_LABEL[part]}: ${e.message}`);
          continue;
        }
      }
      if (cancelled()) return;
      cache.osm[part] = data;
      await rerender();
    }
    if (failed.length) {
      osmStatus(`Falló Overpass (${failed.join('; ')}). Prueba «Reintentar OSM» más tarde. ` +
        `Cargado: ${osmSummary(cache.osm)}.`, 'err');
      $('retryOsm').hidden = false;
    } else osmStatus(`OSM: ${osmSummary(cache.osm)}.`, 'ok');
  }

  async function rerender() {
    saveState();
    if (!cache.raw) return;
    const [W, H] = posterSize();
    if (W + 'x' + H !== cache.layoutKey) {
      $('stale').hidden = false; // aspect changed: needs a new frame
      layoutFrame();
      return;
    }
    const layout = C.posterLayout(W, H);
    const box = C.frameBox(cache.frame, layout);
    const plan = cache.dem;
    const key = [val('interval'), val('smoothing')].join('|');
    if (cache.contourKey !== key) {
      const t0 = performance.now();
      const sigma = val('smoothing') / C.metersPerPixel(cache.frame.lat, plan.z);
      const values = C.gaussianBlur(cache.raw, plan.w, plan.h, sigma);
      cache.contours = C.extractContours(values, plan.w, plan.h, Math.max(0.5, val('interval')), d3.contours);
      cache.contourKey = key;
      console.log(`contours in ${(performance.now() - t0).toFixed(0)} ms`);
    }
    const opts = {
      interval: Math.max(0.5, val('interval')),
      majorEvery: val('majorEvery'),
      minLength: val('minLength'),
      layers: Object.fromEntries(LAYERS.map((l) => [l, val('ly_' + l)])),
      allSea: cache.seaFraction > 0.5, // only used when no coastline crosses the frame
    };
    const contourD = C.contourPaths(cache.contours, plan, box, layout, opts);
    const waterD = cache.osm ? C.waterPaths(cache.osm.water, box, layout, opts) : null;
    const greenD = cache.osm ? C.greenPaths(cache.osm.green, box, layout, opts) : null;
    const roadD = cache.osm ? C.roadPaths(cache.osm.roads, box, layout, opts) : null;
    const style = {
      paper: val('paper'), mapBg: val('mapBg'), contour: val('contour'),
      water: val('water'), green: val('green'), greenOpacity: val('greenOpacity'), road: val('road'), roadWidth: val('roadWidth'), urban: val('urban'), text: val('text'),
      minorWidth: val('minorWidth'), majorWidth: val('majorWidth'), waterWidth: val('waterWidth'),
    };
    svgString = C.buildSvg({
      layout, contourD, waterD, greenD, roadD, style, layers: opts.layers,
      title: val('title'), subtitle: val('subtitle'), fonts: await fontsPromise,
    });
    $('preview').innerHTML = svgString;
    const c = cache.contours;
    status(
      `Listo. Altitud ${c.min.toFixed(0)}–${c.max.toFixed(0)} m, ${c.levels.length} curvas · ` +
        `SVG ${(svgString.length / 1048576).toFixed(1)} MB`,
      'ok'
    );
    $('dlSvg').disabled = $('dlPdf').disabled = false;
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

  $('dlSvg').onclick = () =>
    download(new Blob([svgString], { type: 'image/svg+xml' }), fileBase() + '.svg');

  $('dlPdf').onclick = async () => {
    const [W, H] = posterSize();
    status('Generando PDF…');
    try {
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ unit: 'mm', format: [W, H], orientation: W > H ? 'l' : 'p', compress: true });
      const el = $('preview').querySelector('svg');
      await doc.svg(el, { x: 0, y: 0, width: W, height: H });
      doc.save(fileBase() + '.pdf');
      status('PDF generado.', 'ok');
    } catch (e) {
      console.error(e);
      status('Error PDF: ' + e.message, 'err');
    }
  };

  // ---------- events ----------
  $('generate').onclick = generate;
  $('retryOsm').onclick = () => {
    if (cache.frame) loadOsm(C.frameBox(cache.frame, C.posterLayout(...posterSize())).bounds);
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
  };
  for (const f of FIELDS) $(f).addEventListener('change', rerender);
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
  setTimeout(() => {
    restoring = false; // after the moveend fired by the initial view
    saveState();
    if (fromUrl && initialFrame) generate();
  }, 0);
})();
