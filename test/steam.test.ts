import { expect, test } from 'vitest';
import { releaseDate } from '../src/steam.ts';

const NOW = Date.parse('2024-01-01T20:00:00Z') / 1000;

test('gives the release date in Pacific time, as the store does', () => {
  const release = { steam_release_date: Date.parse('2019-07-27T06:28:00Z') / 1000 };
  expect(releaseDate(release, NOW)).toBe('2019-07-26');
});

test('gives no date for games that are not out', () => {
  expect(releaseDate({}, NOW)).toBe(null);
  expect(releaseDate({ steam_release_date: NOW + 9 }, NOW)).toBe(null);
  expect(releaseDate({ steam_release_date: NOW - 9, is_coming_soon: true }, NOW)).toBe(null);
});
