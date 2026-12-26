import { fc, test } from '@fast-check/vitest';
import { expect, vi } from 'vitest';
import { buildIndex } from '../src/indexer.ts';
import { Engine } from '../web/engine.ts';
import type { QueryOptions, Series } from '../web/engine.ts';
import { MANIFEST_PATH } from '../web/index-format.ts';
import type { Manifest } from '../web/index-format.ts';
import { fold, ngramsOf, normalizeQuery, SMILEY, tokenizePhrases } from '../web/tokenize.ts';

/**
 * Searches for made-up names full of unusual characters, checked against counts made directly
 * from the names. Each run builds a real index of the names.
 */

// Each property runs a hundred times, building an index each time, or as many as RUNS says.
const RUNS = Number(process.env['RUNS'] ?? 100);
fc.configureGlobal({ numRuns: RUNS });
vi.setConfig({ testTimeout: 600 * RUNS });

interface Named {
  appId: number;
  name: string;
  year: number;
}

/** Pieces of names, picked for the trouble they can cause. */
const ATOMS = [
  ...['Goat', 'goat', 'GOAT', 'Farm', 'Simulator', 'The', 'of', 'a'],
  ...["Don't", 'Assassin’s', "Rock'n'Roll", "'Tis", 'O’Brien'],
  ...['2', '40,000', '2.0', 'v2.0', '3:33', '1,000,000', '2½', '½', '007', '١٢'],
  ...['S.T.A.L.K.E.R', 'U.S.', 'Half-Life', 'X-Men', 'Cave Story+', 'C++', 'C#', 'F#'],
  ...['Pokémon', 'Poke\u0301mon', 'Ærø', 'İstanbul', 'straße', 'ǅemal', 'ＧＯＡＴ', 'ﬁre'],
  ...['東京', '神々の', 'ゲーム', 'ภาษาไทย', '한국어', 'Ελληνικά', 'Ўзбек'],
  ...['❤️', '🎮', '1️⃣', '™', 'Goat™', '®', '...', '!!', '?', '&', '@home'],
  ...['Re:Legend', 'Re;Birth', ':)', '<3', ';-P', 'Gal*Gun', 'M*A*S*H', 'snake_case'],
  ...['$100', '#1', '50%', '+1', '-1', 'Mr.', 'A.I.', 'e.g.', '(Beta)', '[VR]'],
];

const SEPARATORS = [' ', ' ', ' ', '  ', ' - ', '-', ': ', ' / ', '/', '; ', ' | ', ' ~ ', ' & '];
const MORE_SEPARATORS = [...SEPARATORS, ' (', ') ', ', ', '.', ' — ', '・', '\t', '\u3000'];

const atom = fc.constantFrom(...ATOMS);

const name = fc
  .tuple(atom, fc.array(fc.tuple(fc.constantFrom(...MORE_SEPARATORS), atom), { maxLength: 4 }))
  .map(([first, rest]) => first + rest.map(([separator, word]) => separator + word).join(''));

const world = fc
  .array(fc.record({ name, year: fc.integer({ min: 2010, max: 2014 }) }), {
    minLength: 1,
    maxLength: 15,
  })
  .map((games): Named[] => games.map((game, i) => ({ appId: i + 1, ...game })));

function build(games: Named[]) {
  const files = buildIndex(
    games.map(({ appId, name, year }) => ({
      appId,
      name,
      release: { steam_release_date: Date.parse(`${year}-06-01T12:00:00Z`) / 1000 },
    })),
    Date.parse('2020-01-01T00:00:00Z') / 1000,
  );
  const manifest = files.get(MANIFEST_PATH) as Manifest;
  const engine = new Engine(manifest, async (path) => {
    const file = files.get(path);
    if (file === undefined) {
      throw new Error(`${path} doesn't exist`);
    }
    return structuredClone(file);
  });
  const options = (caseInsensitive: boolean, smoothing = 0): QueryOptions => ({
    yearStart: engine.firstYear,
    yearEnd: engine.lastYear,
    smoothing,
    caseInsensitive,
  });
  const years = Array.from(
    { length: engine.lastYear - engine.firstYear + 1 },
    (_, i) => engine.firstYear + i,
  );
  return { engine, options, years };
}

/** The tokens of every n-gram of a name, edges included. */
const ngramsOfName = (text: string) => ngramsOf(tokenizePhrases(text));

const same = (a: string[], b: string[], caseInsensitive: boolean) =>
  a.length === b.length &&
  a.every((token, i) => (caseInsensitive ? fold(token) === fold(b[i]!) : token === b[i]));

/** The games with this n-gram in their names, counted directly from the names. */
function gamesWith(games: Named[], tokens: string[], caseInsensitive: boolean): Named[] {
  return games.filter((game) =>
    ngramsOfName(game.name).some((ngram) => same(ngram, tokens, caseInsensitive)),
  );
}

function perYear(games: Named[], years: number[]): number[] {
  return years.map((year) => games.filter((game) => game.year === year).length);
}

async function listed(engine: Engine, series: Series, years: number[]): Promise<number[]> {
  const games = await Array.fromAsync(engine.listGames(series.texts, years));
  return games.map((game) => game.appId).sort((a, b) => a - b);
}

const isError = (notice: string) => notice.startsWith('Couldn’t search');
const isIgnored = (notice: string) => notice.startsWith('Names are indexed without');

/** Each distinct n-gram of the names, written as words. */
function typedNgrams(games: Named[]): { tokens: string[]; query: string }[] {
  const texts = new Map(
    games.flatMap((game) => ngramsOfName(game.name)).map((tokens) => [tokens.join(' '), tokens]),
  );
  return [...texts].map(([query, tokens]) => ({ tokens, query }));
}

/** Another way to type the same thing: other spaces, decomposed accents or full-width letters. */
const retype = fc.constantFrom<[string, (text: string) => string]>(
  ['as typed', (text) => text],
  ['with other spaces', (text) => text.replace(/ /g, () => '\u3000')],
  ['with more spaces', (text) => text.replace(/ /g, '  \t ')],
  ['decomposed', (text) => text.normalize('NFD')],
  [
    'in full-width letters',
    (text) => text.replace(/[!-~]/g, (char) => String.fromCodePoint(char.codePointAt(0)! + 0xfee0)),
  ],
);

test.prop([world, fc.boolean(), retype])(
  'every n-gram of a name, typed as words, finds exactly the games with it',
  async (games, caseInsensitive, [, transform]) => {
    const { engine, options, years } = build(games);
    for (const { tokens, query } of typedNgrams(games)) {
      const typed = transform(query);
      const result = await engine.search(typed, options(caseInsensitive));
      const expected = gamesWith(games, tokens, caseInsensitive);
      expect(result.notices, typed).toStrictEqual([]);
      expect(result.series, typed).toHaveLength(1);
      const series = result.series[0]!;
      expect(series.games, typed).toStrictEqual(perYear(expected, years));
      expect(await listed(engine, series, years), typed).toStrictEqual(
        expected.map((game) => game.appId),
      );
    }
  },
);

test.prop([world, fc.boolean()])(
  'searching in other capitals finds the same games when case-insensitive',
  async (games, upper) => {
    const { engine, options, years } = build(games);
    for (const { tokens, query } of typedNgrams(games)) {
      const typed = upper ? query.toUpperCase() : query.toLowerCase();
      // Some letters become others, as ß becomes SS.
      if (fold(typed) !== fold(query)) {
        continue;
      }
      const result = await engine.search(typed, options(true));
      expect(result.notices, typed).toStrictEqual([]);
      expect(result.series[0]?.games, typed).toStrictEqual(
        perYear(gamesWith(games, tokens, true), years),
      );
    }
  },
);

/** Any piece of a name, cut anywhere, even inside a word. */
const cut = fc.record({ game: fc.nat(), from: fc.nat(), to: fc.nat() });

test.prop([world, fc.array(cut, { minLength: 1, maxLength: 20 }), fc.boolean()])(
  'a piece of a name pasted in brackets searches its words, or says why it can’t',
  async (games, cuts, caseInsensitive) => {
    const { engine, options, years } = build(games);
    for (const { game, from, to } of cuts) {
      const chars = [...games[game % games.length]!.name];
      const start = from % chars.length;
      const piece = chars.slice(start, start + 1 + (to % (chars.length - start))).join('');
      const query = `[${piece}]`;
      const result = await engine.search(query, options(caseInsensitive));
      const phrases = tokenizePhrases(piece);
      const tokens = phrases.flat();
      // Brackets hold text, so a ] ends them. Some pieces are only spaces.
      if (piece.includes(']') || (piece.trim() === '' && result.notices.length === 0)) {
        continue;
      }
      if (phrases.length !== 1 || tokens.length > 2) {
        expect(result.notices, query).toStrictEqual([expect.stringMatching(/^Couldn’t search/)]);
        expect(result.series, query).toStrictEqual([]);
        continue;
      }
      const expected = gamesWith(games, tokens, caseInsensitive);
      const notices = result.notices.filter((notice) => !isIgnored(notice));
      if (expected.length === 0) {
        expect(notices, query).toStrictEqual([expect.stringMatching(/^No game names contain/)]);
        expect(result.series, query).toStrictEqual([]);
        continue;
      }
      expect(notices, query).toStrictEqual([]);
      expect(result.series, query).toHaveLength(1);
      expect(result.series[0]!.games, query).toStrictEqual(perYear(expected, years));
    }
  },
);

test.prop([world, fc.array(cut, { minLength: 1, maxLength: 20 }), fc.boolean()])(
  'without operators in it, a piece of a name searches the same with or without brackets',
  async (games, cuts, caseInsensitive) => {
    const { engine, options } = build(games);
    const summary = ({ series, notices }: { series: Series[]; notices: string[] }) => ({
      series: series.map(({ games, values, texts }) => ({ games, values, texts })),
      errors: notices.filter(isError).length,
      notices: notices.length,
    });
    for (const { game, from, to } of cuts) {
      const chars = [...games[game % games.length]!.name];
      const start = from % chars.length;
      const piece = chars.slice(start, start + 1 + (to % (chars.length - start))).join('');
      // Operators need a space on each side, and a wildcard is a * that isn't between letters or
      // digits. An empty search has nothing to explain, but empty brackets do.
      const text = normalizeQuery(piece);
      if (
        /[()[\],]|(?:^|\s)[-+/*](?:\s|$)|(?<![\p{L}\p{N}])\*|\*(?![\p{L}\p{N}])/u.test(text) ||
        text.trim() === ''
      ) {
        continue;
      }
      const bare = await engine.search(piece, options(caseInsensitive));
      const bracketed = await engine.search(`[${piece}]`, options(caseInsensitive));
      expect(summary(bare), piece).toStrictEqual(summary(bracketed));
    }
  },
);

type Tree =
  | { type: 'leaf'; index: number; brackets: boolean }
  | { type: 'binary'; op: '+' | '-' | '/'; left: Tree; right: Tree }
  | { type: 'scale'; left: Tree; factor: string };

const tree = fc.letrec<{ tree: Tree }>((tie) => ({
  tree: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    fc.record({ type: fc.constant('leaf'), index: fc.nat(), brackets: fc.boolean() }),
    fc.record({
      type: fc.constant('binary'),
      op: fc.constantFrom('+', '-', '/'),
      left: tie('tree'),
      right: tie('tree'),
    }),
    fc.record({
      type: fc.constant('scale'),
      left: tie('tree'),
      factor: fc.constantFrom('2', '10', '0.5', '.25', '1,000', '0', '3.0'),
    }),
  ),
})).tree;

/** Spaces where they're optional, and at least one where + and - need them. */
const spacing = fc.array(fc.constantFrom('', ' ', '  ', '\t'), { minLength: 64, maxLength: 64 });

/**
 * Writes a tree out as a search, with as few parentheses as it needs and sometimes more. Operators
 * need a space on each side, or "a+b" is text.
 */
function write(node: Tree, leaves: string[], gaps: string[], extra: boolean[]): string {
  let n = 0;
  const gap = () => gaps[n++ % gaps.length]!;
  const needed = () => gap() || ' ';
  const level = (t: Tree) =>
    t.type === 'leaf' ? 3 : t.type === 'binary' && (t.op === '+' || t.op === '-') ? 1 : 2;
  const go = (t: Tree, parent: number, right: boolean): string => {
    let text: string;
    if (t.type === 'leaf') {
      const leaf = leaves[t.index % leaves.length]!;
      // A smiley touching a parenthesis isn't one, so smileys go in brackets.
      text = t.brackets || leaf.split(' ').some((token) => SMILEY.test(token)) ? `[${leaf}]` : leaf;
    } else if (t.type === 'scale') {
      text = `${go(t.left, 2, false)}${needed()}*${needed()}${t.factor}`;
    } else {
      text = `${go(t.left, level(t), false)}${needed()}${t.op}${needed()}${go(t.right, level(t), true)}`;
    }
    const wrap = level(t) < parent || (right && level(t) === parent) || extra[n % extra.length];
    return wrap ? `(${gap()}${text}${gap()})` : text;
  };
  return go(node, 0, false);
}

function evaluate(node: Tree, leaves: (number | null)[][]): (number | null)[] {
  if (node.type === 'leaf') {
    return leaves[node.index % leaves.length]!;
  }
  const left = evaluate(node.left, leaves);
  if (node.type === 'scale') {
    const factor = Number(node.factor.replace(/,/g, ''));
    return left.map((value) => (value === null ? null : value * factor));
  }
  const right = evaluate(node.right, leaves);
  return left.map((a, i) => {
    const b = right[i] ?? null;
    if (a === null || b === null) {
      return null;
    }
    if (node.op === '+') {
      return a + b;
    }
    if (node.op === '-') {
      return a - b;
    }
    return b === 0 ? null : a / b;
  });
}

const close = (actual: (number | null)[], expected: (number | null)[]) =>
  actual.length === expected.length &&
  actual.every((value, i) => {
    const want = expected[i] ?? null;
    return value === null || want === null
      ? value === want
      : Math.abs(value - want) <= 1e-9 * Math.max(1, Math.abs(want));
  });

test.prop([
  world,
  fc.array(tree, { minLength: 1, maxLength: 4 }),
  spacing,
  fc.array(fc.boolean(), { minLength: 1, maxLength: 8 }),
  fc.boolean(),
  fc.integer({ min: 0, max: 3 }),
])(
  'expressions combine the values of their phrases, however they are spaced',
  async (games, trees, gaps, extra, caseInsensitive, smoothing) => {
    const { engine, options } = build(games);
    const settings = options(caseInsensitive, smoothing);
    // Each phrase alone. That they find the right games is checked above.
    const found = await Promise.all(
      typedNgrams(games).map(async ({ query }) => ({
        query,
        values: (await engine.search(`[${query}]`, settings)).series[0]?.values,
      })),
    );
    const usable = found.filter((leaf) => leaf.values !== undefined);
    fc.pre(usable.length > 0);
    const leaves = usable.map((leaf) => leaf.query);
    const values = usable.map((leaf) => leaf.values!);
    const queries = trees.map((t) => write(t, leaves, gaps, extra));
    for (const [i, query] of queries.entries()) {
      const result = await engine.search(query, settings);
      expect(result.notices, query).toStrictEqual([]);
      expect(result.series, query).toHaveLength(1);
      const expected = evaluate(trees[i]!, values);
      expect(
        close(result.series[0]!.values, expected),
        `${query}: ${result.series[0]!.values} ≠ ${expected}`,
      ).toBe(true);
    }
    // Several at once, separated by commas, are each searched the same as alone.
    // Terms that are the same but for spaces, or capitals when case-insensitive, are searched once.
    const key = (query: string) => {
      const spaced = query.trim().replace(/\s+/g, ' ');
      return caseInsensitive ? fold(spaced) : spaced;
    };
    const distinct = [...new Map(queries.map((query) => [key(query), query])).values()];
    const together = await engine.search(queries.join(', '), settings);
    const alone = await Promise.all(distinct.map((query) => engine.search(query, settings)));
    expect(together.series.map((line) => line.values)).toStrictEqual(
      alone.flatMap((result) => result.series.map((line) => line.values)),
    );
  },
);

/** Bits of syntax, words and anything at all, in any order. */
const soup = fc
  .array(
    fc.oneof(
      fc.constantFrom(
        ...['(', ')', '[', ']', '+', '-', '/', '*', ',', ' , ', '_INF', '_inf', '_START_', '_END_'],
        ...['_START', 'END_', '_NOUN', '_VERB_', '*', '* *', '1e400', '9'.repeat(400), '0', '.5'],
        ...['  ', '\t', '\n', '\u200B', '\u0301', '\uFE0F', '\uD800', '\0', '"', "'", '’', '´'],
      ),
      atom,
      fc.constantFrom(...SEPARATORS),
      fc.string({ unit: 'grapheme', maxLength: 4 }),
      fc.string({ unit: 'binary', maxLength: 4 }),
    ),
    { maxLength: 30 },
  )
  .map((parts) => parts.join(''));

test.prop([world, soup, fc.boolean(), fc.integer({ min: 0, max: 50 })])(
  'any search at all finishes quickly with lines that can be drawn, or explains itself',
  async (games, content, caseInsensitive, smoothing) => {
    const { engine, options, years } = build(games);
    const settings = options(caseInsensitive, smoothing);
    const started = performance.now();
    const { series, notices } = await engine.search(content, settings);
    expect(performance.now() - started, content).toBeLessThan(1000);
    for (const notice of notices) {
      expect(notice.trim(), content).not.toBe('');
    }
    const check = async (line: Series) => {
      expect(line.label.trim(), content).not.toBe('');
      expect(line.values, content).toHaveLength(years.length);
      expect(line.games, content).toHaveLength(years.length);
      for (const value of line.values) {
        expect(value === null || Number.isFinite(value), `${content}: ${line.values}`).toBe(true);
      }
      for (const count of line.games) {
        expect(Number.isInteger(count) && count >= 0, content).toBe(true);
      }
      await listed(engine, line, years);
      for (const child of line.children) {
        await check(child);
      }
    };
    for (const line of series) {
      await check(line);
    }
  },
);
