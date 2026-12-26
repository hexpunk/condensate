import { expect, it } from 'vitest';
import { DEFAULT_TERMS, GAMES, gamesLabel, gamesWith, SIMULATED } from './fixture.ts';
import type { Site } from './site.ts';
import { useSite } from './useSite.ts';

const site = useSite();

/** The rows of the tooltip, after its year. */
const tooltip = (s: Site) =>
  s.page.$eval('.tooltip', (e) => ({
    hidden: (e as HTMLElement).hidden,
    year: e.firstChild?.textContent,
    rows: [...e.querySelectorAll('.row')].map((row) => ({
      text: row.querySelector('span')!.textContent,
      active: row.classList.contains('active'),
    })),
  }));

it('shows the default search', async () => {
  const s = site();
  expect(await s.terms()).toStrictEqual(DEFAULT_TERMS);
  expect((await s.labels()).toSorted()).toStrictEqual(DEFAULT_TERMS.toSorted());
  expect(await s.lines()).toStrictEqual({ drawn: 4, dimmed: 0 });
  expect(await s.notices()).toStrictEqual([]);
  expect(await s.page.title()).toBe('Zombie,Dungeon,Simulator,Escape - Condensate');
  expect(await s.page.$eval('#footer', (e) => e.textContent)).toBe(
    `${GAMES.length} released games from the Steam store, as of January 1, 2025. Not affiliated with Valve.`,
  );
});

it("the arrow keys step through the years, with each line's games that year", async () => {
  const s = site();
  await s.page.$eval('#chart svg', (svg) => (svg as SVGElement).focus());
  // From the first year, then on from there, and past the last.
  for (const [presses, year] of [
    [1, 2006],
    [8, 2014],
    [30, 2024],
  ] as const) {
    for (let i = 0; i < presses; i++) {
      await s.page.keyboard.press('ArrowRight');
    }
    const shown = await tooltip(s);
    expect(shown.year).toBe(String(year));
    const counts = DEFAULT_TERMS.map((term) => {
      const games = gamesWith(term).filter((game) => game.date.startsWith(String(year))).length;
      return `${term} (${gamesLabel(games)})`;
    });
    expect(shown.rows.map((row) => row.text).toSorted()).toStrictEqual(counts.toSorted());
  }
  await s.page.keyboard.press('ArrowLeft');
  expect((await tooltip(s)).year).toBe('2023');
  await s.page.keyboard.press('Escape');
  expect((await tooltip(s)).hidden).toBe(true);
});

it('hovering near a line picks it out in the tooltip', async () => {
  const s = site();
  const { x, y } = await s.pointOnLine(DEFAULT_TERMS.indexOf('Dungeon'), 0.6);
  await s.page.mouse.move(x, y);
  const shown = await tooltip(s);
  expect(shown.hidden).toBe(false);
  expect(shown.rows.filter((row) => row.active).map((row) => row.text)).toStrictEqual([
    expect.stringMatching(/^Dungeon \(/),
  ]);
  await s.page.mouse.move(5, 5);
  expect((await tooltip(s)).hidden).toBe(true);
});

it('clicking lines focuses them, and double-clicking shows them all again', async () => {
  const s = site();
  const first = await s.pointOnLine(0, 0.6);
  await s.page.mouse.click(first.x, first.y);
  expect(await s.lines()).toStrictEqual({ drawn: 4, dimmed: 3 });
  const second = await s.pointOnLine(2, 0.6);
  await s.page.mouse.click(second.x, second.y);
  expect(await s.lines()).toStrictEqual({ drawn: 4, dimmed: 2 });
  await s.page.mouse.click(second.x, second.y, { count: 2 });
  expect(await s.lines()).toStrictEqual({ drawn: 4, dimmed: 0 });
});

it('right-clicking a combined line merges it, and right-clicking it again splits it', async () => {
  const s = site();
  await s.load('?content=* Simulator,Zombie');
  const split = ['* Simulator', ...SIMULATED.map((word) => `${word} Simulator`), 'Zombie'];
  expect((await s.terms()).toSorted()).toStrictEqual(split.toSorted());

  const child = await s.pointOnLine(0, 0.5);
  await s.page.mouse.click(child.x, child.y, { button: 'right' });
  expect(await s.terms()).toStrictEqual(['* Simulator', 'Zombie']);
  expect((await s.labels()).toSorted()).toStrictEqual(['* Simulator', 'Zombie']);

  // A line that isn't combined has nothing to split.
  const zombie = await s.pointOnLine(1, 0.5);
  await s.page.mouse.click(zombie.x, zombie.y, { button: 'right' });
  expect(await s.terms()).toStrictEqual(['* Simulator', 'Zombie']);

  const merged = await s.pointOnLine(0, 0.5);
  await s.page.mouse.click(merged.x, merged.y, { button: 'right' });
  expect((await s.terms()).toSorted()).toStrictEqual(split.toSorted());
});

it('after eight colours, lines and their keys are dashed', async () => {
  const s = site();
  await s.load('?content=* Simulator,Zombie');
  const dashes = await s.page.evaluate(() => ({
    lines: [...document.querySelectorAll('#chart path.series-line')].map((line) =>
      line.classList.contains('dashed'),
    ),
    keys: [...document.querySelectorAll('#chart line.key')].map((key) =>
      key.classList.contains('dashed'),
    ),
    swatches: [...document.querySelectorAll('#terms .swatch line')].map((key) =>
      key.classList.contains('dashed'),
    ),
  }));
  expect(dashes.lines).toStrictEqual([...Array<boolean>(8).fill(false), true]);
  // The labels are in order from the top, so only count them.
  expect(dashes.keys.toSorted()).toStrictEqual(dashes.lines.toSorted());
  expect(dashes.swatches).toStrictEqual(dashes.lines);
});

it('the Split and Merge buttons do the same as right-clicking', async () => {
  const s = site();
  // Every case of a word starts merged, and a sum can't be split.
  await s.load('?content=goat,(Cat %2B Cats)&case_insensitive=true');
  expect(await s.terms()).toStrictEqual(['goat (All)', '(Cat + Cats)']);
  await s.clickInRow('goat (All)', 'Split');
  expect(await s.terms()).toStrictEqual(['goat (All)', 'Goat', 'GOAT', 'goat', '(Cat + Cats)']);
  expect(await s.lines()).toMatchObject({ drawn: 4 });
  await s.clickInRow('goat (All)', 'Merge');
  expect(await s.terms()).toStrictEqual(['goat (All)', '(Cat + Cats)']);
  expect(await s.lines()).toMatchObject({ drawn: 2 });
  await expect(s.clickInRow('(Cat + Cats)', 'Split')).rejects.toThrow(/no visible/);
});

it('the table has a row for each year and a column for each line', async () => {
  const s = site();
  const read = () =>
    s.page.$eval('#table', (t) =>
      [...t.querySelectorAll('tr')].map((row) => [...row.cells].map((cell) => cell.textContent)),
    );
  // It's filled in when it opens.
  await s.page.click('#table-view summary');
  await s.page.waitForSelector('#table tbody tr');
  const table = await read();
  expect(table[0]).toStrictEqual(['Year', ...DEFAULT_TERMS]);
  expect(table.slice(1).map((row) => row[0])).toStrictEqual(
    Array.from({ length: 19 }, (_, i) => String(2006 + i)),
  );
  for (const row of table.slice(1)) {
    expect(row.slice(1)).toStrictEqual(DEFAULT_TERMS.map(() => expect.stringMatching(/%$/)));
  }
  // And kept up to date while it's open.
  await s.search('Goat');
  expect((await read())[0]).toStrictEqual(['Year', 'Goat']);
});

it('fits on a phone without scrolling sideways', async () => {
  const s = site();
  await s.page.setViewport({ width: 390, height: 800 });
  await s.load('?content=* Simulator,(Goat %2B Farm),Craft_INF');
  expect(await s.overflow()).toBe(0);
  await s.clickInRow('Goat Simulator', 'All');
  await s.list('Goat Simulator');
  await s.page.click('#table-view summary');
  expect(await s.overflow()).toBe(0);
});
