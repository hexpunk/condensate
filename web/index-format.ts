/**
 * The format of the search index that ships with the page. It is split so a visitor downloads only
 * what a search needs.
 *
 *   manifest.json           built into index.html
 *   common.json             the words that have files in common/
 *   top/<name>.json         yearly counts for a search of only wildcards: *, * *, _START_ * or * _END_
 *   chart/<kind>/<shard>.json  yearly counts of n-grams containing the words whose hash is <shard>
 *   names/<shard>.json      the games containing those words, except common words
 *   common/<position>-<page>.json  the games containing one common word, a page at a time
 *
 * Years are counted from Manifest.firstYear. "Folded" means lower-cased.
 */

import type { Kind } from './tokenize.ts';

const SHARDS = 1024;
const MS_PER_DAY = 86_400_000;
export const PAGE_GAMES = 200;

/** Counts for the years that have any: year, count, year, count, and so on. */
export type YearCounts = number[];

export interface ChartShard {
  /** N-grams of one kind. Repeats are occurrences beyond the first in each game. */
  ngrams: [text: string, occurrences: YearCounts, repeats?: YearCounts][];
  /** Repeats across all capitalizations of an n-gram. Left out when there are none. */
  foldedRepeats: [folded: string, repeats: YearCounts][];
}

/** A word in more than PAGE_GAMES games. Its position in common.json names its files. */
export type CommonWord = [folded: string, games: number, firstYearOfEachPage: number[]];

export interface Manifest {
  /** Unix seconds. */
  crawledAt: number;
  firstYear: number;
  gameCount: number;
  /** What to divide by, per year, for each of KINDS: all 1-grams, all 2-grams, and all names. */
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

/**
 * A ChartShard of every n-gram among the TOP_REPLACEMENTS most common for some range of years, whether
 * or not capitalization counts.
 */
export function topPath(name: Exclude<Kind, 'edge'> | 'start' | 'end'): string {
  return `top/${name}.json`;
}

export function chartPath(kind: Kind, shard: string): string {
  return `chart/${kind}/${shard}.json`;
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
