import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { toGaps } from '../web/gold.ts';
import type { GoldGames, GoldIndex, GoldNgrams } from '../web/gold.ts';
import { GOLD_DIR, SILVER_PATH } from './paths.ts';

const MS_PER_DAY = 86_400_000;

/** Packs the silver tables into the two files the page loads. */
export function buildGold(silver: DatabaseSync): { index: GoldIndex; games: GoldGames } {
  const meta = silver.prepare("SELECT value FROM meta WHERE key = 'crawled_at'").get() as { value: string };
  const crawledAt = Number(meta.value);
  const games = silver
    .prepare('SELECT app_id, name, release_date, year FROM game ORDER BY release_date, app_id')
    .all() as { app_id: number; name: string; release_date: string; year: number }[];
  const firstYear = games[0]?.year;
  const lastYear = games.at(-1)?.year;
  if (firstYear === undefined || lastYear === undefined) {
    throw new Error('The silver data has no games in it.');
  }

  const yearOffsets = [];
  for (let year = firstYear; year <= lastYear; year++) {
    yearOffsets.push(games.findIndex((game) => game.year >= year));
  }
  yearOffsets.push(games.length);

  const numbers = new Map(games.map((game, i) => [game.app_id, i]));
  const postings = new Map<number, number[]>();
  for (const row of silver.prepare('SELECT ngram_id, app_id, occurrences FROM ngram_game').iterate()) {
    const { ngram_id, app_id, occurrences } = row as { ngram_id: number; app_id: number; occurrences: number };
    let list = postings.get(ngram_id);
    if (!list) {
      list = [];
      postings.set(ngram_id, list);
    }
    for (let i = 0; i < occurrences; i++) {
      list.push(numbers.get(app_id) ?? 0);
    }
  }

  const pack = (n: number): GoldNgrams => {
    const rows = silver.prepare('SELECT id, text FROM ngram WHERE n = ? ORDER BY text').all(n) as {
      id: number;
      text: string;
    }[];
    return {
      text: rows.map((row) => row.text),
      games: rows.map((row) => toGaps((postings.get(row.id) ?? []).sort((a, b) => a - b))),
    };
  };
  return {
    index: { crawledAt, firstYear, yearOffsets, unigrams: pack(1), bigrams: pack(2) },
    games: {
      crawledAt,
      appIds: games.map((game) => game.app_id),
      names: games.map((game) => game.name),
      days: toGaps(games.map((game) => Date.parse(game.release_date) / MS_PER_DAY)),
    },
  };
}

function main(): void {
  if (!existsSync(SILVER_PATH)) {
    throw new Error('There is no silver data yet. Run `npm run silver` first.');
  }
  const silver = new DatabaseSync(SILVER_PATH, { readOnly: true });
  const { index, games } = buildGold(silver);
  silver.close();
  mkdirSync(GOLD_DIR, { recursive: true });
  for (const [name, value] of Object.entries({ 'ngrams.json': index, 'games.json': games })) {
    const json = JSON.stringify(value);
    const path = join(GOLD_DIR, name);
    writeFileSync(path, json);
    const megabytes = (bytes: number): string => (bytes / 1e6).toFixed(1);
    console.log(`Wrote ${path}: ${megabytes(Buffer.byteLength(json))} MB, ${megabytes(gzipSync(json).length)} MB gzipped`);
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
