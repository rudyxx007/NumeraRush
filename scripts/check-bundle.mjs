#!/usr/bin/env node
/**
 * Bundle budget. Fails when a chunk grows past its gzip limit, so a heavy
 * import cannot quietly undo the first-paint work.
 *
 * Run after `pnpm build`: node scripts/check-bundle.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const assetsDir = 'apps/web/dist/assets';

// Bytes of gzip. The entry chunk is what a new player must download first.
const LIMITS = {
  entry: 260 * 1024,
  chunk: 3.2 * 1024 * 1024,
};

let files;
try {
  files = readdirSync(assetsDir).filter((file) => file.endsWith('.js'));
} catch {
  console.error(`[bundle] ${assetsDir} is missing. Run pnpm build first.`);
  process.exit(1);
}

if (files.length === 0) {
  console.error('[bundle] no JavaScript chunks found');
  process.exit(1);
}

// Vite names the entry after index; any other chunk starts with a name hash.
const rows = files.map((file) => {
  const path = join(assetsDir, file);
  const raw = statSync(path).size;
  const gzip = gzipSync(readFileSync(path)).length;
  return { file, raw, gzip, entry: /^index-.*\.js$/.test(file) };
});

rows.sort((a, b) => b.gzip - a.gzip);

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} kB`;
let failed = false;

for (const row of rows.slice(0, 12)) {
  const limit = row.entry ? LIMITS.entry : LIMITS.chunk;
  const over = row.gzip > limit;
  if (over) failed = true;
  console.log(
    `[bundle] ${over ? 'OVER ' : 'ok   '} ${row.file.padEnd(34)} ${kb(row.gzip).padStart(9)} gzip (limit ${kb(limit)}${row.entry ? ', entry' : ''})`,
  );
}

if (failed) {
  console.error('[bundle] a chunk is over budget. Split the import or raise the limit.');
  process.exit(1);
}
console.log('[bundle] all chunks fit their budget');
