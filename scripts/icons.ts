// Draws the PNG and ICO copies of web/favicon.svg, for the clients that can't use an SVG icon. Run
// it with `node scripts/icons.ts` after changing the SVG. It uses Firefox, as the browser tests do.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { WEB_DIR } from '../src/paths.ts';

/** The size iPhones and iPads use for a home-screen shortcut. */
const TOUCH_SIZE = 180;
/** The sizes browsers and the operating systems they run on pick from in favicon.ico. */
const ICO_SIZES = [16, 32, 48];

/** Packs PNGs into an ICO file, which every current browser reads. */
function ico(pngs: { size: number; data: Buffer }[]): Buffer {
  const header = Buffer.alloc(6 + 16 * pngs.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  let offset = header.length;
  pngs.forEach(({ size, data }, i) => {
    const entry = 6 + 16 * i;
    // 0 stands for 256.
    header.writeUInt8(size % 256, entry);
    header.writeUInt8(size % 256, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...pngs.map(({ data }) => data)]);
}

const svg = await readFile(join(WEB_DIR, 'favicon.svg'), 'utf8');
const profile = await mkdtemp(join(tmpdir(), 'condensate-icons-'));
const browser = await puppeteer.launch({
  browser: 'firefox',
  executablePath: process.env.FIREFOX ?? '/usr/bin/firefox',
  headless: true,
  userDataDir: profile,
});
try {
  const page = await browser.newPage();
  const draw = (size: number) =>
    page.evaluate(
      async (svg, size) => {
        const image = new Image();
        // A data address, unlike a file, leaves the canvas readable.
        image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        canvas.getContext('2d')!.drawImage(image, 0, 0, size, size);
        return canvas.toDataURL('image/png').split(',')[1]!;
      },
      svg,
      size,
    );
  const png = async (size: number) => ({ size, data: Buffer.from(await draw(size), 'base64') });
  await writeFile(join(WEB_DIR, 'apple-touch-icon.png'), (await png(TOUCH_SIZE)).data);
  const pngs = [];
  for (const size of ICO_SIZES) {
    pngs.push(await png(size));
  }
  await writeFile(join(WEB_DIR, 'public', 'favicon.ico'), ico(pngs));
} finally {
  await browser.close();
  await rm(profile, { recursive: true, force: true });
}
console.log('Wrote web/apple-touch-icon.png and web/public/favicon.ico');
