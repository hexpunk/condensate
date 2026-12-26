import { expect, test } from 'vitest';
import { buildIndex } from '../src/indexer.ts';
import { Engine } from '../web/engine.ts';
import { MANIFEST_PATH, PAGE_GAMES } from '../web/index-format.ts';
import type { Manifest } from '../web/index-format.ts';
import { edgesOf, ngramsOf, tokenize, tokenizePhrases } from '../web/tokenize.ts';

const FIRST_YEAR = 2019;
const LAST_YEAR = 2022;
const NAMES = [
  "Assassin's Creed™",
  'Half-Life 2: Episode Two',
  'E.T. vs S.T.A.L.K.E.R.',
  'Warhammer 40,000: Rogue Trader',
  'Dungeons & Dragons',
  'Cat CAT cat',
  'Cat Cat Cat',
  '东方 Project',
  'constructor __proto__',
  'Papers, Please',
  '!!!',
  // Enough to make "the", "cat" and "game" common words, with files of their own.
  ...Array.from({ length: PAGE_GAMES + 20 }, (_, i) => `The Cat Game ${i % 7}`),
];
const GAMES = NAMES.map((name, i) => ({
  appId: 1000 - i,
  name,
  year: FIRST_YEAR + (i % (LAST_YEAR - FIRST_YEAR + 1)),
}));

const files = buildIndex(
  GAMES.map(({ appId, name, year }) => ({
    appId,
    name,
    release: { steam_release_date: Date.parse(`${year}-06-15T20:00:00Z`) / 1000 },
  })),
  Date.parse('2024-01-01') / 1000,
);
const engine = new Engine(files.get(MANIFEST_PATH) as Manifest, async (path) =>
  JSON.parse(JSON.stringify(files.get(path))),
);
const YEARS = Array.from({ length: LAST_YEAR - FIRST_YEAR + 1 }, (_, i) => FIRST_YEAR + i);

/** The n-grams of every game, worked out without the index. */
const RECOUNT = GAMES.map((game) => ({
  ...game,
  ngrams: [...ngramsOf(tokenizePhrases(game.name)), ...edgesOf(tokenizePhrases(game.name))].map(
    (tokens) => tokens.join(' '),
  ),
}));
const EVERY_NGRAM = [...new Set(RECOUNT.flatMap((game) => game.ngrams))];

const EDGE = /^_START_ | _END_$/;

const search = async (text: string, caseInsensitive: boolean) =>
  (
    await engine.search(text.replace(/^(_START_ )?(.*?)( _END_)?$/, '$1[$2]$3'), {
      yearStart: FIRST_YEAR,
      yearEnd: LAST_YEAR,
      smoothing: 0,
      caseInsensitive,
    })
  ).series[0];

test.each(EVERY_NGRAM)('matches a direct count of "%s"', async (text) => {
  const series = await search(text, false);
  const matches = RECOUNT.filter((game) => game.ngrams.includes(text));
  for (const [i, year] of YEARS.entries()) {
    const names = RECOUNT.filter((game) => game.year === year && game.ngrams.length > 0);
    const ngrams = names.flatMap((game) => game.ngrams);
    const occurrences = ngrams.filter((ngram) => ngram === text).length;
    const sameLength = ngrams.filter(
      (ngram) => !EDGE.test(ngram) && ngram.split(' ').length === text.split(' ').length,
    );
    const total = EDGE.test(text) ? names.length : sameLength.length;
    expect(series?.values[i]).toBeCloseTo(occurrences / total, 12);
    expect(series?.games[i]).toBe(matches.filter((game) => game.year === year).length);
  }
  const listed = await Array.fromAsync(engine.listGames([text], YEARS));
  expect(listed.map((game) => game.appId)).toStrictEqual(
    matches.sort((a, b) => a.year - b.year || a.appId - b.appId).map((game) => game.appId),
  );
});

test.each(['cat', 'the cat', 'e.t', '_start_ cat', '_start_ the cat'])(
  'counts each game once for any case of "%s"',
  async (text) => {
    const series = await search(text.replace('_start_', '_START_'), true);
    const matches = RECOUNT.filter((game) =>
      game.ngrams.some((ngram) => ngram.toLowerCase() === text),
    );
    expect(series?.games).toStrictEqual(
      YEARS.map((year) => matches.filter((game) => game.year === year).length),
    );
  },
);

test('can search for every n-gram by its own text', () => {
  for (const text of EVERY_NGRAM.filter((ngram) => !EDGE.test(ngram))) {
    expect(tokenize(text).join(' ')).toBe(text);
  }
});
