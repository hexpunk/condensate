import { createHash } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import { DIST_DIR, GOLD_DIR, WEB_DIR } from './src/paths.ts';
import { MANIFEST_PATH } from './web/gold.ts';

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

/** Tells the page where the gold data is, and copies it into the finished site. */
function goldData(): Plugin {
  let address = '';
  return {
    name: 'gold-data',
    // Previewing only serves what is already built.
    apply: (_config, { isPreview }) => !isPreview,
    configResolved({ command }) {
      if (!existsSync(join(GOLD_DIR, MANIFEST_PATH))) {
        throw new Error('There is no gold data yet. Run `npm run data` first.');
      }
      // The development server can read the files where they are.
      address = command === 'serve' ? `/@fs${GOLD_DIR}` : `data/${hashFolder(GOLD_DIR)}`;
    },
    transformIndexHtml: {
      order: 'post',
      handler: (html) => ({
        html: html.replace('%DATA%', address),
        tags: [
          {
            tag: 'link',
            injectTo: 'head',
            attrs: {
              rel: 'preload',
              as: 'fetch',
              crossorigin: true,
              href: `${address}/${MANIFEST_PATH}`,
            },
          },
        ],
      }),
    },
    writeBundle() {
      cpSync(GOLD_DIR, join(DIST_DIR, address), { recursive: true });
    },
  };
}

/**
 * Adds a Brotli copy beside each file. Compressing once, at the slowest setting, beats what a
 * server does for each request.
 */
function precompress(): Plugin {
  return {
    name: 'precompress',
    apply: 'build',
    async closeBundle() {
      await Promise.all(
        filesIn(DIST_DIR)
          .filter((path) => /\.(?:html|css|js|json)$/.test(path))
          .map(async (path) => {
            const content = readFileSync(path);
            const compressed = await compress(content, {
              params: { [constants.BROTLI_PARAM_SIZE_HINT]: content.length },
            });
            if (compressed.length < content.length) {
              await writeFile(`${path}.br`, compressed);
            }
          }),
      );
    },
  };
}

export default defineConfig({
  root: WEB_DIR,
  // Relative addresses let the site work from any folder.
  base: './',
  build: {
    outDir: DIST_DIR,
    emptyOutDir: true,
    target: 'es2024',
    modulePreload: { polyfill: false },
  },
  server: { port: 8080, fs: { allow: [import.meta.dirname] } },
  preview: { port: 8080 },
  plugins: [goldData(), precompress()],
});
