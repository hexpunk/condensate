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
import { DIST_DIR, GOLD_DIR, WEB_DIR } from './paths.ts';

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

if (!existsSync(join(GOLD_DIR, 'manifest.json'))) {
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
const html = readFileSync(join(WEB_DIR, 'index.html'), 'utf8');
writeFileSync(
  join(DIST_DIR, 'index.html'),
  html.replaceAll('%ASSETS%', assets).replaceAll('%DATA%', data),
);

// Read by Cloudflare Pages and Netlify. Other hosts need the same rule set up their own way.
const forever = '  Cache-Control: public, max-age=31536000, immutable';
writeFileSync(join(DIST_DIR, '_headers'), `/assets/*\n${forever}\n\n/data/*\n${forever}\n`);
console.log(`Built ${DIST_DIR}`);
