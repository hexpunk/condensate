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
 * Gives the page the manifest and the address of the rest of the search index, and copies the index
 * into the finished site.
 */
function searchIndex(): Plugin {
  let address = '';
  return {
    name: 'search-index',
    // Previewing only serves what is already built.
    apply: (_config, { isPreview }) => !isPreview,
    config(_config, { command }) {
      const manifest = join(INDEX_DIR, MANIFEST_PATH);
      if (!existsSync(manifest)) {
        throw new Error('There is no search index yet. Run `npm run data` first.');
      }
      // The development server can read the files where they are.
      address = command === 'serve' ? `/@fs${INDEX_DIR}` : `data/${hashFolder(INDEX_DIR)}`;
      // Vite puts these in place of %DATA% and %MANIFEST% in index.html. Scripts must not use them,
      // or a data update would make visitors download the scripts again.
      return {
        define: {
          'import.meta.env.DATA': JSON.stringify(address),
          'import.meta.env.MANIFEST': JSON.stringify(readFileSync(manifest, 'utf8')),
        },
      };
    },
    writeBundle() {
      cpSync(INDEX_DIR, join(DIST_DIR, address), { recursive: true });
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
  plugins: [searchIndex(), precompress()],
});
