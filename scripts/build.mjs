// Builds the static site into dist/: minified HTML (with its inline CSS/JS),
// minified scripts with source maps, and the docs folder copied as is.
// The source files stay runnable without this step (open index.html directly).
import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { minify } from 'html-minifier-terser';

const OUT = 'dist';
const SCRIPTS = ['core.js', 'app.js'];

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

// Classic scripts, no bundling and no module format, so top-level names are kept.
await build({
  entryPoints: SCRIPTS,
  outdir: OUT,
  minify: true,
  sourcemap: true,
  target: 'es2020',
  logLevel: 'warning',
});

const html = await readFile('index.html', 'utf8');
const minHtml = await minify(html, {
  collapseWhitespace: true,
  conservativeCollapse: true,
  removeComments: true,
  minifyCSS: true,
  minifyJS: true,
});
await writeFile(`${OUT}/index.html`, minHtml);

await cp('docs', `${OUT}/docs`, { recursive: true });

for (const file of ['index.html', ...SCRIPTS]) {
  const before = (await stat(file)).size;
  const after = (await stat(`${OUT}/${file}`)).size;
  console.log(`${file.padEnd(11)} ${before} → ${after} bytes`);
}
