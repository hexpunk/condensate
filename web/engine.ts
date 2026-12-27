import { addYears, byFrequency, byTotal, mergeCase, sum } from './counts.ts';
import { formatYears } from './format.ts';
import {
  chartPath,
  COMMON_PATH,
  commonPath,
  namesPath,
  releaseOrder,
  segmentsPath,
  shardOf,
  TOP_REPLACEMENTS,
  topPath,
  totalOf,
  unpackDates,
  unpackYears,
  yearOf,
} from './index-format.ts';
import type {
  ChartShard,
  CommonWord,
  Manifest,
  NameBlock,
  SegmentsFile,
  YearCounts,
} from './index-format.ts';
import { inflections } from './inflect.ts';
import { QueryError, readTerm, splitQuery } from './parse.ts';
import type { Expr } from './parse.ts';
import { fold, ngramsOf, tokenizePhrases, unspacedRuns, wordsOf } from './tokenize.ts';
import type { Segments } from './tokenize.ts';

const MAX_TERMS = 12;
export const MAX_SMOOTHING = 50;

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
  /**
   * Smoothed share per year, as a fraction, of all n-grams of the same length, or of all names for
   * _START_ and _END_. Null where undefined.
   */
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

/** Fetches a file of the search index by its path. */
type Loader = (path: string) => Promise<unknown>;

/** Counts for every year of the data. */
interface Counts {
  occurrences: number[];
  games: number[];
}

interface Ngram extends Counts {
  text: string;
  /** The capitalizations counted. Just the text itself, unless they are merged. */
  texts: string[];
}

/** N-grams of one length, charted as their sum. */
interface Group extends Counts {
  type: Exclude<Series['type'], 'composition'>;
  gamesExact: boolean;
  ngrams: Ngram[];
}

interface Evaluated {
  /** Smoothed shares. */
  values: (number | null)[];
  /** The n-grams used, one group for each phrase in the expression. */
  groups: Group[];
  /** The phrases that matched nothing. */
  missing: Leaf[];
}

/** Where the games with a common word are. */
interface CommonFiles {
  /** Names its files. */
  position: number;
  games: number;
  pageYears: number[];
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

const orList = new Intl.ListFormat('en', { type: 'disjunction' });

/** Explains that a search went without symbols that no word contains. */
function ignoredNote(term: string, symbols: string[]): string {
  const list = orList.format(symbols.map((symbol) => `“${symbol}”`));
  const pronoun = symbols.length === 1 ? 'it' : 'them';
  return `Names are indexed without ${list}, so “${term}” is searched without ${pronoun}.`;
}

/** A phrase written out the way it could be searched for, as in "Craft_INF Simulator". */
function phraseText(expr: Leaf): string {
  return expr.tokens
    .map((token, i) => {
      if (token === null) {
        return '*';
      }
      return expr.type === 'ngram' && expr.inflect === i ? `${token}_INF` : token;
    })
    .join(' ');
}

/** Explains why a phrase found nothing. */
function notFound(term: string, expr: Leaf, options: QueryOptions): string {
  const words = wordsOf(expr.tokens);
  const text = words.join(' ');
  const suffix =
    options.caseInsensitive || text.toLowerCase() === text.toUpperCase()
      ? ''
      : ' with that capitalization';
  if (expr.type !== 'wildcard') {
    return `No game names contain “${term}”${suffix}.`;
  }
  // Unlike other searches, wildcards only look at the chosen years.
  const { yearStart, yearEnd } = options;
  const [word] = words;
  const problem =
    word && expr.tokens.length === 2
      ? `has a word right ${word === expr.tokens[0] ? 'after' : 'before'} “${word}”`
      : `matches “${term}”`;
  return `No game name from ${formatYears(yearStart, yearEnd)} ${problem}${suffix}.`;
}

/** Unpacks chart data as it is looked up. */
class ChartTable {
  private readonly years: number;
  private readonly byText: Map<string, { occurrences: YearCounts; repeats: YearCounts }>;
  private readonly byFolded: Map<string, string[]>;
  private readonly foldedRepeats: Map<string, YearCounts>;

  constructor(shard: ChartShard, years: number) {
    this.years = years;
    this.byText = new Map(
      shard.ngrams.map(([text, occurrences, repeats = []]) => [text, { occurrences, repeats }]),
    );
    this.byFolded = Map.groupBy(this.byText.keys(), fold);
    this.foldedRepeats = new Map(shard.foldedRepeats);
  }

  private withoutRepeats(occurrences: number[], repeats: YearCounts): number[] {
    const extra = unpackYears(repeats, this.years);
    return occurrences.map((count, year) => count - (extra[year] ?? 0));
  }

  exact(text: string): Ngram[] {
    const found = this.byText.get(text);
    if (!found) {
      return [];
    }
    const occurrences = unpackYears(found.occurrences, this.years);
    const games = this.withoutRepeats(occurrences, found.repeats);
    return [{ text, texts: [text], occurrences, games }];
  }

  /** Every capitalization, most common first. */
  variants(text: string): Ngram[] {
    return (this.byFolded.get(fold(text)) ?? [])
      .flatMap((variant) => this.exact(variant))
      .sort(byFrequency);
  }

  /** Every capitalization counted as one n-gram, named after the most common. */
  merged(text: string): Ngram[] {
    const { variants, ...merged } = mergeCase(this.variants(text));
    if (variants.length === 0) {
      return [];
    }
    const repeats = this.foldedRepeats.get(fold(text)) ?? [];
    const games = this.withoutRepeats(merged.occurrences, repeats);
    return [{ ...merged, texts: variants.map((variant) => variant.text), games }];
  }

  /** How often a text is found in the years from `first` to `last`, and in all years. */
  private count(text: string, first: number, last: number): { inYears: number; total: number } {
    const pairs = this.byText.get(text)?.occurrences ?? [];
    let inYears = 0;
    let total = 0;
    for (let i = 0; i < pairs.length; i += 2) {
      const year = pairs[i] ?? 0;
      const count = pairs[i + 1] ?? 0;
      total += count;
      if (year >= first && year <= last) {
        inYears += count;
      }
    }
    return { inYears, total };
  }

  /**
   * The n-grams that fit a phrase most often in the years from `first` to `last`, as year
   * indexes, in which null stands for any word. Ties go to the most common in all years, then to the
   * first alphabetically, as with byFrequency. They are ranked from the packed counts, and only the
   * ones kept are unpacked.
   */
  top(phrase: (string | null)[], caseInsensitive: boolean, first: number, last: number): Ngram[] {
    // Words have no spaces, so a word of the phrase is any run of other characters.
    const fits = new RegExp(
      `^${phrase
        .map((word) =>
          word === null
            ? '[^ ]+'
            : (caseInsensitive ? fold(word) : word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        )
        .join(' ')}$`,
      'u',
    );
    const ranked: { key: string; text: string; inYears: number; total: number }[] = [];
    const add = (key: string, texts: string[]): void => {
      const counts = texts.map((text) => ({ text, ...this.count(text, first, last) }));
      const inYears = sum(counts.map((variant) => variant.inYears));
      if (inYears > 0) {
        // Named after its most common capitalization, as in mergeCase.
        const text = counts.toSorted(byTotal)[0]?.text ?? key;
        ranked.push({ key, text, inYears, total: sum(counts.map((variant) => variant.total)) });
      }
    };
    if (caseInsensitive) {
      // All of a text's capitalizations are counted as one.
      for (const [folded, variants] of this.byFolded) {
        if (fits.test(folded)) {
          add(folded, variants);
        }
      }
    } else {
      for (const text of this.byText.keys()) {
        if (fits.test(text)) {
          add(text, [text]);
        }
      }
    }
    return ranked
      .sort((a, b) => b.inYears - a.inYears || byTotal(a, b))
      .slice(0, TOP_REPLACEMENTS)
      .flatMap(({ key }) => (caseInsensitive ? this.merged(key) : this.exact(key)));
  }
}

export class Engine {
  readonly firstYear: number;
  readonly lastYear: number;
  private readonly load: Loader;
  private readonly years: number;
  private readonly totals: number[][];
  private readonly cache = new Map<string, Promise<unknown>>();

  constructor(manifest: Manifest, load: Loader) {
    this.load = load;
    this.totals = manifest.totals;
    this.years = manifest.totals[0]?.length ?? 0;
    this.firstYear = manifest.firstYear;
    this.lastYear = manifest.firstYear + this.years - 1;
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

  private chart(path: string): Promise<ChartTable> {
    return this.cached(path, (raw: ChartShard) => new ChartTable(raw, this.years));
  }

  /** Common words by folded text. */
  private common(): Promise<Map<string, CommonFiles>> {
    return this.cached(
      COMMON_PATH,
      (raw: CommonWord[]) =>
        new Map(
          raw.map(([word, games, pageYears], position) => [word, { position, games, pageYears }]),
        ),
    );
  }

  /** The word of a phrase that is in the fewest games, whose files are the smallest. */
  private async rarestWord(tokens: (string | null)[]): Promise<string | undefined> {
    const words = wordsOf(tokens);
    if (words.length <= 1) {
      return words[0];
    }
    const common = await this.common();
    const games = (word: string): number => common.get(fold(word))?.games ?? 0;
    return words.reduce((best, word) => (games(word) < games(best) ? word : best));
  }

  /** Loads the table holding a phrase, from the smaller of its words' files. */
  private async phraseChart(tokens: (string | null)[]): Promise<ChartTable> {
    const word = await this.rarestWord(tokens);
    return this.chart(word === undefined ? topPath(tokens) : chartPath(tokens, shardOf(word)));
  }

  private async replacements(tokens: (string | null)[], options: QueryOptions): Promise<Ngram[]> {
    const table = await this.phraseChart(tokens);
    // The same years as clip() keeps.
    const kept = this.clip(
      Array.from({ length: this.years }, (_, year) => year),
      options,
    );
    return table.top(tokens, options.caseInsensitive, kept[0] ?? 0, kept.at(-1) ?? -1);
  }

  private async inflected(
    tokens: string[],
    index: number,
    options: QueryOptions,
  ): Promise<Ngram[]> {
    const forms = await inflections(tokens[index] ?? '', async (word) =>
      sum((await this.phraseChart([word])).variants(word).flatMap((ngram) => ngram.occurrences)),
    );
    const found = await Promise.all(
      forms.map(async (form) => {
        const phrase = tokens.with(index, form);
        const table = await this.phraseChart(phrase);
        const text = phrase.join(' ');
        return options.caseInsensitive ? table.merged(text) : table.exact(text);
      }),
    );
    return found.flat().sort(byFrequency);
  }

  private sumGroup(type: Group['type'], ngrams: Ngram[]): Group {
    return {
      type,
      ngrams,
      occurrences: addYears(
        ngrams.map((ngram) => ngram.occurrences),
        this.years,
      ),
      games: addYears(
        ngrams.map((ngram) => ngram.games),
        this.years,
      ),
      gamesExact: ngrams.length <= 1,
    };
  }

  private async group(expr: Leaf, options: QueryOptions): Promise<Group> {
    if (expr.type === 'wildcard') {
      return this.sumGroup('wildcard', await this.replacements(expr.tokens, options));
    }
    if (expr.inflect !== null) {
      return this.sumGroup('inflection', await this.inflected(expr.tokens, expr.inflect, options));
    }
    const text = expr.tokens.join(' ');
    const table = await this.phraseChart(expr.tokens);
    if (!options.caseInsensitive) {
      return this.sumGroup('ngram', table.exact(text));
    }
    const variants = table.variants(text);
    const group = this.sumGroup(variants.length > 1 ? 'case-insensitive' : 'ngram', variants);
    return { ...group, games: table.merged(text)[0]?.games ?? group.games, gamesExact: true };
  }

  private shares(
    tokens: (string | null)[],
    occurrences: number[],
    options: QueryOptions,
  ): (number | null)[] {
    const totals = this.totals[totalOf(tokens)] ?? [];
    const shares = occurrences.map((count, year) => (totals[year] ? count / totals[year] : null));
    // Clip first, so the few games of the earliest years can't leak into the edge of a later range.
    return smooth(this.clip(shares, options), options.smoothing);
  }

  /** Smooths each n-gram first and combines afterwards, so ratios aren't dominated by empty years. */
  private async evaluate(expr: Expr, options: QueryOptions): Promise<Evaluated> {
    if (expr.type === 'scale') {
      const { values, ...rest } = await this.evaluate(expr.left, options);
      return {
        values: values.map((value) => (value === null ? null : value * expr.factor)),
        ...rest,
      };
    }
    if (expr.type !== 'binary') {
      const group = await this.group(expr, options);
      return {
        values: this.shares(expr.tokens, group.occurrences, options),
        groups: [group],
        missing: group.ngrams.length === 0 ? [expr] : [],
      };
    }
    const [left, right] = await Promise.all([
      this.evaluate(expr.left, options),
      this.evaluate(expr.right, options),
    ]);
    const values = left.values.map((a, i) => {
      const b = right.values[i] ?? null;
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
    return {
      values,
      groups: [...left.groups, ...right.groups],
      missing: [...left.missing, ...right.missing],
    };
  }

  private clip<T>(values: T[], options: QueryOptions): T[] {
    return values.slice(options.yearStart - this.firstYear, options.yearEnd - this.firstYear + 1);
  }

  /** The series for a term, and notices for each part of it that found nothing. */
  private async series(
    term: string,
    expr: Expr,
    options: QueryOptions,
  ): Promise<(Series | string)[]> {
    const { values, groups, missing } = await this.evaluate(expr, options);
    const composed = expr.type === 'binary' || expr.type === 'scale';
    const notices = [
      ...new Set(
        missing.map((part) => notFound(composed ? phraseText(part) : term, part, options)),
      ),
    ];
    // An n-gram used twice, as in (a / (a + b)), only counts once towards the games.
    const distinct = [
      ...new Map(
        groups.map((group) => [group.ngrams.flatMap((ngram) => ngram.texts).join('\n'), group]),
      ).values(),
    ].filter((group) => group.ngrams.length > 0);
    const first = distinct[0];
    if (!first) {
      return notices;
    }
    const ngrams = distinct.flatMap((group) => group.ngrams);
    const base = {
      label: term,
      term,
      values,
      games: this.clip(
        addYears(
          distinct.map((group) => group.games),
          this.years,
        ),
        options,
      ),
      gamesExact: distinct.length === 1 && first.gamesExact,
      texts: [...new Set(ngrams.flatMap((ngram) => ngram.texts))],
    };
    if (composed) {
      return [{ ...base, type: 'composition', children: [] }, ...notices];
    }
    const single = (ngram: Ngram): Series => ({
      label: ngram.text,
      term: ngram.text,
      type: 'ngram',
      values: this.shares(expr.tokens, ngram.occurrences, options),
      games: this.clip(ngram.games, options),
      gamesExact: true,
      texts: ngram.texts,
      children: [],
    });
    if (first.type === 'ngram') {
      return [
        {
          ...base,
          label: options.caseInsensitive ? (ngrams[0]?.text ?? term) : term,
          type: 'ngram',
          children: [],
        },
      ];
    }
    return [
      {
        ...base,
        label: first.type === 'case-insensitive' ? `${term} (All)` : term,
        type: first.type,
        children: ngrams.slice(0, TOP_REPLACEMENTS).map(single),
      },
    ];
  }

  async search(
    content: string,
    options: QueryOptions,
  ): Promise<{ series: Series[]; notices: string[] }> {
    // A term typed twice would draw the same line twice, and so would terms that differ only in
    // capitalization when that's ignored.
    const key = (term: string): string => (options.caseInsensitive ? fold(term) : term);
    const terms = [...Map.groupBy(splitQuery(content), key).values()].map(([term]) => term!);
    const results = (
      await Promise.all(
        terms.slice(0, MAX_TERMS).map(async (term) => {
          try {
            const segments = await this.segments(term, options.caseInsensitive);
            const { expr, ignored } = readTerm(term, segments);
            const found = await this.series(term, expr, options);
            return ignored.length === 0 ? found : [...found, ignoredNote(term, ignored)];
          } catch (error) {
            if (error instanceof QueryError) {
              return [`Couldn’t search “${term}”: ${error.message}.`];
            }
            throw error;
          }
        }),
      )
    ).flat();
    const notices = results.filter((result) => typeof result === 'string');
    if (terms.length > MAX_TERMS) {
      notices.unshift(`Only the first ${MAX_TERMS} phrases are shown.`);
    }
    return { series: results.filter((result) => typeof result !== 'string'), notices };
  }

  /** The files that can hold a word's games from the given years, in release order. */
  private async nameFiles(word: string, years: Set<number>): Promise<string[]> {
    const common = (await this.common()).get(word);
    if (!common) {
      return [namesPath(shardOf(word))];
    }
    const { position, pageYears } = common;
    return pageYears.flatMap((start, page) => {
      const end = pageYears[page + 1] ?? this.years - 1;
      const needed = [...years].some(
        (year) => year - this.firstYear >= start && year - this.firstYear <= end,
      );
      return needed ? [commonPath(position, page)] : [];
    });
  }

  /**
   * How the indexer split the runs of unspaced scripts in a term, if any names have them. When
   * capitals are ignored, a run can match one in other capitals, as rpgツクール matches RPGツクール.
   */
  private async segments(term: string, caseInsensitive: boolean): Promise<Segments> {
    const runs = unspacedRuns(term);
    const key = (run: string): string => (caseInsensitive ? fold(run) : run);
    // segmentsPath picks the same file for every capitalization of a run.
    const files = await Promise.all(
      [...new Set(runs.map(segmentsPath))].map((path) =>
        this.cached(path, (raw: SegmentsFile) => raw),
      ),
    );
    const stored = new Map(files.flat().map(([run, words]) => [key(run), words]));
    return new Map(
      runs.flatMap((run) => {
        const words = stored.get(key(run));
        return words ? [[run, words]] : [];
      }),
    );
  }

  private namedGames(path: string): Promise<(Game & { phrases: string[][] | undefined })[]> {
    return this.cached(path, (block: NameBlock) => {
      const dates = unpackDates(block.days);
      return block.names.map((name, i) => ({
        appId: block.appIds[i] ?? 0,
        name,
        releaseDate: dates[i] ?? '',
        phrases: block.phrases[i],
      }));
    });
  }

  private async *gamesWithWord(
    word: string,
    texts: Set<string>,
    years: Set<number>,
    loadAll: boolean,
  ): AsyncGenerator<Game> {
    const files = await this.nameFiles(word, years);
    if (loadAll) {
      await Promise.all(files.map((path) => this.namedGames(path)));
    }
    for (const path of files) {
      for (const { phrases, ...game } of await this.namedGames(path)) {
        if (!years.has(yearOf(game.releaseDate))) {
          continue;
        }
        const words = phrases ?? tokenizePhrases(game.name);
        if (ngramsOf(words).some((tokens) => texts.has(tokens.join(' ')))) {
          yield game;
        }
      }
    }
  }

  /**
   * Yields the games containing any of the n-grams, oldest first. Give only the years that have
   * matches, since files for other years are skipped. Files load as they are needed, or all at once
   * with `loadAll`, which is faster when the whole list will be read.
   */
  async *listGames(texts: string[], years: number[], loadAll = false): AsyncGenerator<Game> {
    const wanted = new Set(years);
    const byWord = new Map<string, Set<string>>();
    for (const text of texts) {
      const word = fold((await this.rarestWord(text.split(' '))) ?? '');
      byWord.set(word, (byWord.get(word) ?? new Set()).add(text));
    }
    const sources = [...byWord].map(([word, group]) =>
      this.gamesWithWord(word, group, wanted, loadAll),
    );
    const heads = await Promise.all(sources.map((source) => source.next()));
    for (;;) {
      let next: Game | null = null;
      for (const head of heads) {
        if (
          !head.done &&
          (next === null ||
            releaseOrder(head.value.releaseDate, head.value.appId, next.releaseDate, next.appId) <
              0)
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
