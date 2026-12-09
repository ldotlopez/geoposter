// Browser smoke test: serves the built dist/, blocks every external request,
// stubs the data services and exercises the whole pipeline (bundle, libraries,
// generation, SVG and PDF export).
import { test, expect } from '@playwright/test';
import { PNG } from 'pngjs';

// A smooth hill (0..600 m) in Terrarium encoding, identical for every tile and
// low at the edges so neighbouring tiles join without steps.
function terrariumHill() {
  const png = new PNG({ width: 256, height: 256 });
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < 256; x++) {
      const h = 600 * Math.exp(-((x - 128) ** 2 + (y - 128) ** 2) / (2 * 60 ** 2));
      const v = h + 32768;
      const i = (y * 256 + x) * 4;
      png.data[i] = Math.floor(v / 256);
      png.data[i + 1] = Math.floor(v) % 256;
      png.data[i + 2] = Math.floor((v - Math.floor(v)) * 256);
      png.data[i + 3] = 255;
    }
  return PNG.sync.write(png);
}

const blank = new PNG({ width: 1, height: 1 });
const BLANK_PNG = PNG.sync.write(blank);
const HILL_PNG = terrariumHill();
const json = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

test('generates a poster and exports SVG and PDF', async ({ page }) => {
  const errors = [];
  const unexpected = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    // Warnings count too: a font that fails to load only logs a warning and
    // the poster silently falls back to <text>.
    if (m.type() === 'error' || m.type() === 'warning') errors.push(`console ${m.type()}: ${m.text()}`);
  });

  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const { hostname: host, pathname } = url;
    if (host === '127.0.0.1' || host === 'localhost') return route.continue();
    if (host === 's3.amazonaws.com' && pathname.startsWith('/elevation-tiles-prod/'))
      return route.fulfill({ status: 200, contentType: 'image/png', body: HILL_PNG });
    if (host === 'tiles.openfreemap.org' && pathname === '/planet')
      return route.fulfill(json({ tiles: ['https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf'] }));
    if (host === 'tiles.openfreemap.org')
      // An empty body is a valid, empty vector tile.
      return route.fulfill({ status: 200, contentType: 'application/x-protobuf', body: '' });
    if (host.includes('overpass')) return route.fulfill(json({ elements: [] }));
    if (host === 'nominatim.openstreetmap.org')
      return route.fulfill(json(pathname === '/search' ? [] : { address: { town: 'Testville', country: 'Spain' } }));
    if (host === 'tile.openstreetmap.org' || host.endsWith('.tile.opentopomap.org'))
      return route.fulfill({ status: 200, contentType: 'image/png', body: BLANK_PNG });
    unexpected.push(route.request().url());
    return route.abort();
  });

  await page.goto('/');
  await page.locator('#generate').click();

  const svg = page.locator('#preview svg');
  await expect(svg).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#dlSvg')).toBeEnabled({ timeout: 30_000 });
  await expect(page.locator('#dlPdf')).toBeEnabled();

  // OSM data loads in the background after the poster is shown: wait until
  // every source ended OK (this also loads the vector-tile and pbf chunks).
  for (const id of ['dem', 'water', 'green', 'roads'])
    await expect(page.locator(`#pg_${id}`)).toHaveClass('ok', { timeout: 30_000 });
  await expect(page.locator('#previewBadge')).toBeHidden();

  const markup = await svg.evaluate((el) => el.outerHTML);
  expect(markup).toContain('<g id="curvas"');
  // Title and subtitle must be outlines; <text> means the Jost fonts failed.
  expect(markup).not.toContain('<text');
  const d = await page.locator('#preview svg g#curvas path').first().getAttribute('d');
  expect(d && d.length).toBeGreaterThan(50);

  const [svgDl] = await Promise.all([page.waitForEvent('download'), page.locator('#dlSvg').click()]);
  const svgText = await (await import('node:fs/promises')).readFile(await svgDl.path(), 'utf8');
  expect(svgText).toMatch(/^(<\?xml|<svg)/);
  expect(svgText).not.toContain('<text');

  const [pdfDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 30_000 }),
    page.locator('#dlPdf').click(),
  ]);
  const pdf = await (await import('node:fs/promises')).readFile(await pdfDl.path());
  expect(pdf.subarray(0, 4).toString()).toBe('%PDF');

  expect(unexpected, 'requests to unstubbed external hosts').toEqual([]);
  expect(errors).toEqual([]);
});
