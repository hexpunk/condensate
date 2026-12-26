import { fromGaps } from './gold.ts';
import type { GoldIndex, GoldNgrams } from './gold.ts';
import { inflections } from './inflect.ts';
import { parseTerm, QueryError, splitQuery } from './parse.ts';
import type { Expr } from './parse.ts';
import { fold } from './tokenize.ts';

export const MAX_TERMS = 12;
export const MAX_SMOOTHING = 50;
const TOP_REPLACEMENTS = 10;

export interface QueryOptions {
  yearStart: number;
  yearEnd: number;
  smoothing: number;
  caseInsensitive: boolean;
}

export interface Series {
  label: string;
  /** Searching for this term, with this case setting, gives the same series. */
  term: string;
  caseInsensitive: boolean;
  type: 'ngram' | 'wildcard' | 'inflection' | 'case-insensitive' | 'composition';
  /** Smoothed share of all same-length n-grams per year, as a fraction. Null where undefined. */
  values: (number | null)[];
  /** Unsmoothed number of distinct games per year. */
  games: number[];
  children: Series[];
}

interface Ngram {
  n: number;
  text: string;
  /** Ascending game numbers, with repeats when a name repeats the n-gram. */
  games: number[];
}

/** N-grams of one length, charted as their sum. */
interface Group {
  n: number;
  ngrams: Ngram[];
}

/** All the n-grams of one length, unpacked only when looked up. */
class NgramTable {
  readonly n: number;
  private readonly gold: GoldNgrams;
  private readonly byText: Map<string, number>;
  private byFolded: Map<string, number[]> | null = null;

  constructor(n: number, gold: GoldNgrams) {
    this.n = n;
    this.gold = gold;
    this.byText = new Map(gold.text.map((text, i) => [text, i]));
  }

  private at(i: number): Ngram {
    return { n: this.n, text: this.gold.text[i] ?? '', games: fromGaps(this.gold.games[i] ?? []) };
  }

  exact(text: string): Ngram[] {
    const i = this.byText.get(text);
    return i === undefined ? [] : [this.at(i)];
  }

  /** Every capitalization of the text. */
  variants(text: string): Ngram[] {
    if (!this.byFolded) {
      this.byFolded = new Map();
      for (const [i, original] of this.gold.text.entries()) {
        const folded = fold(original);
        const list = this.byFolded.get(folded);
        if (list) {
          list.push(i);
        } else {
          this.byFolded.set(folded, [i]);
        }
      }
    }
    return (this.byFolded.get(fold(text)) ?? []).map((i) => this.at(i));
  }

  matching(test: (text: string) => boolean): Ngram[] {
    const found: Ngram[] = [];
    for (const [i, text] of this.gold.text.entries()) {
      if (test(text)) {
        found.push(this.at(i));
      }
    }
    return found;
  }
}

function byFrequency(a: Ngram, b: Ngram): number {
  return b.games.length - a.games.length || (a.text < b.text ? -1 : 1);
}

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

export class Engine {
  readonly firstYear: number;
  readonly lastYear: number;
  private readonly yearOffsets: number[];
  private readonly unigrams: NgramTable;
  private readonly bigrams: NgramTable;
  private readonly totals: Map<number, number[]>;

  constructor(gold: GoldIndex) {
    this.firstYear = gold.firstYear;
    this.lastYear = gold.firstYear + gold.yearOffsets.length - 2;
    this.yearOffsets = gold.yearOffsets;
    this.unigrams = new NgramTable(1, gold.unigrams);
    this.bigrams = new NgramTable(2, gold.bigrams);
    this.totals = new Map(
      [gold.unigrams, gold.bigrams].map((ngrams, i) => {
        const perYear = gold.yearOffsets.slice(1).map(() => 0);
        const years = this.gameYears();
        for (const gaps of ngrams.games) {
          let game = 0;
          for (const gap of gaps) {
            game += gap;
            const year = years[game] ?? 0;
            perYear[year] = (perYear[year] ?? 0) + 1;
          }
        }
        return [i + 1, perYear];
      }),
    );
  }

  /** The year of each game, counted from firstYear. */
  private gameYears(): Uint8Array {
    const years = new Uint8Array(this.yearOffsets.at(-1) ?? 0);
    for (let i = 0; i < this.yearOffsets.length - 1; i++) {
      years.fill(i, this.yearOffsets[i], this.yearOffsets[i + 1]);
    }
    return years;
  }

  /** Counts sorted game numbers in each year of the whole data set. */
  private countByYear(games: number[]): number[] {
    const counts = [];
    let i = 0;
    for (const end of this.yearOffsets.slice(1)) {
      const start = i;
      while (i < games.length && (games[i] ?? 0) < end) {
        i++;
      }
      counts.push(i - start);
    }
    return counts;
  }

  /** Keeps the sorted game numbers released in a range of years. */
  private within(games: number[], from: number, to: number): number[] {
    const start = this.yearOffsets[Math.max(0, from - this.firstYear)] ?? Infinity;
    const end = this.yearOffsets[Math.max(0, to - this.firstYear + 1)] ?? Infinity;
    return games.filter((game) => game >= start && game < end);
  }

  private table(n: number): NgramTable {
    return n === 1 ? this.unigrams : this.bigrams;
  }

  private replacements(tokens: (string | null)[], options: QueryOptions): Ngram[] {
    const [first, second] = tokens;
    let test = (_text: string): boolean => true;
    if (typeof first === 'string') {
      test = (text) => text.startsWith(`${first} `);
    } else if (typeof second === 'string') {
      test = (text) => text.endsWith(` ${second}`);
    }
    return this.table(tokens.length)
      .matching(test)
      .map((ngram) => ({ ngram, count: this.within(ngram.games, options.yearStart, options.yearEnd).length }))
      .filter(({ count }) => count > 0)
      .sort((a, b) => b.count - a.count || byFrequency(a.ngram, b.ngram))
      .slice(0, TOP_REPLACEMENTS)
      .map(({ ngram }) => ngram);
  }

  private inflected(tokens: string[], index: number): Ngram[] {
    const frequency = (word: string): number =>
      this.unigrams.variants(word).reduce((sum, ngram) => sum + ngram.games.length, 0);
    return inflections(tokens[index] ?? '', frequency)
      .flatMap((form) => this.table(tokens.length).exact(tokens.with(index, form).join(' ')))
      .sort(byFrequency);
  }

  private group(expr: Expr & { type: 'ngram' | 'wildcard' }, options: QueryOptions): Group {
    const n = expr.tokens.length;
    if (expr.type === 'wildcard') {
      return { n, ngrams: this.replacements(expr.tokens, options) };
    }
    if (expr.inflect !== null) {
      return { n, ngrams: this.inflected(expr.tokens, expr.inflect) };
    }
    const text = expr.tokens.join(' ');
    const table = this.table(n);
    return { n, ngrams: options.caseInsensitive ? table.variants(text).sort(byFrequency) : table.exact(text) };
  }

  private leaves(expr: Expr, options: QueryOptions): Group[] {
    switch (expr.type) {
      case 'binary':
        return [...this.leaves(expr.left, options), ...this.leaves(expr.right, options)];
      case 'scale':
        return this.leaves(expr.left, options);
      default:
        return [this.group(expr, options)];
    }
  }

  private groupValues(group: Group, options: QueryOptions): (number | null)[] {
    const totals = this.totals.get(group.n) ?? [];
    const counts = group.ngrams.map((ngram) => this.countByYear(ngram.games));
    const shares = totals.map((total, year) =>
      total === 0 ? null : counts.reduce((sum, count) => sum + (count[year] ?? 0), 0) / total,
    );
    // Clip first, so the few games of the earliest years can't leak into the edge of a later range.
    return smooth(this.clip(shares, options), options.smoothing);
  }

  /** Smooths each n-gram first and combines afterwards, so ratios aren't dominated by empty years. */
  private values(expr: Expr, options: QueryOptions): (number | null)[] {
    if (expr.type === 'scale') {
      return this.values(expr.left, options).map((value) => (value === null ? null : value * expr.factor));
    }
    if (expr.type !== 'binary') {
      return this.groupValues(this.group(expr, options), options);
    }
    const right = this.values(expr.right, options);
    return this.values(expr.left, options).map((a, i) => {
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

  private distinctGames(ngrams: Ngram[]): number[] {
    return [...new Set(ngrams.flatMap((ngram) => ngram.games))].sort((a, b) => a - b);
  }

  private gamesPerYear(ngrams: Ngram[], options: QueryOptions): number[] {
    return this.clip(this.countByYear(this.distinctGames(ngrams)), options);
  }

  private clip<T>(values: T[], options: QueryOptions): T[] {
    return values.slice(options.yearStart - this.firstYear, options.yearEnd - this.firstYear + 1);
  }

  private series(term: string, options: QueryOptions): Series | null {
    const expr = parseTerm(term);
    const groups = this.leaves(expr, options);
    const ngrams = groups.flatMap((group) => group.ngrams);
    if (ngrams.length === 0) {
      return null;
    }
    const base = {
      label: term,
      term,
      caseInsensitive: options.caseInsensitive,
      values: this.values(expr, options),
      games: this.gamesPerYear(ngrams, options),
    };
    if (expr.type === 'binary' || expr.type === 'scale') {
      return { ...base, type: 'composition', children: [] };
    }
    const single = (ngram: Ngram): Series => ({
      label: ngram.text,
      term: `[${ngram.text}]`,
      caseInsensitive: false,
      type: 'ngram',
      values: this.groupValues({ n: ngram.n, ngrams: [ngram] }, options),
      games: this.gamesPerYear([ngram], options),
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
    return { ...base, label: options.caseInsensitive ? (ngrams[0]?.text ?? term) : term, type: 'ngram', children: [] };
  }

  search(content: string, options: QueryOptions): { series: Series[]; notices: string[] } {
    const terms = splitQuery(content);
    const series: Series[] = [];
    const notices: string[] = [];
    if (terms.length > MAX_TERMS) {
      notices.push(`Only the first ${MAX_TERMS} phrases are shown.`);
    }
    for (const term of terms.slice(0, MAX_TERMS)) {
      try {
        const result = this.series(term, options);
        if (result) {
          series.push(result);
        } else {
          notices.push(`No game names contain “${term}”${options.caseInsensitive ? '' : ' with that capitalization'}.`);
        }
      } catch (error) {
        if (!(error instanceof QueryError)) {
          throw error;
        }
        notices.push(`Couldn’t search “${term}”: ${error.message}.`);
      }
    }
    return { series, notices };
  }

  /** Lists the numbers of the games behind a term, oldest first. `from` and `to` narrow the years listed. */
  games(term: string, options: QueryOptions, from: number, to: number): number[] {
    const ngrams = this.leaves(parseTerm(term), options).flatMap((group) => group.ngrams);
    return this.within(this.distinctGames(ngrams), from, to);
  }
}
