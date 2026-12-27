import { expect, test, vi } from 'vitest';
import { Engine, smooth } from '../web/engine.ts';
import type { QueryOptions } from '../web/engine.ts';
import { COMMON_PATH, packDates, PAGE_GAMES } from '../web/index-format.ts';
import type { Manifest, NameBlock } from '../web/index-format.ts';
import { at, engineFor, listedIds, yearsBetween } from './build.ts';

const NOW = at('2024-01-01');

type GameRow = [appId: number, name: string, date: string, soon?: boolean];

/** Builds an engine, and records which files it loads, besides the list of common words. */
const build = (games: GameRow[]) =>
  engineFor(
    games.map(([appId, name, date, soon]) => ({ appId, name, date, soon })),
    NOW,
  );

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
const find = (content: string, extra: Partial<QueryOptions> = {}, from = engine) =>
  from.search(content, { ...options, ...extra });
const first = async (content: string, extra: Partial<QueryOptions> = {}, from = engine) =>
  (await find(content, extra, from)).series[0];
/** The labels of the lines a search splits into. */
const labels = async (...search: Parameters<typeof first>) =>
  (await first(...search))?.children.map((child) => child.label);

async function appIds(
  from: Engine,
  texts: string[],
  start: number,
  end: number,
): Promise<number[]> {
  return listedIds(from, texts, yearsBetween(start, end));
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
  expect((await first('cat', { caseInsensitive: true }, mixed))?.games).toStrictEqual([1]);
});

test('ranks wildcards within the chosen years', async () => {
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

test('breaks wildcard ties by the count over all years', async () => {
  const { engine: tied } = build([
    [1, 'Goat Farm', '2020-01-02'],
    [2, 'Goat Simulator', '2020-01-03'],
    [3, 'Goat Simulator', '2021-01-02'],
  ]);
  expect(await labels('Goat *', { yearEnd: 2020 }, tied)).toStrictEqual([
    'Goat Simulator',
    'Goat Farm',
  ]);
});

test('counts only the top ten of a wildcard', async () => {
  const { engine: many } = build(
    [...'LKJIHGFEDCBA'].map((letter, i): GameRow => [i + 1, `Goat ${letter}`, '2020-01-02']),
  );
  const goats = await first('Goat *', {}, many);
  expect(goats?.children.map((child) => child.label)).toStrictEqual(
    [...'ABCDEFGHIJ'].map((letter) => `Goat ${letter}`),
  );
  expect(goats?.games).toStrictEqual([10]);
  expect(goats?.gamesExact).toBe(false);
});

test('counts every capitalization but splits into the ten most common', async () => {
  const spellings = [
    'CATS',
    'CATs',
    'CAtS',
    'CAts',
    'CaTS',
    'CaTs',
    'CatS',
    'Cats',
    'cATS',
    'cATs',
  ];
  const { engine: many } = build(
    [...spellings, 'cats', 'cats', 'catS'].map((name, i): GameRow => [i + 1, name, '2020-01-02']),
  );
  const cats = await first('Cats', { caseInsensitive: true }, many);
  expect(cats?.games).toStrictEqual([13]);
  expect(cats?.children.map((child) => child.label)).toStrictEqual([
    'cats',
    ...spellings.slice(0, 9),
  ]);
});

test('names a word with one capitalization by its real spelling', async () => {
  expect(await first('simulator', { caseInsensitive: true })).toMatchObject({
    label: 'Simulator',
    type: 'ngram',
    children: [],
  });
});

test('merges capitalizations in case-insensitive wildcards', async () => {
  const { engine: mixed } = build([
    [1, 'Goat Simulator', '2020-01-02'],
    [2, 'Goat Simulator', '2020-01-03'],
    [3, 'GOAT SIMULATOR goat simulator', '2020-01-04'],
    [4, 'Farm simulator', '2020-01-05'],
  ]);
  expect(await labels('* simulator', {}, mixed)).toStrictEqual([
    'Farm simulator',
    'goat simulator',
  ]);
  const [goat, farm] =
    (await first('* simulator', { caseInsensitive: true }, mixed))?.children ?? [];
  expect(goat?.label).toBe('Goat Simulator');
  expect(goat?.games).toStrictEqual([3]);
  expect(await appIds(mixed, goat?.texts ?? [], 2020, 2020)).toStrictEqual([1, 2, 3]);
  expect(farm?.label).toBe('Farm simulator');
  expect(await labels('*', { caseInsensitive: true }, mixed)).toStrictEqual([
    'Simulator',
    'Goat',
    'Farm',
  ]);
});

const { engine: anyCase } = build([
  [1, 'Goat Farm', '2020-01-02'],
  [2, 'GOATS FARM', '2020-01-03'],
  [3, 'goats farm goat', '2020-01-04'],
  [4, 'Dog', '2020-01-05'],
]);

test.each([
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
])('ignores case in "%s"', async (content, count) => {
  const upper = content.replace(/goats?|dog|farm/gi, (word) => word.toUpperCase());
  for (const spelling of [content, upper]) {
    const series = await first(spelling, { caseInsensitive: true }, anyCase);
    expect(series?.games, spelling).toStrictEqual([count]);
  }
});

test('respects case unless told otherwise', async () => {
  expect((await first('goat', {}, anyCase))?.games).toStrictEqual([1]);
});

test('merges the capitalizations of each inflection', async () => {
  const inflected = await first('goat_INF', { caseInsensitive: true }, anyCase);
  expect(inflected?.children.map((child) => child.texts)).toStrictEqual([
    ['GOATS', 'goats'],
    ['Goat', 'goat'],
  ]);
});

test('finds the base form of an inflected word among the names', async () => {
  const { engine: crafts } = build([
    [1, 'Craft', '2020-01-02'],
    [2, 'Crafting', '2020-01-03'],
  ]);
  expect(await labels('Crafting_INF', {}, crafts)).toStrictEqual(['Craft', 'Crafting']);
});

test('searches the start and end of names, as a share of names', async () => {
  expect((await first('_START_ Goat'))?.values).toStrictEqual([1 / 2, 0, 1]);
  expect((await first('Simulator _END_'))?.values).toStrictEqual([1 / 2, 1, 0]);
  expect(await first('Goat _END_')).toBeUndefined();
  expect(await labels('_START_ *', { caseInsensitive: true })).toStrictEqual([
    '_START_ Goat',
    '_START_ Farm',
  ]);
  expect(await labels('* _END_')).toStrictEqual(['Simulator _END_', 'Farm _END_', 'GOAT _END_']);
  expect(await appIds(engine, ['Farm _END_', '_START_ Farm'], 2020, 2022)).toStrictEqual([3, 4]);
  expect((await first('_START_ Goat Farm'))?.values).toStrictEqual([0, 0, 1]);
  expect(await labels('_START_ * Simulator')).toStrictEqual([
    '_START_ Farm Simulator',
    '_START_ Goat Simulator',
  ]);
  expect((await first('* * _END_', { yearEnd: 2021 }))?.games).toStrictEqual([2, 1]);
  expect(await appIds(engine, ['Goat Simulator _END_'], 2020, 2022)).toStrictEqual([1]);
});

test.each([
  ['(Goat + Farm)', [1 / 4, 1 / 2, 1]],
  ['(Goat - Farm)', [1 / 4, -1 / 2, 0]],
  ['(Farm / Goat)', [0, null, 1]],
  ['(Farm / Goat + Goat)', [1 / 4, null, 3 / 2]],
  ['(Goat * 2)', [1 / 2, 0, 1]],
])('calculates "%s"', async (content, values) => {
  expect((await first(content))?.values).toStrictEqual(values);
});

test('says when a total may count a game twice', async () => {
  const both = await first('(Goat + Farm)');
  expect(both?.games).toStrictEqual([1, 1, 2]);
  expect(both?.gamesExact).toBe(false);
  expect(await appIds(engine, both?.texts ?? [], 2020, 2022)).toStrictEqual([1, 3, 4]);
  expect((await first('(Goat / Goat)'))?.gamesExact).toBe(true);
});

test.each([
  [[3, 6, 9, 0], 1, [4.5, 6, 5, 4.5]],
  [[2, null, 4], 1, [2, 3, 4]],
])('smooths %j by %i, cutting off the window at the edges', (values, smoothing, expected) => {
  expect(smooth(values, smoothing)).toStrictEqual(expected);
});

test('smooths only with the chosen years', async () => {
  expect((await first('Simulator', { yearStart: 2022, smoothing: 1 }))?.values).toStrictEqual([0]);
});

test('smooths and clips each line of a split search', async () => {
  const split = await first('* Simulator', { yearStart: 2021, smoothing: 1 });
  expect(split?.children).toMatchObject([
    { label: 'Farm Simulator', values: [1 / 2, 1 / 2], games: [1, 0] },
  ]);
});

test('leaves a gap for a year without games', async () => {
  const { engine: gappy } = build([
    [1, 'Goat', '2018-01-02'],
    [2, 'Goat Farm', '2020-01-02'],
  ]);
  const goat = await first('Goat', { yearStart: 2018, yearEnd: 2020 }, gappy);
  expect(goat?.values).toStrictEqual([1, null, 1 / 2]);
});

test('lists games in release order', async () => {
  expect(await appIds(engine, ['Goat', 'GOAT'], 2020, 2022)).toStrictEqual([2, 1, 4]);
  expect(await appIds(engine, ['Goat', 'GOAT'], 2021, 2022)).toStrictEqual([4]);
  expect(await appIds(engine, ['Goat Farm'], 2020, 2022)).toStrictEqual([4]);
});

test('lists games released on the same day by app id', async () => {
  const { engine: sameDay } = build([
    [9, 'Goat', '2020-01-02'],
    [3, 'Farm', '2020-01-02'],
    [5, 'Goat', '2020-01-02'],
  ]);
  expect(await appIds(sameDay, ['Goat', 'Farm'], 2020, 2020)).toStrictEqual([3, 5, 9]);
});

test('uses the stored words of a name when there are some', async () => {
  // Browsers may split Japanese differently from the indexer. Here, the two can't agree.
  const names: NameBlock = {
    appIds: [1],
    names: ['東京'],
    days: packDates(['2020-01-02']),
    phrases: { 0: [['Edo']] },
  };
  const { manifest: small } = build([[1, '東京', '2020-01-02']]);
  const stored = new Engine(small, async (path) => (path === COMMON_PATH ? [] : names));
  expect(await appIds(stored, ['Edo'], 2020, 2020)).toStrictEqual([1]);
  expect(await appIds(stored, ['東京'], 2020, 2020)).toStrictEqual([]);
});

test.each([
  ['ビタミンガール', {}, ['ビタミンガール', ['ビタミン ガール']]],
  // In other capitals, when they're ignored.
  ['rpgビタミン', { caseInsensitive: true }, ['RPG ビタミン', ['RPG ビタミン']]],
])(
  "splits %s as the indexer did, whatever the browser's segmenter does",
  async (term, options, line) => {
    const { engine: japanese } = build([
      [1, 'ビタミンガール Online', '2020-01-02'],
      [2, 'RPGビタミン', '2020-01-02'],
    ]);
    // Firefox keeps these runs as one word, though Node splits them, so pretend to be Firefox.
    const segment = vi
      .spyOn(Intl.Segmenter.prototype, 'segment')
      .mockImplementation(
        (input) =>
          [{ segment: input, index: 0, input, isWordLike: true }] as unknown as Intl.Segments,
      );
    try {
      const { series } = await find(term, options, japanese);
      expect(series.map(({ label, texts }) => [label, texts])).toStrictEqual([line]);
    } finally {
      segment.mockRestore();
    }
  },
);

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
  const { engine: early, loaded: earlyLoads } = build(games);
  expect(await appIds(early, ['The Game'], 2018, 2018)).toHaveLength(PAGE_GAMES);
  expect(earlyLoads).toHaveLength(1);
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

const notFound: [string, Partial<QueryOptions>, string][] = [
  ['Nope', {}, 'No game names contain “Nope” with that capitalization.'],
  ['_START_ [40,000]', {}, 'No game names contain “_START_ [40,000]”.'],
  ['9999_INF_END_', {}, 'No game names contain “9999_INF_END_”.'],
  ['_START_9999_INF', {}, 'No game names contain “_START_9999_INF”.'],
  [
    'Simulator *',
    { caseInsensitive: true },
    'No game name from 2020–2022 has a word right after “Simulator”.',
  ],
  [
    '* Simulator',
    { yearStart: 2022 },
    'No game name from 2022 has a word right before “Simulator” with that capitalization.',
  ],
  ['[40,000] *', {}, 'No game name from 2020–2022 has a word right after “40,000”.'],
  [
    '_START_ Nope *',
    {},
    'No game name from 2020–2022 matches “_START_ Nope *” with that capitalization.',
  ],
];

test.each(notFound)('explains why "%s" found nothing', async (content, extra, message) => {
  expect((await find(content, extra)).notices).toStrictEqual([message]);
});

test.each([
  ['Goat++', ['Names are indexed without “+”, so “Goat++” is searched without it.']],
  ['[Goat/]', ['Names are indexed without “/”, so “[Goat/]” is searched without it.']],
  [
    '[Goat (+/)]',
    ['Names are indexed without “(”, “+”, “/”, or “)”, so “[Goat (+/)]” is searched without them.'],
  ],
  [
    '([Goat+] + Farm)',
    ['Names are indexed without “+”, so “([Goat+] + Farm)” is searched without it.'],
  ],
  ['Goat + Farm', []],
  ['[:)]', ['No game names contain “[:)]”.']],
])('says which symbols "%s" is searched without', async (content, messages) => {
  expect((await find(content)).notices).toStrictEqual(messages);
});

test.each([
  ['(Goat - Gaot)', ['No game names contain “Gaot” with that capitalization.']],
  [
    '(Gaot + Fram)',
    [
      'No game names contain “Gaot” with that capitalization.',
      'No game names contain “Fram” with that capitalization.',
    ],
  ],
  ['(Goat / (Gaot + Gaot))', ['No game names contain “Gaot” with that capitalization.']],
  [
    '((* Nope) * 2 + Goat)',
    ['No game name from 2020–2022 has a word right before “Nope” with that capitalization.'],
  ],
])('names each part of "%s" that found nothing', async (content, messages) => {
  expect((await find(content)).notices).toStrictEqual(messages);
});

test('draws a term typed twice once', async () => {
  const { series } = await find('Goat, Farm,  Goat ,Goat');
  expect(series.map((item) => item.label)).toStrictEqual(['Goat', 'Farm']);
});

test('draws terms that differ only in capitalization once when case-insensitive', async () => {
  const { series } = await find('Goat, goat, GOAT', { caseInsensitive: true });
  expect(series).toHaveLength(1);
  expect((await find('Goat, GOAT')).series).toHaveLength(2);
});

test('counts repeats once toward the twelve terms', async () => {
  const terms = Array.from({ length: 12 }, (_, i) => `(Goat * ${i + 1})`);
  const { series, notices } = await find([...terms, ...terms].join());
  expect(series).toHaveLength(12);
  expect(notices).toStrictEqual([]);
});

test('reports missing and invalid terms without losing the rest', async () => {
  const { series, notices } = await find('Goat, Nope, a b c');
  expect(series).toHaveLength(1);
  expect(notices).toHaveLength(2);
});

test('searches for twelve terms at most', async () => {
  const terms = Array.from({ length: 13 }, (_, i) => `(Goat * ${i + 1})`);
  const { series, notices } = await find(terms.join());
  expect(series.map((item) => item.label)).toStrictEqual(terms.slice(0, 12));
  expect(notices).toStrictEqual(['Only the first 12 phrases are shown.']);
});

test('a wildcard finds nothing, without failing, when no name has that many words', async () => {
  const { engine: short } = build([[1, 'Goat', '2020-01-01']]);
  const { series, notices } = await short.search('* *, _START_ * *, * * _END_', {
    ...options,
    yearStart: 2020,
    yearEnd: 2020,
  });
  expect(series).toStrictEqual([]);
  expect(notices).toHaveLength(3);
});
