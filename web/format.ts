/** How the page writes numbers and years. */

/** A year, or a range of years. */
export function formatYears(from: number, to: number): string {
  return from === to ? String(from) : `${from}–${to}`;
}

/** Whether a game count is exact. At most one game can't be counted twice. */
export function isExact(count: number, exact: boolean): boolean {
  return exact || count <= 1;
}

export function formatGames(count: number, exact: boolean): string {
  const prefix = isExact(count, exact) ? '' : 'up to ';
  return `${prefix}${count.toLocaleString()} ${count === 1 ? 'game' : 'games'}`;
}

export function formatShare(value: number | null): string {
  if (value === null) {
    return 'no data';
  }
  const percent = value * 100;
  const size = Math.abs(percent);
  const digits =
    size === 0 || size >= 100 ? 0 : Math.min(6, Math.max(1, 2 - Math.floor(Math.log10(size))));
  return `${percent.toFixed(digits)}%`;
}
