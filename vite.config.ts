import { createHash } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import { DIST_DIR, INDEX_DIR, WEB_DIR } from './src/paths.ts';
import { MANIFEST_PATH } from './web/index-format.ts';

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

/**
 * Gives the page the manifest and the address of the rest of the search index in a folder, and
 * copies the index into the finished site.
 */
export function searchIndex(folder = INDEX_DIR): Plugin {
  let address = '';
  return {
    name: 'search-index',
    // Previewing only serves what is already built.
    apply: (_config, { isPreview }) => !isPreview,
    config(_config, { command }) {
      if (!existsSync(join(folder, MANIFEST_PATH))) {
        throw new Error('There is no search index yet. Run `npm run data` first.');
      }
      // The development server can read the files where they are.
      address = command === 'serve' ? `/@fs${folder}` : `data/${hashFolder(folder)}`;
    },
    transformIndexHtml: (html) =>
      html
        .replace('%DATA%', address)
        .replace('%MANIFEST%', readFileSync(join(folder, MANIFEST_PATH), 'utf8')),
    writeBundle() {
      // The manifest is already in the page.
      const manifest = join(folder, MANIFEST_PATH);
      cpSync(folder, join(DIST_DIR, address), {
        recursive: true,
        filter: (source) => source !== manifest,
      });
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
          .filter((path) => /\.(?:html|css|js|json|svg)$/.test(path))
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
  server: { port: 8080 },
  preview: { port: 8080 },
  plugins: [searchIndex(), precompress()],
});
