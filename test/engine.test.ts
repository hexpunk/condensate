import { expect, test } from 'vitest';
import { buildIndex } from '../src/indexer.ts';
import { Engine, smooth } from '../web/engine.ts';
import type { QueryOptions } from '../web/engine.ts';
import { COMMON_PATH, MANIFEST_PATH, PAGE_GAMES } from '../web/index-format.ts';
import type { Manifest } from '../web/index-format.ts';

const at = (date: string) => Date.parse(`${date}T20:00:00Z`) / 1000;
const NOW = at('2024-01-01');

type GameRow = [appId: number, name: string, date: string, soon?: boolean];

/** Builds an engine, and records which files it loads, besides the list of common words. */
function build(games: GameRow[]) {
  const files = buildIndex(
    games.map(([appId, name, date, soon]) => ({
      appId,
      name,
      release: { steam_release_date: at(date), is_coming_soon: soon ?? false },
    })),
    NOW,
  );
  const loaded: string[] = [];
  const manifest = files.get(MANIFEST_PATH) as Manifest;
  const engine = new Engine(manifest, async (path) => {
    if (path !== COMMON_PATH) {
      loaded.push(path);
    }
    expect(files.has(path), `${path} exists`).toBe(true);
    return JSON.parse(JSON.stringify(files.get(path)));
  });
  return { engine, manifest, loaded };
}

const { engine, manifest } = build([
  [4, 'Goat Farm', '2022-03-01'],
  [1, 'Goat Simulator', '2020-05-01'],
  [2, 'GOAT GOAT', '2020-02-01'],
  [3, 'Farm Simulator', '2021-01-01'],
  [5, 'Goat Unreleased', '2023-01-01', true],
  [6, 'Goat Future', '2030-01-01'],
  [7, '', '2021-01-01'],
]);
const options: QueryOptions = {
  yearStart: 2020,
  yearEnd: 2022,
  smoothing: 0,
  caseInsensitive: false,
};
const find = (content: string, extra: Partial<QueryOptions> = {}) =>
  engine.search(content, { ...options, ...extra });
const first = async (content: string, extra: Partial<QueryOptions> = {}) =>
  (await find(content, extra)).series[0];

async function appIds(
  from: Engine,
  texts: string[],
  start: number,
  end: number,
): Promise<number[]> {
  const years = Array.from({ length: end - start + 1 }, (_, i) => start + i);
  return (await Array.fromAsync(from.listGames(texts, years))).map((game) => game.appId);
}

test('leaves out games that are unreleased or have no name', () => {
  expect(manifest.gameCount).toBe(4);
});

test('charts the share of same-length n-grams', async () => {
  expect((await first('Goat'))?.values).toStrictEqual([1 / 4, 0, 1 / 2]);
  expect((await first('Goat Simulator'))?.values).toStrictEqual([1 / 2, 0, 0]);
});

test('counts repeats as occurrences but not as extra games', async () => {
  const goat = await first('GOAT');
  expect(goat?.values).toStrictEqual([2 / 4, 0, 0]);
  expect(goat?.games).toStrictEqual([1, 0, 0]);
});

test('sums case variants', async () => {
  const all = await first('goat', { caseInsensitive: true });
  expect(all?.label).toBe('goat (All)');
  expect(all?.values).toStrictEqual([3 / 4, 0, 1 / 2]);
  expect(all?.games).toStrictEqual([2, 0, 1]);
  expect(all?.gamesExact).toBe(true);
  expect(all?.children.map((child) => child.label)).toStrictEqual(['GOAT', 'Goat']);
});

test('counts a game with two capitalizations once', async () => {
  const { engine: mixed } = build([[1, 'Cat CAT cat', '2020-01-02']]);
  const result = await mixed.search('cat', { ...options, yearEnd: 2020, caseInsensitive: true });
  expect(result.series[0]?.games).toStrictEqual([1]);
});

test('ranks wildcards within the chosen years', async () => {
  const labels = async (content: string, extra: Partial<QueryOptions> = {}) =>
    (await first(content, extra))?.children.map((child) => child.label);
  expect(await labels('* Simulator')).toStrictEqual(['Farm Simulator', 'Goat Simulator']);
  expect(await labels('* Simulator', { yearEnd: 2020 })).toStrictEqual(['Goat Simulator']);
  expect(await labels('*', { yearStart: 2022 })).toStrictEqual(['Farm', 'Goat']);
  expect(await labels('* *')).toStrictEqual([
    'Farm Simulator',
    'GOAT GOAT',
    'Goat Farm',
    'Goat Simulator',
  ]);
  expect(await labels('* *', { yearStart: 2022 })).toStrictEqual(['Goat Farm']);
});

test('merges capitalizations in case-insensitive wildcards', async () => {
  const { engine: mixed } = build([
    [1, 'Goat Simulator', '2020-01-02'],
    [2, 'Goat Simulator', '2020-01-03'],
    [3, 'GOAT SIMULATOR goat simulator', '2020-01-04'],
    [4, 'Farm simulator', '2020-01-05'],
  ]);
  const search = async (content: string, caseInsensitive: boolean) =>
    (await mixed.search(content, { ...options, yearEnd: 2020, caseInsensitive })).series[0]
      ?.children;
  expect((await search('* simulator', false))?.map((child) => child.label)).toStrictEqual([
    'Farm simulator',
    'goat simulator',
  ]);
  const [goat, farm] = (await search('* simulator', true)) ?? [];
  expect(goat?.label).toBe('Goat Simulator');
  expect(goat?.games).toStrictEqual([3]);
  expect(await appIds(mixed, goat?.texts ?? [], 2020, 2020)).toStrictEqual([1, 2, 3]);
  expect(farm?.label).toBe('Farm simulator');
  expect((await search('*', true))?.map((child) => child.label)).toStrictEqual([
    'Simulator',
    'Goat',
    'Farm',
  ]);
});

test('ignores case in every kind of search', async () => {
  const { engine: mixed } = build([
    [1, 'Goat Farm', '2020-01-02'],
    [2, 'GOATS FARM', '2020-01-03'],
    [3, 'goats farm goat', '2020-01-04'],
    [4, 'Dog', '2020-01-05'],
  ]);
  const games = async (content: string, caseInsensitive: boolean) =>
    (await mixed.search(content, { ...options, yearEnd: 2020, caseInsensitive })).series[0]?.games;
  expect(await games('goat', false)).toStrictEqual([1]);
  for (const [content, count] of [
    ['goat', 2],
    ['[goat]', 2],
    ['goats farm', 2],
    ['goat *', 1],
    ['goat_INF', 4],
    ['goat_INF farm', 3],
    ['(goats + dog)', 3],
    ['(dog - * FARM)', 4],
    ['(DOG / goat_INF)', 5],
    ['(goats * 2)', 2],
  ] as const) {
    expect(await games(content, true), content).toStrictEqual([count]);
    expect(
      await games(
        content.replace(/goats?|dog|farm/gi, (word) => word.toUpperCase()),
        true,
      ),
      content,
    ).toStrictEqual([count]);
  }
  const inflected = await mixed.search('goat_INF', {
    ...options,
    yearEnd: 2020,
    caseInsensitive: true,
  });
  expect(inflected.series[0]?.children.map((child) => child.texts)).toStrictEqual([
    ['GOATS', 'goats'],
    ['Goat', 'goat'],
  ]);
});

test('searches the start and end of names, as a share of names', async () => {
  expect((await first('_START_ Goat'))?.values).toStrictEqual([1 / 2, 0, 1]);
  expect((await first('Simulator _END_'))?.values).toStrictEqual([1 / 2, 1, 0]);
  expect(await first('Goat _END_')).toBeUndefined();
  const starts = await first('_START_ *', { caseInsensitive: true });
  expect(starts?.children.map((child) => child.label)).toStrictEqual([
    '_START_ Goat',
    '_START_ Farm',
  ]);
  const ends = await first('* _END_');
  expect(ends?.children.map((child) => child.label)).toStrictEqual([
    'Simulator _END_',
    'Farm _END_',
    'GOAT _END_',
  ]);
  expect(await appIds(engine, ['Farm _END_', '_START_ Farm'], 2020, 2022)).toStrictEqual([3, 4]);
  expect((await first('_START_ Goat Farm'))?.values).toStrictEqual([0, 0, 1]);
  expect((await first('_START_ * Simulator'))?.children.map((child) => child.label)).toStrictEqual([
    '_START_ Farm Simulator',
    '_START_ Goat Simulator',
  ]);
  expect((await first('* * _END_', { yearEnd: 2021 }))?.games).toStrictEqual([2, 1]);
  expect(await appIds(engine, ['Goat Simulator _END_'], 2020, 2022)).toStrictEqual([1]);
});

test('combines n-grams', async () => {
  expect((await first('(Goat + Farm)'))?.values).toStrictEqual([1 / 4, 1 / 2, 1]);
  expect((await first('(Farm / Goat)'))?.values).toStrictEqual([0, null, 1]);
  expect((await first('(Goat * 2)'))?.values).toStrictEqual([1 / 2, 0, 1]);
});

test('says when a total may count a game twice', async () => {
  const both = await first('(Goat + Farm)');
  expect(both?.games).toStrictEqual([1, 1, 2]);
  expect(both?.gamesExact).toBe(false);
  expect(await appIds(engine, both?.texts ?? [], 2020, 2022)).toStrictEqual([1, 3, 4]);
  expect((await first('(Goat / Goat)'))?.gamesExact).toBe(true);
});

test('smooths with a window cut off at the edges', () => {
  expect(smooth([3, 6, 9, 0], 1)).toStrictEqual([4.5, 6, 5, 4.5]);
  expect(smooth([2, null, 4], 1)).toStrictEqual([2, 3, 4]);
  expect(smooth([1, 2], 0)).toStrictEqual([1, 2]);
});

test('smooths only with the chosen years', async () => {
  expect((await first('Goat', { yearStart: 2021, smoothing: 1 }))?.values).toStrictEqual([
    1 / 4,
    1 / 4,
  ]);
});

test('lists games in release order', async () => {
  expect(await appIds(engine, ['Goat', 'GOAT'], 2020, 2022)).toStrictEqual([2, 1, 4]);
  expect(await appIds(engine, ['Goat', 'GOAT'], 2021, 2022)).toStrictEqual([4]);
  expect(await appIds(engine, ['Goat Farm'], 2020, 2022)).toStrictEqual([4]);
});

test('loads the games of a common word a page at a time', async () => {
  const count = PAGE_GAMES * 2 + 5;
  const games: GameRow[] = [
    ...Array.from({ length: count }, (_, i): GameRow => [
      i + 1,
      'The Game',
      `${2018 + Math.floor(i / PAGE_GAMES)}-06-01`,
    ]),
    [9000, 'The Goat', '2020-07-01'],
  ];
  const { engine: large, loaded } = build(games);
  expect((await large.listGames(['The Game'], [2018, 2019, 2020]).next()).value.appId).toBe(1);
  expect(loaded).toHaveLength(1);
  expect(await appIds(large, ['The Game'], 2018, 2020)).toHaveLength(count);
  expect(loaded).toHaveLength(3);
  const { engine: fresh, loaded: freshLoads } = build(games);
  await fresh.listGames(['The Game'], [2018, 2020], true).next();
  expect(freshLoads.map((path) => path.split('-')[1])).toStrictEqual([
    '0.json',
    '1.json',
    '2.json',
  ]);
  expect(await appIds(large, ['The Game'], 2020, 2020)).toStrictEqual([401, 402, 403, 404, 405]);
  expect(await appIds(large, ['The Goat'], 2018, 2020)).toStrictEqual([9000]);
  expect(loaded.at(-1)).toMatch(/^names\//);
});

test('tries again after a file fails to load', async () => {
  const { manifest: small } = build([[1, 'Goat', '2020-01-02']]);
  let calls = 0;
  const flaky = new Engine(small, async () => {
    calls++;
    throw new Error('offline');
  });
  await expect(flaky.search('Goat', options)).rejects.toThrow(/offline/);
  await expect(flaky.search('Goat', options)).rejects.toThrow(/offline/);
  expect(calls).toBe(2);
});

test('loads only 1-gram data for a one-word search', async () => {
  const { engine: small, loaded } = build([[1, 'Goat Farm', '2020-01-02']]);
  await small.search('Goat', { ...options, yearEnd: 2020 });
  expect(loaded).toHaveLength(1);
  expect(loaded[0]).toMatch(/^chart\/1\//);
});

test('explains why a search found nothing', async () => {
  const notice = async (content: string, extra: Partial<QueryOptions> = {}) =>
    (await find(content, extra)).notices[0];
  expect(await notice('Nope')).toBe('No game names contain “Nope” with that capitalization.');
  expect(await notice('Simulator *', { caseInsensitive: true })).toBe(
    'No game name from 2020–2022 has a word right after “Simulator”.',
  );
  expect(await notice('* Simulator', { yearStart: 2022 })).toBe(
    'No game name from 2022 has a word right before “Simulator” with that capitalization.',
  );
  expect(await notice('[40,000] *')).toBe(
    'No game name from 2020–2022 has a word right after “40,000”.',
  );
  expect(await notice('_START_ Nope *')).toBe(
    'No game name from 2020–2022 matches “_START_ Nope *” with that capitalization.',
  );
});

test('reports missing and invalid terms without losing the rest', async () => {
  const { series, notices } = await find('Goat, Nope, a b c');
  expect(series).toHaveLength(1);
  expect(notices).toHaveLength(2);
});
