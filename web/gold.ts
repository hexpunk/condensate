/**
 * The gold files that ship with the page, split so a visitor downloads only what a search needs.
 *
 *   manifest.json           loaded on every visit
 *   chart/<shard>.json      yearly counts, for the words whose hash is <shard>
 *   names/<shard>.json      the games containing those words, except common words
 *   common/<word>-<page>.json  the games containing one common word, a page at a time
 *
 * Years are counted from Manifest.firstYear. "Folded" means lower-cased.
 */

export const SHARDS = 1024;
export const PAGE_GAMES = 200;

/** Counts for the years that have any: year, count, year, count, and so on. */
export type YearCounts = number[];

export interface ChartShard {
  /** Every n-gram containing one of the shard's words, with its occurrences. */
  ngrams: [text: string, occurrences: YearCounts][];
  /** Occurrences beyond the first in each game, keyed by text. Left out when there are none. */
  repeats: Record<string, YearCounts>;
  /** The same across all capitalizations of an n-gram, keyed by folded text. */
  foldedRepeats: Record<string, YearCounts>;
}

/** A word in more than PAGE_GAMES games. Its position in Manifest.common names its files. */
export type CommonWord = [folded: string, games: number, firstYearOfEachPage: number[]];

export interface Manifest {
  /** Unix seconds. */
  crawledAt: number;
  firstYear: number;
  gameCount: number;
  /** All occurrences per year, for 1-grams, then 2-grams, and so on. */
  totals: number[][];
  common: CommonWord[];
  /** Every word that is among the TOP_REPLACEMENTS most common for some range of years. */
  top: ChartShard;
}

/** Games in release order. */
export interface NameBlock {
  appIds: number[];
  names: string[];
  /** Days since 1970-01-01, each stored as the gap from the one before. */
  days: number[];
  /**
   * Tokens for names in unspaced scripts, keyed by position. Browsers split those differently, so
   * the page must not split them itself.
   */
  phrases: Record<string, string[][]>;
}

export const TOP_REPLACEMENTS = 10;

/** The shard a folded word belongs to. */
export function shardOf(word: string): string {
  let hash = 2166136261;
  for (const char of word) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619);
  }
  return ((hash >>> 0) % SHARDS).toString(16).padStart(3, '0');
}

/** Replaces each value with its gap from the one before. The first is kept. */
export function toGaps(values: number[]): number[] {
  return values.map((value, i) => value - (i === 0 ? 0 : (values[i - 1] ?? 0)));
}

/** Undoes toGaps. */
export function fromGaps(gaps: number[]): number[] {
  let value = 0;
  return gaps.map((gap) => (value += gap));
}
