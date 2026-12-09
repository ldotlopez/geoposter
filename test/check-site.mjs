// Checks that every local file index.html loads exists. No network, no
// dependencies. (The Pages build job covers the files scripts/build.mjs reads.)
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');

const refs = [...html.matchAll(/\s(?:src|href)="([^"#?]+)/g)]
  .map((m) => m[1])
  .filter((u) => !/^(?:[a-z]+:|\/\/|data:)/i.test(u));
const missing = [...new Set(refs)].filter((p) => !existsSync(join(root, p)));
if (missing.length) {
  console.error('Missing files referenced by index.html:', missing.join(', '));
  process.exit(1);
}
console.log(`OK: ${refs.length} local references in index.html`);
