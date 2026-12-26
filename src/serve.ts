// A small static server for looking at dist/ locally. Any static host can serve the real thing.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { DIST_DIR } from './paths.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

const port = Number(process.env['PORT'] ?? 8080);
createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? '/', 'http://localhost');
  // URL parsing has already resolved any "..", so the path cannot leave dist.
  const path = join(DIST_DIR, normalize(pathname === '/' ? '/index.html' : pathname));
  const type = TYPES[extname(path)];
  try {
    if (type === undefined) {
      throw new Error('unknown file type');
    }
    const body = await readFile(path);
    const cache = /^\/(assets|data)\//.test(pathname)
      ? 'public, max-age=31536000, immutable'
      : 'no-cache';
    res.writeHead(200, { 'content-type': type, 'cache-control': cache }).end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`Condensate is running at http://localhost:${port}`);
});
