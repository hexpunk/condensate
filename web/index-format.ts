/**
 * The format of the search index that ships with the page. It is split so a visitor downloads only
 * what a search needs.
 *
 *   manifest.json           built into index.html
 *   common.json             the words that have files in common/
 *   top/<n>.json            yearly counts for a search of only wildcards, like * or * *
 *   chart/<n>/<shard>.json  yearly counts of n-grams of length n containing the words whose hash is <shard>
 *   names/<shard>.json      the games containing those words, except common words
 *   common/<word>-<page>.json  the games containing one common word, a page at a time
 *
 * Years are counted from Manifest.firstYear. "Folded" means lower-cased.
 */

const SHARDS = 1024;
const MS_PER_DAY = 86_400_000;
export const PAGE_GAMES = 200;

/** Counts for the years that have any: year, count, year, count, and so on. */
export type YearCounts = number[];

export interface ChartShard {
  /** N-grams of one length, with their occurrences. */
  ngrams: [text: string, occurrences: YearCounts][];
  /** Occurrences beyond the first in each game, keyed by text. Left out when there are none. */
  repeats: Record<string, YearCounts>;
  /** The same across all capitalizations of an n-gram, keyed by folded text. */
  foldedRepeats: Record<string, YearCounts>;
}

/** A word in more than PAGE_GAMES games. Its position in common.json names its files. */
export type CommonWord = [folded: string, games: number, firstYearOfEachPage: number[]];

export interface Manifest {
  /** Unix seconds. */
  crawledAt: number;
  firstYear: number;
  gameCount: number;
  /** All occurrences per year, for 1-grams, then 2-grams, and so on. */
  totals: number[][];
}

/** Games in release order. */
export interface NameBlock {
  appIds: number[];
  names: string[];
  /** Release dates, from packDates. */
  days: number[];
  /**
   * Tokens for names in unspaced scripts, keyed by position. Browsers split those differently, so
   * the page must not split them itself.
   */
  phrases: Record<string, string[][]>;
}

export const TOP_REPLACEMENTS = 10;

export const SHARD_NAMES = Array.from({ length: SHARDS }, (_, i) =>
  i.toString(16).padStart(3, '0'),
);

/** The shard a folded word belongs to. */
export function shardOf(word: string): string {
  let hash = 2166136261;
  for (const char of word) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619);
  }
  return SHARD_NAMES[(hash >>> 0) % SHARDS] ?? '';
}

export const MANIFEST_PATH = 'manifest.json';

/** A list of every CommonWord. */
export const COMMON_PATH = 'common.json';

/** A ChartShard of every n-gram among the TOP_REPLACEMENTS most common for some range of years. */
export function topPath(n: number): string {
  return `top/${n}.json`;
}

export function chartPath(n: number, shard: string): string {
  return `chart/${n}/${shard}.json`;
}

export function namesPath(shard: string): string {
  return `names/${shard}.json`;
}

export function commonPath(position: number, page: number): string {
  return `common/${position}-${page}.json`;
}

export function packYears(counts: number[]): YearCounts {
  return counts.flatMap((count, year) => (count > 0 ? [year, count] : []));
}

export function unpackYears(pairs: YearCounts, years: number): number[] {
  const counts = Array.from({ length: years }, () => 0);
  for (let i = 0; i < pairs.length; i += 2) {
    counts[pairs[i] ?? 0] = pairs[i + 1] ?? 0;
  }
  return counts;
}

/** Turns YYYY-MM-DD dates into days since 1970-01-01, each stored as the gap from the one before. */
export function packDates(dates: string[]): number[] {
  const days = dates.map((date) => Date.parse(date) / MS_PER_DAY);
  return days.map((day, i) => day - (days[i - 1] ?? 0));
}

export function unpackDates(gaps: number[]): string[] {
  let day = 0;
  return gaps.map((gap) => {
    day += gap;
    return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
  });
}
