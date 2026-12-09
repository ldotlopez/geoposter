// Builds the static site into dist/: the app bundle (esbuild: ES modules, code
// splitting, CSS and font assets, source maps), minified index.html and the docs
// folder copied as is.
//
//   node scripts/build.mjs                  build once
//   node scripts/build.mjs --preview        build once and serve dist/
//   node scripts/build.mjs --dev            build, watch (also index.html) and serve dist/
//   --port=N                                port for --preview/--dev (default 8000)
import { watch } from 'node:fs';
import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { context } from 'esbuild';
import { minify } from 'html-minifier-terser';

const OUT = 'dist';
const args = process.argv.slice(2);
const DEV = args.includes('--dev');
const PREVIEW = args.includes('--preview');
const PORT = Number(args.find((a) => a.startsWith('--port='))?.slice(7) ?? 8000);

async function buildHtml() {
  const html = await readFile('index.html', 'utf8');
  const minHtml = await minify(html, {
    collapseWhitespace: true,
    conservativeCollapse: true,
    removeComments: true,
    minifyCSS: true,
    minifyJS: true,
  });
  await writeFile(`${OUT}/index.html`, minHtml);
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

const ctx = await context({
  entryPoints: ['app.js'],
  outdir: OUT,
  bundle: true,
  format: 'esm',
  splitting: true,
  minify: true,
  sourcemap: true,
  target: 'es2020',
  entryNames: '[name]',
  chunkNames: 'chunks/[name]-[hash]',
  assetNames: 'assets/[name]-[hash]',
  loader: { '.woff': 'file', '.woff2': 'file', '.png': 'file', '.svg': 'file' },
  logLevel: 'warning',
});

await ctx.rebuild();
await buildHtml();
await cp('docs', `${OUT}/docs`, { recursive: true });

if (DEV || PREVIEW) {
  if (DEV) {
    await ctx.watch();
    watch('index.html', () => buildHtml().catch((e) => console.error(e)));
  }
  const { port } = await ctx.serve({ servedir: OUT, host: '127.0.0.1', port: PORT });
  console.log(`Serving ${OUT}/ at http://localhost:${port}/`);
} else {
  await ctx.dispose();
  for (const file of ['index.html', 'app.js', 'app.css']) {
    const after = (await stat(`${OUT}/${file}`)).size;
    console.log(`${file.padEnd(11)} ${after} bytes`);
  }
}
