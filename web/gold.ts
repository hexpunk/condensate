/**
 * The gold data files that ship with the page. Games are numbered from 0 in release order, so a
 * sorted list of game numbers is already in release order, and years are just number ranges.
 */

/** N-grams of one length. `games[i]` belongs to `text[i]`. */
export interface GoldNgrams {
  text: string[];
  /** Ascending game numbers, each stored as the gap from the one before. A repeat within a name adds a gap of 0. */
  games: number[][];
}

/** ngrams.json: all that is needed to draw charts. */
export interface GoldIndex {
  /** Unix seconds. Also ties the two files together. */
  crawledAt: number;
  firstYear: number;
  /** The number of games released before each year from firstYear on, ending with the overall total. */
  yearOffsets: number[];
  unigrams: GoldNgrams;
  bigrams: GoldNgrams;
}

/** games.json: loaded separately, for the game lists. */
export interface GoldGames {
  crawledAt: number;
  appIds: number[];
  names: string[];
  /** Days since 1970-01-01, each stored as the gap from the one before. */
  days: number[];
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
