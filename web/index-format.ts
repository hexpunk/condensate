/**
 * The format of the search index that ships with the page. It is split so a visitor downloads only
 * what a search needs.
 *
 *   manifest.json           built into index.html
 *   common.json             the words that have files in common/
 *   top/<n>.json            yearly counts for a search of only wildcards, like * or * *
 *   top/start-<n>.json      the same for _START_ * and _START_ * *, and end-<n>.json for _END_
 *   chart/<n>/<shard>.json  yearly counts of n-grams of length n containing the words whose hash is <shard>
 *   chart/edge-<n>/<shard>.json  the same for n-grams at the start or end of a name
 *   names/<shard>.json      the games containing those words, except common words
 *   common/<position>-<page>.json  the games containing one common word, a page at a time
 *
 * Years are counted from Manifest.firstYear. "Folded" means lower-cased.
 */

import { END, fold, isEdge, MAX_N, START } from './tokenize.ts';

const SHARDS = 1024;
const MS_PER_DAY = 86_400_000;
export const PAGE_GAMES = 200;

/** Counts for the years that have any: year, count, year, count, and so on. */
export type YearCounts = number[];

export interface ChartShard {
  /** N-grams of one length. Repeats are occurrences beyond the first in each game. */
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
  /** What to divide by, per year: all 1-grams, all 2-grams and so on, and lastly all names. */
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

/** For runs of letters in unspaced scripts that names have, the words they were split into. */
export type SegmentsFile = [run: string, words: string[]][];

/**
 * The SegmentsFile holding a run. There are fewer of these than of other shards, since a run is
 * small: a file holds about a hundred.
 */
export function segmentsPath(run: string): string {
  return SEGMENTS_PATHS[hashOf(run) % SEGMENTS_PATHS.length] ?? '';
}

export const SEGMENTS_PATHS = Array.from(
  { length: 64 },
  (_, i) => `segments/${i.toString(16).padStart(2, '0')}.json`,
);

export const TOP_REPLACEMENTS = 10;

export const SHARD_NAMES = Array.from({ length: SHARDS }, (_, i) =>
  i.toString(16).padStart(3, '0'),
);

/** A hash of a word, whatever its capitalization. */
function hashOf(word: string): number {
  let hash = 2166136261;
  for (const char of fold(word)) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619);
  }
  return hash >>> 0;
}

/** The shard a word belongs to, whatever its capitalization. */
export function shardOf(word: string): string {
  return SHARD_NAMES[hashOf(word) % SHARDS] ?? '';
}

export const MANIFEST_PATH = 'manifest.json';

/** A list of every CommonWord. */
export const COMMON_PATH = 'common.json';

type Phrase = (string | null)[];

function lengthOf(phrase: Phrase): number {
  return phrase.filter((token) => !isEdge(token)).length;
}

/** Every kind of phrase there is, written as wildcards: each length, alone or at an edge. */
export const PHRASE_SHAPES: Phrase[] = Array.from({ length: MAX_N }, (_, i) => {
  const words = Array.from({ length: i + 1 }, () => null);
  return [words, [START, ...words], [...words, END]];
}).flat();

/**
 * For a phrase of only wildcards, a ChartShard of every n-gram that fits it and is among the
 * TOP_REPLACEMENTS most common for some range of years, whether or not capitalization counts.
 */
export function topPath(phrase: Phrase): string {
  const edge = phrase[0] === START ? 'start-' : phrase.at(-1) === END ? 'end-' : '';
  return `top/${edge}${lengthOf(phrase)}.json`;
}

/** The ChartShard for phrases like this one that contain a word from the shard. */
export function chartPath(phrase: Phrase, shard: string): string {
  return `chart/${phrase.some(isEdge) ? 'edge-' : ''}${lengthOf(phrase)}/${shard}.json`;
}

/** The position in Manifest.totals of what a phrase is measured against. */
export function totalOf(phrase: Phrase): number {
  return phrase.some(isEdge) ? MAX_N : lengthOf(phrase) - 1;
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
  const counts = new Array<number>(years).fill(0);
  for (let i = 0; i < pairs.length; i += 2) {
    counts[pairs[i] ?? 0] = pairs[i + 1] ?? 0;
  }
  return counts;
}

/** The year of a YYYY-MM-DD date. */
export function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

/**
 * Compares two games in release order, the order of every list of games: by YYYY-MM-DD date, then
 * by app. The page merges lists in this order, so it must be the one the indexer wrote them in.
 */
export function releaseOrder(aDate: string, aApp: number, bDate: string, bApp: number): number {
  return aDate < bDate ? -1 : aDate > bDate ? 1 : aApp - bApp;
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
