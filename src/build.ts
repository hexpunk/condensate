import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';
import { build } from 'esbuild';
import { MANIFEST_PATH } from '../web/gold.ts';
import { DIST_DIR, GOLD_DIR, IMMUTABLE_CACHE, IMMUTABLE_FOLDERS, WEB_DIR } from './paths.ts';

const compress = promisify(brotliCompress);

function filesIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((item) => item.isFile())
    .map((item) => join(item.parentPath, item.name))
    .sort();
}

/** Identifies a folder's contents, so its address changes whenever they do. */
function hashFolder(folder: string): string {
  const hash = createHash('sha256');
  for (const path of filesIn(folder)) {
    hash.update(path.slice(folder.length)).update('\0').update(readFileSync(path)).update('\0');
  }
  return hash.digest('hex').slice(0, 10);
}

if (!existsSync(join(GOLD_DIR, MANIFEST_PATH))) {
  throw new Error('There is no gold data yet. Run `npm run data` first.');
}
rmSync(DIST_DIR, { recursive: true, force: true });
const compiled = join(DIST_DIR, 'compiled');
await build({
  entryPoints: [join(WEB_DIR, 'app.ts'), join(WEB_DIR, 'style.css')],
  outdir: compiled,
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2024',
  logLevel: 'warning',
});

const assets = `assets/${hashFolder(compiled)}`;
const data = `data/${hashFolder(GOLD_DIR)}`;
mkdirSync(join(DIST_DIR, 'assets'));
renameSync(compiled, join(DIST_DIR, assets));
cpSync(GOLD_DIR, join(DIST_DIR, data), { recursive: true });
const html = readFileSync(join(WEB_DIR, 'index.html'), 'utf8');
writeFileSync(
  join(DIST_DIR, 'index.html'),
  html
    .replaceAll('%ASSETS%', assets)
    .replaceAll('%DATA%', data)
    .replaceAll('%MANIFEST%', MANIFEST_PATH),
);

// Compressing once, at the slowest setting, beats what a server does for each request.
await Promise.all(
  filesIn(DIST_DIR).map(async (path) => {
    const content = readFileSync(path);
    const compressed = await compress(content, {
      params: { [constants.BROTLI_PARAM_SIZE_HINT]: content.length },
    });
    if (compressed.length < content.length) {
      await writeFile(`${path}.br`, compressed);
    }
  }),
);
cpSync(join(WEB_DIR, '.htaccess'), join(DIST_DIR, '.htaccess'));

// Read by Cloudflare Pages and Netlify. Other hosts need the same rule set up their own way.
const rules = IMMUTABLE_FOLDERS.map(
  (folder) => `/${folder}/*\n  Cache-Control: ${IMMUTABLE_CACHE}\n`,
);
writeFileSync(join(DIST_DIR, '_headers'), rules.join('\n'));
console.log(`Built ${DIST_DIR}`);
