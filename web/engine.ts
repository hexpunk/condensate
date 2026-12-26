import { fromGaps, shardOf, TOP_REPLACEMENTS } from './gold.ts';
import type { ChartShard, Manifest, NameBlock, YearCounts } from './gold.ts';
import { inflections } from './inflect.ts';
import { parseTerm, QueryError, splitQuery } from './parse.ts';
import type { Expr } from './parse.ts';
import { fold, ngramsOf, tokenizePhrases } from './tokenize.ts';

export const MAX_TERMS = 12;
export const MAX_SMOOTHING = 50;
const MS_PER_DAY = 86_400_000;

export interface QueryOptions {
  yearStart: number;
  yearEnd: number;
  smoothing: number;
  caseInsensitive: boolean;
}

export interface Series {
  label: string;
  /** Unique among the results of a search, or among its parent's children. */
  term: string;
  type: 'ngram' | 'wildcard' | 'inflection' | 'case-insensitive' | 'composition';
  /** Smoothed share of all same-length n-grams per year, as a fraction. Null where undefined. */
  values: (number | null)[];
  /** Unsmoothed number of games per year. */
  games: number[];
  /** When false, a game matching several parts is counted more than once in `games`. */
  gamesExact: boolean;
  /** The exact n-grams behind the series, for listGames. */
  texts: string[];
  children: Series[];
}

export interface Game {
  appId: number;
  name: string;
  /** YYYY-MM-DD */
  releaseDate: string;
}

/** Fetches a gold file by its path. */
export type Loader = (path: string) => Promise<unknown>;

/** Counts for every year of the data. */
interface Counts {
  occurrences: number[];
  games: number[];
}

interface Ngram extends Counts {
  text: string;
}

/** N-grams of one length, charted as their sum. */
interface Group extends Counts {
  n: number;
  gamesExact: boolean;
  ngrams: Ngram[];
}

type Leaf = Expr & { type: 'ngram' | 'wildcard' };

/** Centred moving average. Years beyond the ends, or with no data, are left out of the average. */
export function smooth(values: (number | null)[], smoothing: number): (number | null)[] {
  return values.map((_, i) => {
    let sum = 0;
    let count = 0;
    for (const value of values.slice(Math.max(0, i - smoothing), i + smoothing + 1)) {
      if (value !== null) {
        sum += value;
        count++;
      }
    }
    return count === 0 ? null : sum / count;
  });
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function byFrequency(a: Ngram, b: Ngram): number {
  return sum(b.occurrences) - sum(a.occurrences) || (a.text < b.text ? -1 : 1);
}

/** Unpacks chart data as it is looked up. */
class ChartTable {
  private readonly shard: ChartShard;
  private readonly years: number;
  private readonly byText: Map<string, YearCounts>;
  private readonly byFolded: Map<string, string[]>;

  constructor(shard: ChartShard, years: number) {
    this.shard = shard;
    this.years = years;
    this.byText = new Map(shard.ngrams);
    this.byFolded = Map.groupBy(this.byText.keys(), fold);
  }

  private unpack(pairs: YearCounts): number[] {
    const counts = Array.from({ length: this.years }, () => 0);
    for (let i = 0; i < pairs.length; i += 2) {
      counts[pairs[i] ?? 0] = pairs[i + 1] ?? 0;
    }
    return counts;
  }

  /** Turns occurrences into games, given the repeats recorded for the text. */
  private withoutRepeats(
    occurrences: number[],
    repeats: Record<string, YearCounts>,
    text: string,
  ): number[] {
    // Object.hasOwn, because game names contain words like "constructor".
    const extra = this.unpack(Object.hasOwn(repeats, text) ? (repeats[text] ?? []) : []);
    return occurrences.map((count, year) => count - (extra[year] ?? 0));
  }

  exact(text: string): Ngram[] {
    const pairs = this.byText.get(text);
    if (!pairs) {
      return [];
    }
    const occurrences = this.unpack(pairs);
    return [
      { text, occurrences, games: this.withoutRepeats(occurrences, this.shard.repeats, text) },
    ];
  }

  /** Every capitalization, most common first. */
  variants(text: string): Ngram[] {
    return (this.byFolded.get(fold(text)) ?? [])
      .flatMap((variant) => this.exact(variant))
      .sort(byFrequency);
  }

  /** The number of games containing any capitalization, given the sum of their occurrences. */
  variantGames(text: string, occurrences: number[]): number[] {
    return this.withoutRepeats(occurrences, this.shard.foldedRepeats, fold(text));
  }

  matching(test: (tokens: string[]) => boolean): Ngram[] {
    return [...this.byText.keys()]
      .filter((text) => test(text.split(' ')))
      .flatMap((text) => this.exact(text));
  }
}

export class Engine {
  readonly firstYear: number;
  readonly lastYear: number;
  private readonly load: Loader;
  private readonly years: number;
  private readonly totals: number[][];
  private readonly top: ChartTable;
  /** Common words by folded text, with the position that names their files. */
  private readonly common: Map<string, { position: number; games: number; pageYears: number[] }>;
  private readonly cache = new Map<string, Promise<unknown>>();

  constructor(manifest: Manifest, load: Loader) {
    this.load = load;
    this.totals = manifest.totals;
    this.years = manifest.totals[0]?.length ?? 0;
    this.firstYear = manifest.firstYear;
    this.lastYear = manifest.firstYear + this.years - 1;
    this.top = new ChartTable(manifest.top, this.years);
    this.common = new Map(
      manifest.common.map(([word, games, pageYears], position) => [
        word,
        { position, games, pageYears },
      ]),
    );
  }

  /** Loads and converts a file once. A failed load is forgotten, so it can be tried again. */
  private cached<Raw, T>(path: string, convert: (raw: Raw) => T): Promise<T> {
    let result = this.cache.get(path) as Promise<T> | undefined;
    if (!result) {
      result = this.load(path).then((raw) => convert(raw as Raw));
      this.cache.set(path, result);
      result.catch(() => {
        this.cache.delete(path);
      });
    }
    return result;
  }

  private chart(word: string): Promise<ChartTable> {
    return this.cached(
      `chart/${shardOf(fold(word))}.json`,
      (raw: ChartShard) => new ChartTable(raw, this.years),
    );
  }

  /** The word of a phrase that is in the fewest games, whose files are the smallest. */
  private rarestWord(tokens: string[]): string {
    const games = (word: string): number => this.common.get(fold(word))?.games ?? 0;
    return tokens.reduce((best, word) => (games(word) < games(best) ? word : best));
  }

  private async replacements(tokens: (string | null)[], options: QueryOptions): Promise<Ngram[]> {
    const word = tokens.find((token) => token !== null);
    const table = typeof word === 'string' ? await this.chart(word) : this.top;
    return table
      .matching(
        (found) =>
          found.length === tokens.length &&
          tokens.every((token, i) => token === null || token === found[i]),
      )
      .map((ngram) => ({ ngram, count: sum(this.clip(ngram.occurrences, options)) }))
      .filter(({ count }) => count > 0)
      .sort((a, b) => b.count - a.count || byFrequency(a.ngram, b.ngram))
      .slice(0, TOP_REPLACEMENTS)
      .map(({ ngram }) => ngram);
  }

  private async exact(tokens: string[]): Promise<Ngram[]> {
    return (await this.chart(this.rarestWord(tokens))).exact(tokens.join(' '));
  }

  private async inflected(tokens: string[], index: number): Promise<Ngram[]> {
    const forms = await inflections(tokens[index] ?? '', async (word) =>
      sum((await this.chart(word)).variants(word).flatMap((ngram) => ngram.occurrences)),
    );
    const found = await Promise.all(forms.map((form) => this.exact(tokens.with(index, form))));
    return found.flat().sort(byFrequency);
  }

  private add(lists: number[][]): number[] {
    return Array.from({ length: this.years }, (_, year) =>
      sum(lists.map((list) => list[year] ?? 0)),
    );
  }

  private sumGroup(n: number, ngrams: Ngram[]): Group {
    return {
      n,
      ngrams,
      occurrences: this.add(ngrams.map((ngram) => ngram.occurrences)),
      games: this.add(ngrams.map((ngram) => ngram.games)),
      gamesExact: ngrams.length <= 1,
    };
  }

  private async group(expr: Leaf, options: QueryOptions): Promise<Group> {
    const n = expr.tokens.length;
    if (expr.type === 'wildcard') {
      return this.sumGroup(n, await this.replacements(expr.tokens, options));
    }
    if (expr.inflect !== null) {
      return this.sumGroup(n, await this.inflected(expr.tokens, expr.inflect));
    }
    if (!options.caseInsensitive) {
      return this.sumGroup(n, await this.exact(expr.tokens));
    }
    const text = expr.tokens.join(' ');
    const table = await this.chart(this.rarestWord(expr.tokens));
    const group = this.sumGroup(n, table.variants(text));
    return { ...group, games: table.variantGames(text, group.occurrences), gamesExact: true };
  }

  /** Loads the data for every n-gram in an expression. */
  private async groups(
    expr: Expr,
    options: QueryOptions,
    found = new Map<Expr, Group>(),
  ): Promise<Map<Expr, Group>> {
    if (expr.type === 'binary') {
      await Promise.all([
        this.groups(expr.left, options, found),
        this.groups(expr.right, options, found),
      ]);
    } else if (expr.type === 'scale') {
      await this.groups(expr.left, options, found);
    } else {
      found.set(expr, await this.group(expr, options));
    }
    return found;
  }

  private shares(n: number, occurrences: number[], options: QueryOptions): (number | null)[] {
    const totals = this.totals[n - 1] ?? [];
    const shares = occurrences.map((count, year) => (totals[year] ? count / totals[year] : null));
    // Clip first, so the few games of the earliest years can't leak into the edge of a later range.
    return smooth(this.clip(shares, options), options.smoothing);
  }

  /** Smooths each n-gram first and combines afterwards, so ratios aren't dominated by empty years. */
  private values(expr: Expr, groups: Map<Expr, Group>, options: QueryOptions): (number | null)[] {
    if (expr.type === 'scale') {
      return this.values(expr.left, groups, options).map((value) =>
        value === null ? null : value * expr.factor,
      );
    }
    if (expr.type !== 'binary') {
      const group = groups.get(expr);
      return group ? this.shares(group.n, group.occurrences, options) : [];
    }
    const right = this.values(expr.right, groups, options);
    return this.values(expr.left, groups, options).map((a, i) => {
      const b = right[i] ?? null;
      if (a === null || b === null) {
        return null;
      }
      switch (expr.op) {
        case '+':
          return a + b;
        case '-':
          return a - b;
        case '/':
          return b === 0 ? null : a / b;
      }
    });
  }

  private clip<T>(values: T[], options: QueryOptions): T[] {
    return values.slice(options.yearStart - this.firstYear, options.yearEnd - this.firstYear + 1);
  }

  private async series(term: string, options: QueryOptions): Promise<Series | null> {
    const expr = parseTerm(term);
    const groups = await this.groups(expr, options);
    // An n-gram used twice, as in (a / (a + b)), only counts once towards the games.
    const distinct = [
      ...new Map(
        [...groups.values()].map((group) => [
          group.ngrams.map((ngram) => ngram.text).join('\n'),
          group,
        ]),
      ).values(),
    ].filter((group) => group.ngrams.length > 0);
    const first = distinct[0];
    if (!first) {
      return null;
    }
    const ngrams = distinct.flatMap((group) => group.ngrams);
    const base = {
      label: term,
      term,
      values: this.values(expr, groups, options),
      games: this.clip(this.add(distinct.map((group) => group.games)), options),
      gamesExact: distinct.length === 1 && first.gamesExact,
      texts: [...new Set(ngrams.map((ngram) => ngram.text))],
    };
    if (expr.type === 'binary' || expr.type === 'scale') {
      return { ...base, type: 'composition', children: [] };
    }
    const single = (ngram: Ngram): Series => ({
      label: ngram.text,
      term: ngram.text,
      type: 'ngram',
      values: this.shares(first.n, ngram.occurrences, options),
      games: this.clip(ngram.games, options),
      gamesExact: true,
      texts: [ngram.text],
      children: [],
    });
    if (expr.type === 'wildcard') {
      return { ...base, type: 'wildcard', children: ngrams.map(single) };
    }
    if (expr.inflect !== null) {
      return { ...base, type: 'inflection', children: ngrams.map(single) };
    }
    if (options.caseInsensitive && ngrams.length > 1) {
      return {
        ...base,
        label: `${term} (All)`,
        type: 'case-insensitive',
        children: ngrams.slice(0, TOP_REPLACEMENTS).map(single),
      };
    }
    return {
      ...base,
      label: options.caseInsensitive ? (ngrams[0]?.text ?? term) : term,
      type: 'ngram',
      children: [],
    };
  }

  async search(
    content: string,
    options: QueryOptions,
  ): Promise<{ series: Series[]; notices: string[] }> {
    const terms = splitQuery(content);
    const results = await Promise.all(
      terms.slice(0, MAX_TERMS).map(async (term) => {
        try {
          return (
            (await this.series(term, options)) ??
            `No game names contain “${term}”${options.caseInsensitive ? '' : ' with that capitalization'}.`
          );
        } catch (error) {
          if (error instanceof QueryError) {
            return `Couldn’t search “${term}”: ${error.message}.`;
          }
          throw error;
        }
      }),
    );
    const notices = results.filter((result) => typeof result === 'string');
    if (terms.length > MAX_TERMS) {
      notices.unshift(`Only the first ${MAX_TERMS} phrases are shown.`);
    }
    return { series: results.filter((result) => typeof result !== 'string'), notices };
  }

  /** The files holding a word's games in a range of years, in release order. */
  private nameFiles(word: string, from: number, to: number): string[] {
    const common = this.common.get(word);
    if (!common) {
      return [`names/${shardOf(word)}.json`];
    }
    const { position, pageYears } = common;
    return pageYears.flatMap((year, page) => {
      const lastYear = pageYears[page + 1] ?? this.years - 1;
      return year + this.firstYear <= to && lastYear + this.firstYear >= from
        ? [`common/${position}-${page}.json`]
        : [];
    });
  }

  private async *gamesWithWord(
    word: string,
    texts: Set<string>,
    from: number,
    to: number,
  ): AsyncGenerator<Game> {
    for (const path of this.nameFiles(word, from, to)) {
      const games = await this.cached(path, (block: NameBlock) => {
        const days = fromGaps(block.days);
        return block.names.map((name, i) => ({
          appId: block.appIds[i] ?? 0,
          name,
          releaseDate: new Date((days[i] ?? 0) * MS_PER_DAY).toISOString().slice(0, 10),
          phrases: block.phrases[i],
        }));
      });
      for (const { phrases, ...game } of games) {
        const year = Number(game.releaseDate.slice(0, 4));
        if (year >= from && year <= to) {
          if (
            ngramsOf(phrases ?? tokenizePhrases(game.name)).some((tokens) =>
              texts.has(tokens.join(' ')),
            )
          ) {
            yield game;
          }
        }
      }
    }
  }

  /** Yields the games containing any of the n-grams, oldest first, loading files only as they are needed. */
  async *listGames(texts: string[], from: number, to: number): AsyncGenerator<Game> {
    const byWord = Map.groupBy(texts, (text) => fold(this.rarestWord(text.split(' '))));
    const sources = [...byWord].map(([word, list]) =>
      this.gamesWithWord(word, new Set(list), from, to),
    );
    const heads = await Promise.all(sources.map((source) => source.next()));
    for (;;) {
      let next: Game | null = null;
      for (const head of heads) {
        if (
          !head.done &&
          (next === null ||
            head.value.releaseDate < next.releaseDate ||
            (head.value.releaseDate === next.releaseDate && head.value.appId < next.appId))
        ) {
          next = head.value;
        }
      }
      if (next === null) {
        return;
      }
      yield next;
      // Several sources can be at the same game. Move them all on, so it is listed once.
      for (const [i, head] of heads.entries()) {
        const source = sources[i];
        if (source && !head.done && head.value.appId === next.appId) {
          heads[i] = await source.next();
        }
      }
    }
  }
}
