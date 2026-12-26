/** Counting and ranking that the indexer and the page must do alike, or `top/` would miss results. */

interface Counted {
  text: string;
  /** Per year. */
  occurrences: number[];
}

export function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** Adds up lists of yearly counts. */
export function addYears(lists: number[][]): number[] {
  const [first = [], ...others] = lists;
  const totals = [...first];
  for (const list of others) {
    for (const [year, count] of list.entries()) {
      totals[year] = (totals[year] ?? 0) + count;
    }
  }
  return totals;
}

/** Sorts the most common first, and ties alphabetically. */
export function byFrequency(a: Counted, b: Counted): number {
  return sum(b.occurrences) - sum(a.occurrences) || (a.text < b.text ? -1 : 1);
}

/** Counts every capitalization of an n-gram as one, named after the most common. */
export function mergeCase<T extends Counted>(variants: T[]): Counted & { variants: T[] } {
  const sorted = variants.toSorted(byFrequency);
  return {
    text: sorted[0]?.text ?? '',
    occurrences: addYears(sorted.map((variant) => variant.occurrences)),
    variants: sorted,
  };
}
