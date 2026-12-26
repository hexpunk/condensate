import type { SteamGame } from '../src/steam.ts';

/**
 * The games the browser tests search, made up so that the tests don't need a crawl and can check
 * exact numbers. Names are plain words separated by spaces, so a test can count them itself.
 */

/** When these games were crawled. */
export const CRAWLED_AT = Date.parse('2025-01-01T12:00:00Z') / 1000;

export interface FixtureGame {
  appId: number;
  name: string;
  /** The release date as YYYY-MM-DD. */
  date: string;
}

const two = (n: number) => String(n).padStart(2, '0');

/** `count` games named by `name`, spread from one year to another. */
function spread(count: number, from: number, to: number, name: (i: number) => string) {
  return Array.from({ length: count }, (_, i) => {
    const year = from + Math.floor((i * (to - from + 1)) / count);
    return {
      name: name(i),
      date: `${year}-${two((i % 12) + 1)}-${two((Math.floor(i / 12) % 28) + 1)}`,
    };
  });
}

const pick = (words: string[]) => (i: number) => words[i % words.length]!;

/** The words before "Simulator" in the names of games. */
export const SIMULATED = ['Goat', 'Farm', 'Truck', 'Bus', 'Train', 'Flight', 'Fishing', 'Cooking'];

/** The words of the page's default search, which these games have plenty of. */
export const DEFAULT_TERMS = ['Zombie', 'Dungeon', 'Simulator', 'Escape'];

const RELEASED = [
  // More than the page lists at once, and more than one page of the index.
  ...spread(300, 2008, 2024, (i) => `${pick(SIMULATED)(i)} Simulator`),
  ...spread(30, 2009, 2024, (i) => `Zombie ${pick(['Rush', 'Hunter', 'Island', 'Night'])(i)}`),
  ...spread(20, 2006, 2023, (i) => `Dungeon ${pick(['Delve', 'Crawler', 'Keeper', 'Master'])(i)}`),
  ...spread(15, 2012, 2024, (i) => `Escape ${pick(['Room', 'Velocity', 'Plan'])(i)}`),
  { name: 'Craft World', date: '2015-04-01' },
  { name: 'Crafts Fair', date: '2017-04-01' },
  { name: 'Crafting Life', date: '2019-04-01' },
  { name: 'Crafted Legends', date: '2021-04-01' },
  { name: 'Craftsman', date: '2022-04-01' },
  { name: 'GOAT RUSH', date: '2016-05-05' },
  { name: 'goat party', date: '2018-05-05' },
  { name: 'Cat Quest', date: '2017-06-06' },
  { name: 'Cats Party', date: '2019-06-06' },
  { name: 'Cat Cafe', date: '2020-06-06' },
  // In both lines of (Goat + Farm).
  { name: 'Goat Farm', date: '2020-02-02' },
  { name: 'Goat Farm Tycoon', date: '2021-02-02' },
];

export const GAMES: FixtureGame[] = RELEASED.map((game, i) => ({ appId: 1000 + i, ...game }));

/** The games as Steam would list them, with one that isn't out yet. */
export const STEAM_GAMES: SteamGame[] = [
  ...GAMES.map(({ appId, name, date }) => ({
    appId,
    name,
    release: { steam_release_date: Date.parse(`${date}T20:00:00Z`) / 1000 },
  })),
  { appId: 9999, name: 'Zombie Sequel', release: { is_coming_soon: true } },
];

/**
 * The games with any of these words in their names, in the order the page lists them: by date,
 * then by app.
 */
export function gamesWith(
  words: string | string[],
  { caseInsensitive = false } = {},
): FixtureGame[] {
  const fold = (text: string) => (caseInsensitive ? text.toLowerCase() : text);
  const wanted = new Set([words].flat().map(fold));
  return GAMES.filter((game) => game.name.split(' ').some((word) => wanted.has(fold(word)))).sort(
    (a, b) => a.date.localeCompare(b.date) || a.appId - b.appId,
  );
}

/** A number of games, as the page writes it. */
export const gamesLabel = (count: number) =>
  `${count.toLocaleString()} ${count === 1 ? 'game' : 'games'}`;
