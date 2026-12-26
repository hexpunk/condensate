import { expect, it } from 'vitest';
import { GAMES, gamesWith, type FixtureGame } from './fixture.ts';
import type { ListedYear } from './site.ts';
import { useSite } from './useSite.ts';

const site = useSite();

const UTC_DAY = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

const plural = (count: number) => `${count.toLocaleString()} ${count === 1 ? 'game' : 'games'}`;

/** How the list should show these games, once every one is listed. */
function listOf(games: FixtureGame[]): ListedYear[] {
  return [...Map.groupBy(games, (game) => game.date.slice(0, 4))].map(([year, inYear]) => ({
    year,
    label: plural(inYear.length),
    games: inYear.map((game) => ({
      date: game.date,
      day: UTC_DAY.format(new Date(game.date)),
      name: game.name,
      href: `https://store.steampowered.com/app/${game.appId}/`,
    })),
  }));
}

/** The default search loads the chart files of its four words, and nothing else. */
const DEFAULT_CHART_FILES = Array.from({ length: 4 }, () =>
  expect.stringMatching(/^chart\/1\/\w+\.json$/),
);

const inYears = (games: FixtureGame[], from: number, to: number) =>
  games.filter(
    (game) => Number(game.date.slice(0, 4)) >= from && Number(game.date.slice(0, 4)) <= to,
  );

it('lists every game of a word once, oldest first, a hundred at a time', async () => {
  const s = site();
  const games = gamesWith('Simulator');
  expect(await s.chips('Simulator')).toStrictEqual([
    `All ${games.length}`,
    '2008–2011',
    '2012–2014',
    '2015–2018',
    '2019–2021',
    '2022–2024',
  ]);
  await s.clickInRow('Simulator', 'All');
  const first = await s.list('Simulator');
  expect(first.status).toBe(`First 100 of ${plural(games.length)}, oldest first`);
  expect(first.button).toBe('Show more');
  expect(first.years.flatMap((year) => year.games)).toHaveLength(100);
  await s.clickInRow('Simulator', 'Show more');
  expect((await s.list('Simulator')).status).toBe(
    `First 200 of ${plural(games.length)}, oldest first`,
  );
  const all = await s.listAll('Simulator');
  expect(all.status).toBe(`${plural(games.length)}, oldest first`);
  expect(all.button).toBe(null);
  expect(all.years).toStrictEqual(listOf(games));
});

it("a range of years lists only that range's games", async () => {
  const s = site();
  await s.clickInRow('Simulator', '2012–2014');
  const games = inYears(gamesWith('Simulator'), 2012, 2014);
  const list = await s.listAll('Simulator');
  expect(list.status).toBe(`${plural(games.length)}, oldest first`);
  expect(list.years).toStrictEqual(listOf(games));
});

it('only searched years have games to list', async () => {
  const s = site();
  await s.load('?content=Zombie&year_start=2015&year_end=2016');
  const games = inYears(gamesWith('Zombie'), 2015, 2016);
  expect(await s.chips('Zombie')).toStrictEqual([`All ${games.length}`, '2015', '2016']);
  await s.clickInRow('Zombie', 'All');
  expect((await s.listAll('Zombie')).years).toStrictEqual(listOf(games));
  await s.load('?content=Craft&year_start=2006&year_end=2010');
  expect(await s.page.$eval('#terms .hint', (e) => e.textContent)).toBe('No games in these years');
});

it('clicking the open button closes the list, and opening it again starts over', async () => {
  const s = site();
  const total = gamesWith('Simulator').length;
  const open = () => s.page.$$eval('.games:not([hidden])', (panels) => panels.length);
  const expanded = () =>
    s.page.$$eval('[aria-expanded="true"]', (buttons) => buttons.map((b) => b.textContent));
  await s.clickInRow('Simulator', 'All');
  await s.list('Simulator');
  await s.clickInRow('Simulator', 'Show more');
  expect((await s.list('Simulator')).status).toMatch(/^First 200 /);
  await s.clickInRow('Simulator', 'All');
  expect(await open()).toBe(0);
  expect(await expanded()).toStrictEqual([]);
  await s.clickInRow('Simulator', 'All');
  expect((await s.list('Simulator')).status).toBe(`First 100 of ${plural(total)}, oldest first`);
  expect(await expanded()).toStrictEqual([`All ${total}`]);
  // Another range takes its place.
  await s.clickInRow('Simulator', '2022–2024');
  expect(await open()).toBe(1);
  expect(await expanded()).toStrictEqual(['2022–2024']);
});

it('a sum counts games in both lines once, once all of them are listed', async () => {
  const s = site();
  await s.load('?content=(Goat %2B Farm)');
  const both = GAMES.filter((game) => /\b(?:Goat|Farm)\b/.test(game.name)).sort(
    (a, b) => a.date.localeCompare(b.date) || a.appId - b.appId,
  );
  const counted = gamesWith('Goat').length + gamesWith('Farm').length;
  expect(counted).toBeGreaterThan(both.length);
  expect((await s.chips('(Goat + Farm)'))[0]).toBe(`All (up to ${counted})`);
  await s.clickInRow('(Goat + Farm)', 'All');
  const list = await s.listAll('(Goat + Farm)');
  expect(list.status).toBe(`${plural(both.length)}, oldest first`);
  expect(list.years).toStrictEqual(listOf(both));
  expect((await s.chips('(Goat + Farm)'))[0]).toBe(`All ${both.length}`);
});

it("_INF lists each form of the word, and other words that start with it aren't", async () => {
  const s = site();
  await s.load('?content=Craft_INF');
  await s.clickInRow('Craft_INF', 'All');
  const list = await s.listAll('Craft_INF');
  expect(list.years.flatMap((year) => year.games.map((game) => game.name))).toStrictEqual([
    'Craft World',
    'Crafts Fair',
    'Crafting Life',
    'Crafted Legends',
  ]);
});

it.each(['Pacific/Honolulu', 'Pacific/Kiritimati'])(
  'release dates are the same in %s',
  async (zone) => {
    const s = site();
    await s.page.emulateTimezone(zone);
    await s.clickInRow('Zombie', 'All');
    expect((await s.listAll('Zombie')).years).toStrictEqual(listOf(gamesWith('Zombie')));
  },
);

it('a list that fails to load can be tried again', async () => {
  const s = site();
  const stop = await s.failRequests('/names/');
  await s.clickInRow('Zombie', 'All');
  expect(await s.list('Zombie')).toStrictEqual({
    status: 'The games couldn’t be loaded.',
    years: [],
    button: 'Try again',
  });
  expect(s.takeErrors()).toHaveLength(1);
  await stop();
  await s.clickInRow('Zombie', 'Try again');
  expect((await s.list('Zombie')).years).toStrictEqual(listOf(gamesWith('Zombie')));
});

it('loads only the files a list needs, and each only once', async () => {
  const s = site();
  const since = (before: number) => s.loaded.slice(before);
  expect(s.loaded).toStrictEqual(DEFAULT_CHART_FILES);

  let before = s.loaded.length;
  await s.clickInRow('Zombie', 'All');
  await s.list('Zombie');
  expect(since(before)).toStrictEqual(['common.json', expect.stringMatching(/^names\/\w+\.json$/)]);

  before = s.loaded.length;
  await s.clickInRow('Dungeon', 'All');
  await s.list('Dungeon');
  // Closed and opened again.
  await s.clickInRow('Zombie', 'All');
  await s.clickInRow('Zombie', 'All');
  await s.list('Zombie');
  expect(since(before)).toStrictEqual([expect.stringMatching(/^names\/\w+\.json$/)]);

  // A word in more than 200 games has its own pages of them, loaded as the list reaches them.
  before = s.loaded.length;
  await s.clickInRow('Simulator', 'All');
  await s.list('Simulator');
  await s.clickInRow('Simulator', 'Show more');
  await s.list('Simulator');
  expect(since(before)).toStrictEqual(['common/0-0.json']);
  await s.clickInRow('Simulator', 'Show more');
  await s.list('Simulator');
  expect(since(before)).toStrictEqual(['common/0-0.json', 'common/0-1.json']);
});
