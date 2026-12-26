import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { buildGold } from '../src/gold.ts';
import { buildSilver, releaseDate } from '../src/silver.ts';
import { Engine, smooth } from '../web/engine.ts';
import type { QueryOptions } from '../web/engine.ts';
import { fromGaps } from '../web/gold.ts';

const at = (date: string) => Date.parse(`${date}T20:00:00Z`) / 1000;
const NOW = at('2024-01-01');

function build() {
  const db = new DatabaseSync(':memory:');
  const games: [number, string, string, boolean?][] = [
    [4, 'Goat Farm', '2022-03-01'],
    [1, 'Goat Simulator', '2020-05-01'],
    [2, 'GOAT GOAT', '2020-02-01'],
    [3, 'Farm Simulator', '2021-01-01'],
    [5, 'Goat Unreleased', '2023-01-01', true],
    [6, 'Goat Future', '2030-01-01'],
    [7, '', '2021-01-01'],
  ];
  buildSilver(
    db,
    games.map(([appId, name, date, soon]) => ({
      appId,
      name,
      release: { steam_release_date: at(date), is_coming_soon: soon ?? false },
    })),
    NOW,
  );
  return buildGold(db);
}

const options: QueryOptions = { yearStart: 2020, yearEnd: 2022, smoothing: 0, caseInsensitive: false };
const gold = build();
const engine = new Engine(gold.index);
const find = (content: string, extra: Partial<QueryOptions> = {}) => engine.search(content, { ...options, ...extra });

test('uses the Pacific date and skips unreleased games', () => {
  assert.equal(releaseDate({ steam_release_date: Date.parse('2019-07-27T06:28:00Z') / 1000 }, NOW), '2019-07-26');
  assert.equal(releaseDate({ steam_release_date: NOW + 9 }, NOW), null);
  assert.equal(releaseDate({}, NOW), null);
  assert.deepEqual(gold.index.yearOffsets, [0, 2, 3, 4]);
});

test('charts the share of same-length n-grams', () => {
  assert.deepEqual(find('Goat').series[0]?.values, [1 / 4, 0, 1 / 2]);
  assert.deepEqual(find('Goat Simulator').series[0]?.values, [1 / 2, 0, 0]);
});

test('counts repeats as occurrences but not as extra games', () => {
  const goat = find('GOAT').series[0];
  assert.deepEqual(goat?.values, [2 / 4, 0, 0]);
  assert.deepEqual(goat?.games, [1, 0, 0]);
});

test('sums case variants', () => {
  const all = find('goat', { caseInsensitive: true }).series[0];
  assert.equal(all?.label, 'goat (All)');
  assert.deepEqual(all?.values, [3 / 4, 0, 1 / 2]);
  assert.deepEqual(all?.children.map((child) => child.label), ['GOAT', 'Goat']);
});

test('ranks wildcards within the chosen years', () => {
  const labels = (extra: Partial<QueryOptions>) => find('* Simulator', extra).series[0]?.children.map((c) => c.label);
  assert.deepEqual(labels({}), ['Farm Simulator', 'Goat Simulator']);
  assert.deepEqual(labels({ yearEnd: 2020 }), ['Goat Simulator']);
});

test('combines n-grams', () => {
  assert.deepEqual(find('(Goat + Farm)').series[0]?.values, [1 / 4, 1 / 2, 1]);
  assert.deepEqual(find('(Farm / Goat)').series[0]?.values, [0, null, 1]);
  assert.deepEqual(find('(Goat * 2)').series[0]?.values, [1 / 2, 0, 1]);
});

test('smooths with a window cut off at the edges', () => {
  assert.deepEqual(smooth([3, 6, 9, 0], 1), [4.5, 6, 5, 4.5]);
  assert.deepEqual(smooth([2, null, 4], 1), [2, 3, 4]);
  assert.deepEqual(smooth([1, 2], 0), [1, 2]);
});

test('smooths only with the chosen years', () => {
  assert.deepEqual(find('Goat', { yearStart: 2021, smoothing: 1 }).series[0]?.values, [1 / 4, 1 / 4]);
});

test('lists games in release order', () => {
  const insensitive = { ...options, caseInsensitive: true };
  const appIds = (from: number, to: number) =>
    engine.games('goat', insensitive, from, to).map((number) => gold.games.appIds[number]);
  assert.deepEqual(appIds(2020, 2022), [2, 1, 4]);
  assert.deepEqual(appIds(2021, 2022), [4]);
  assert.equal(fromGaps(gold.games.days)[1], Date.parse('2020-05-01') / 86_400_000);
});

test('reports missing and invalid terms without losing the rest', () => {
  const { series, notices } = find('Goat, Nope, a b c');
  assert.equal(series.length, 1);
  assert.equal(notices.length, 2);
});
