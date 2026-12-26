import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { buildGold } from '../src/gold.ts';
import { buildSilver, releaseDate } from '../src/silver.ts';
import { Engine, smooth } from '../web/engine.ts';
import type { QueryOptions } from '../web/engine.ts';
import { PAGE_GAMES } from '../web/gold.ts';
import type { Manifest } from '../web/gold.ts';

const at = (date: string) => Date.parse(`${date}T20:00:00Z`) / 1000;
const NOW = at('2024-01-01');

/** Builds an engine, and records which files it loads. */
function build(games: [appId: number, name: string, date: string, soon?: boolean][]) {
  const db = new DatabaseSync(':memory:');
  buildSilver(
    db,
    games.map(([appId, name, date, soon]) => ({
      appId,
      name,
      release: { steam_release_date: at(date), is_coming_soon: soon ?? false },
    })),
    NOW,
  );
  const files = buildGold(db);
  const loaded: string[] = [];
  const manifest = files.get('manifest.json') as Manifest;
  const engine = new Engine(manifest, async (path) => {
    loaded.push(path);
    assert.ok(files.has(path), `${path} exists`);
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

test('uses the Pacific date and skips unreleased games', () => {
  assert.equal(
    releaseDate({ steam_release_date: Date.parse('2019-07-27T06:28:00Z') / 1000 }, NOW),
    '2019-07-26',
  );
  assert.equal(releaseDate({ steam_release_date: NOW + 9 }, NOW), null);
  assert.equal(releaseDate({}, NOW), null);
  assert.equal(manifest.gameCount, 4);
});

test('charts the share of same-length n-grams', async () => {
  assert.deepEqual((await first('Goat'))?.values, [1 / 4, 0, 1 / 2]);
  assert.deepEqual((await first('Goat Simulator'))?.values, [1 / 2, 0, 0]);
});

test('counts repeats as occurrences but not as extra games', async () => {
  const goat = await first('GOAT');
  assert.deepEqual(goat?.values, [2 / 4, 0, 0]);
  assert.deepEqual(goat?.games, [1, 0, 0]);
});

test('sums case variants', async () => {
  const all = await first('goat', { caseInsensitive: true });
  assert.equal(all?.label, 'goat (All)');
  assert.deepEqual(all?.values, [3 / 4, 0, 1 / 2]);
  assert.deepEqual(all?.games, [2, 0, 1]);
  assert.equal(all?.gamesExact, true);
  assert.deepEqual(
    all?.children.map((child) => child.label),
    ['GOAT', 'Goat'],
  );
});

test('counts a game with two capitalizations once', async () => {
  const { engine: mixed } = build([[1, 'Cat CAT cat', '2020-01-02']]);
  const result = await mixed.search('cat', { ...options, yearEnd: 2020, caseInsensitive: true });
  assert.deepEqual(result.series[0]?.games, [1]);
});

test('ranks wildcards within the chosen years', async () => {
  const labels = async (content: string, extra: Partial<QueryOptions> = {}) =>
    (await first(content, extra))?.children.map((child) => child.label);
  assert.deepEqual(await labels('* Simulator'), ['Farm Simulator', 'Goat Simulator']);
  assert.deepEqual(await labels('* Simulator', { yearEnd: 2020 }), ['Goat Simulator']);
  assert.deepEqual(await labels('*', { yearStart: 2022 }), ['Farm', 'Goat']);
});

test('combines n-grams', async () => {
  assert.deepEqual((await first('(Goat + Farm)'))?.values, [1 / 4, 1 / 2, 1]);
  assert.deepEqual((await first('(Farm / Goat)'))?.values, [0, null, 1]);
  assert.deepEqual((await first('(Goat * 2)'))?.values, [1 / 2, 0, 1]);
});

test('says when a total may count a game twice', async () => {
  const both = await first('(Goat + Farm)');
  assert.deepEqual(both?.games, [1, 1, 2]);
  assert.equal(both?.gamesExact, false);
  assert.deepEqual(await appIds(engine, both?.texts ?? [], 2020, 2022), [1, 3, 4]);
  assert.equal((await first('(Goat / Goat)'))?.gamesExact, true);
});

test('smooths with a window cut off at the edges', () => {
  assert.deepEqual(smooth([3, 6, 9, 0], 1), [4.5, 6, 5, 4.5]);
  assert.deepEqual(smooth([2, null, 4], 1), [2, 3, 4]);
  assert.deepEqual(smooth([1, 2], 0), [1, 2]);
});

test('smooths only with the chosen years', async () => {
  assert.deepEqual((await first('Goat', { yearStart: 2021, smoothing: 1 }))?.values, [
    1 / 4,
    1 / 4,
  ]);
});

test('lists games in release order', async () => {
  assert.deepEqual(await appIds(engine, ['Goat', 'GOAT'], 2020, 2022), [2, 1, 4]);
  assert.deepEqual(await appIds(engine, ['Goat', 'GOAT'], 2021, 2022), [4]);
  assert.deepEqual(await appIds(engine, ['Goat Farm'], 2020, 2022), [4]);
});

test('loads the games of a common word a page at a time', async () => {
  const count = PAGE_GAMES * 2 + 5;
  const games = [
    ...Array.from({ length: count }, (_, i): [number, string, string] => [
      i + 1,
      'The Game',
      `${2018 + Math.floor(i / PAGE_GAMES)}-06-01`,
    ]),
    [9000, 'The Goat', '2020-07-01'] satisfies [number, string, string],
  ];
  const { engine: large, loaded } = build(games);
  assert.equal((await large.listGames(['The Game'], [2018, 2019, 2020]).next()).value.appId, 1);
  assert.equal(loaded.length, 1);
  assert.equal((await appIds(large, ['The Game'], 2018, 2020)).length, count);
  assert.equal(loaded.length, 3);
  const { engine: fresh, loaded: freshLoads } = build(games);
  await fresh.listGames(['The Game'], [2018, 2020], true).next();
  assert.deepEqual(
    freshLoads.map((path) => path.split('-')[1]),
    ['0.json', '1.json', '2.json'],
  );
  assert.deepEqual(await appIds(large, ['The Game'], 2020, 2020), [401, 402, 403, 404, 405]);
  assert.deepEqual(await appIds(large, ['The Goat'], 2018, 2020), [9000]);
  assert.match(loaded.at(-1) ?? '', /^names\//);
});

test('tries again after a file fails to load', async () => {
  const { manifest: small } = build([[1, 'Goat', '2020-01-02']]);
  let calls = 0;
  const flaky = new Engine(small, async () => {
    calls++;
    throw new Error('offline');
  });
  await assert.rejects(flaky.search('Goat', options), /offline/);
  await assert.rejects(flaky.search('Goat', options), /offline/);
  assert.equal(calls, 2);
});

test('handles words that are also object properties', async () => {
  const { engine: odd } = build([[1, 'constructor', '2020-01-02']]);
  assert.deepEqual(
    (await odd.search('constructor', { ...options, yearEnd: 2020 })).series[0]?.games,
    [1],
  );
});

test('loads only 1-gram data for a one-word search', async () => {
  const { engine: small, loaded } = build([[1, 'Goat Farm', '2020-01-02']]);
  await small.search('Goat', { ...options, yearEnd: 2020 });
  assert.equal(loaded.length, 1);
  assert.match(loaded[0] ?? '', /^chart\/1\//);
});

test('reports missing and invalid terms without losing the rest', async () => {
  const { series, notices } = await find('Goat, Nope, a b c');
  assert.equal(series.length, 1);
  assert.equal(notices.length, 2);
});
