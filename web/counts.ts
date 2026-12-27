/** Counting and ranking that the indexer and the page must do alike, or `top/` would miss results. */

interface Counted {
  text: string;
  /** Per year. */
  occurrences: number[];
}

export function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** Adds up lists of yearly counts, with at least `years` years, so that none adds up to zeros. */
export function addYears(lists: number[][], years = 0): number[] {
  const totals = new Array<number>(years).fill(0);
  for (const list of lists) {
    // Faster than entries(), and this runs for every n-gram as it is indexed.
    for (let year = 0; year < list.length; year++) {
      totals[year] = (totals[year] ?? 0) + (list[year] ?? 0);
    }
  }
  return totals;
}

/** Sorts the most common first, and ties alphabetically, when the totals are already added up. */
export function byTotal(a: { text: string; total: number }, b: { text: string; total: number }) {
  return b.total - a.total || (a.text < b.text ? -1 : 1);
}

/** Sorts the most common first, and ties alphabetically. */
export function byFrequency(a: Counted, b: Counted): number {
  return byTotal(
    { text: a.text, total: sum(a.occurrences) },
    { text: b.text, total: sum(b.occurrences) },
  );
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
