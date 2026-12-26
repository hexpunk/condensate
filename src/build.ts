import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DIST_DIR, GOLD_DIR, WEB_DIR } from './paths.ts';

if (!existsSync(join(GOLD_DIR, 'ngrams.json'))) {
  throw new Error('There is no gold data yet. Run `npm run data` first.');
}
rmSync(DIST_DIR, { recursive: true, force: true });
mkdirSync(DIST_DIR);
execFileSync('npx', ['tsc', '--project', join(WEB_DIR, 'tsconfig.json')], { stdio: 'inherit' });
for (const name of ['index.html', 'style.css']) {
  cpSync(join(WEB_DIR, name), join(DIST_DIR, name));
}
cpSync(GOLD_DIR, join(DIST_DIR, 'data'), { recursive: true });
console.log(`Built ${DIST_DIR}`);
