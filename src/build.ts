import { execFileSync } from 'node:child_process';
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
import { join } from 'node:path';
import { MANIFEST_PATH } from '../web/gold.ts';
import { DIST_DIR, GOLD_DIR, IMMUTABLE_CACHE, IMMUTABLE_FOLDERS, WEB_DIR } from './paths.ts';

/** Identifies a folder's contents, so its address changes whenever they do. */
function hashFolder(folder: string): string {
  const hash = createHash('sha256');
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((item) => item.isFile())
    .map((item) => join(item.parentPath, item.name))
    .sort()) {
    hash.update(entry.slice(folder.length)).update('\0').update(readFileSync(entry)).update('\0');
  }
  return hash.digest('hex').slice(0, 10);
}

if (!existsSync(join(GOLD_DIR, MANIFEST_PATH))) {
  throw new Error('There is no gold data yet. Run `npm run data` first.');
}
rmSync(DIST_DIR, { recursive: true, force: true });
const compiled = join(DIST_DIR, 'compiled');
mkdirSync(compiled, { recursive: true });
execFileSync('npx', ['tsc', '--project', join(WEB_DIR, 'tsconfig.json'), '--outDir', compiled], {
  stdio: 'inherit',
});
cpSync(join(WEB_DIR, 'style.css'), join(compiled, 'style.css'));

const assets = `assets/${hashFolder(compiled)}`;
const data = `data/${hashFolder(GOLD_DIR)}`;
mkdirSync(join(DIST_DIR, 'assets'));
renameSync(compiled, join(DIST_DIR, assets));
cpSync(GOLD_DIR, join(DIST_DIR, data), { recursive: true });
// Without these, the browser finds each file only after reading the one that needs it.
const preloads = [
  ...readdirSync(join(DIST_DIR, assets))
    .filter((name) => name.endsWith('.js'))
    .map((name) => `<link rel="modulepreload" href="${assets}/${name}">`),
  `<link rel="preload" as="fetch" crossorigin href="${data}/${MANIFEST_PATH}">`,
];
const html = readFileSync(join(WEB_DIR, 'index.html'), 'utf8');
writeFileSync(
  join(DIST_DIR, 'index.html'),
  html
    .replace('<!-- PRELOADS -->', preloads.join('\n    '))
    .replaceAll('%ASSETS%', assets)
    .replaceAll('%DATA%', data),
);

// Read by Cloudflare Pages and Netlify. Other hosts need the same rule set up their own way.
const rules = IMMUTABLE_FOLDERS.map(
  (folder) => `/${folder}/*\n  Cache-Control: ${IMMUTABLE_CACHE}\n`,
);
writeFileSync(join(DIST_DIR, '_headers'), rules.join('\n'));
console.log(`Built ${DIST_DIR}`);
