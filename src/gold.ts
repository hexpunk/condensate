import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  chartPath,
  COMMON_PATH,
  commonPath,
  MANIFEST_PATH,
  namesPath,
  packDates,
  packYears,
  PAGE_GAMES,
  SHARD_NAMES,
  shardOf,
  TOP_PATH,
  TOP_REPLACEMENTS,
} from '../web/gold.ts';
import type { ChartShard, CommonWord, Manifest, NameBlock } from '../web/gold.ts';
import { fold, hasUnspacedScript, MAX_N, tokenizePhrases } from '../web/tokenize.ts';
import { GOLD_DIR, SILVER_PATH } from './paths.ts';

type GoldFile = Manifest | CommonWord[] | ChartShard | NameBlock;

interface Game {
  app_id: number;
  name: string;
  release_date: string;
  year: number;
}

interface Ngram {
  text: string;
  n: number;
  /** Per year, as is gamesPerYear. */
  occurrences: number[];
  gamesPerYear: number[];
  /** Positions in release order. */
  games: number[];
}

function subtract(a: number[], b: number[]): number[] {
  return a.map((value, i) => value - (b[i] ?? 0));
}

/** Finds the words that make the top ten for at least one range of years. */
function topWords(unigrams: Ngram[], years: number): Ngram[] {
  // Most common first. The sort keeps equal words in alphabetical order, so whichever word is met
  // first wins a tie, exactly as when the page ranks them.
  const words = unigrams
    .map((ngram) => {
      let total = 0;
      const running = [0, ...ngram.occurrences.map((count) => (total += count))];
      return { ngram, running, total };
    })
    .sort((a, b) => b.total - a.total);
  const found = new Set<Ngram>();
  for (let from = 0; from < years; from++) {
    for (let to = from + 1; to <= years; to++) {
      const best: { ngram: Ngram; count: number }[] = [];
      for (const { ngram, running, total } of words) {
        const toBeat = best[TOP_REPLACEMENTS - 1]?.count ?? 0;
        if (total <= toBeat) {
          break;
        }
        const count = (running[to] ?? 0) - (running[from] ?? 0);
        if (count > toBeat) {
          best.push({ ngram, count });
          best.sort((a, b) => b.count - a.count);
          best.length = Math.min(best.length, TOP_REPLACEMENTS);
        }
      }
      for (const { ngram } of best) {
        found.add(ngram);
      }
    }
  }
  return unigrams.filter((ngram) => found.has(ngram));
}

/** Packs the silver tables into the files the page loads, keyed by path. */
export function buildGold(silver: DatabaseSync): Map<string, GoldFile> {
  const { crawled_at: crawledAt } = silver.prepare('SELECT crawled_at FROM meta').get() as {
    crawled_at: number;
  };
  const games = silver
    .prepare('SELECT * FROM game ORDER BY release_date, app_id')
    .all() as unknown as Game[];
  const firstYear = games[0]?.year;
  const lastYear = games.at(-1)?.year;
  if (firstYear === undefined || lastYear === undefined) {
    throw new Error('The silver data has no games in it.');
  }
  const years = lastYear - firstYear + 1;
  const noCounts = (): number[] => Array.from({ length: years }, () => 0);
  const yearOf = (game: number): number => (games[game]?.year ?? firstYear) - firstYear;

  const ngrams = new Map<number, Ngram>();
  for (const row of silver.prepare('SELECT id, n, text FROM ngram').iterate()) {
    const { id, n, text } = row as { id: number; n: number; text: string };
    ngrams.set(id, { text, n, occurrences: noCounts(), gamesPerYear: noCounts(), games: [] });
  }
  for (const row of silver.prepare('SELECT * FROM ngram_year').iterate()) {
    const counts = row as { ngram_id: number; year: number; occurrences: number; games: number };
    const ngram = ngrams.get(counts.ngram_id);
    if (ngram) {
      ngram.occurrences[counts.year - firstYear] = counts.occurrences;
      ngram.gamesPerYear[counts.year - firstYear] = counts.games;
    }
  }
  const positions = new Map(games.map((game, i) => [game.app_id, i]));
  for (const row of silver.prepare('SELECT ngram_id, app_id FROM ngram_game').iterate()) {
    const { ngram_id, app_id } = row as { ngram_id: number; app_id: number };
    ngrams.get(ngram_id)?.games.push(positions.get(app_id) ?? 0);
  }
  const sorted = [...ngrams.values()].sort((a, b) => (a.text < b.text ? -1 : 1));

  const byFolded = Map.groupBy(sorted, (ngram) => fold(ngram.text));
  const foldedGames = (variants: Ngram[]): number[] =>
    [...new Set(variants.flatMap((variant) => variant.games))].sort((a, b) => a - b);
  const foldedRepeats = (variants: Ngram[]): number[] => {
    const repeats = noCounts().map((_, year) =>
      variants.reduce((sum, variant) => sum + (variant.occurrences[year] ?? 0), 0),
    );
    for (const game of foldedGames(variants)) {
      const year = yearOf(game);
      repeats[year] = (repeats[year] ?? 0) - 1;
    }
    return repeats;
  };
  const chartShard = (list: Ngram[]): ChartShard => {
    const shard: ChartShard = { ngrams: [], repeats: {}, foldedRepeats: {} };
    for (const { text, occurrences, gamesPerYear } of list) {
      shard.ngrams.push([text, packYears(occurrences)]);
      const repeats = packYears(subtract(occurrences, gamesPerYear));
      if (repeats.length > 0) {
        shard.repeats[text] = repeats;
      }
    }
    for (const folded of new Set(list.map((ngram) => fold(ngram.text)))) {
      const repeats = packYears(foldedRepeats(byFolded.get(folded) ?? []));
      if (repeats.length > 0) {
        shard.foldedRepeats[folded] = repeats;
      }
    }
    return shard;
  };

  const nameBlock = (list: number[]): NameBlock => {
    const rows = list.flatMap((game) => games[game] ?? []);
    const phrases: Record<string, string[][]> = {};
    for (const [i, row] of rows.entries()) {
      if (hasUnspacedScript(row.name)) {
        phrases[i] = tokenizePhrases(row.name);
      }
    }
    return {
      appIds: rows.map((row) => row.app_id),
      names: rows.map((row) => row.name),
      days: packDates(rows.map((row) => row.release_date)),
      phrases,
    };
  };

  const files = new Map<string, GoldFile>();

  // An n-gram goes under each of its words, so that a wildcard in any position needs one file.
  for (let n = 1; n <= MAX_N; n++) {
    const shards = new Map(SHARD_NAMES.map((shard) => [shard, [] as Ngram[]]));
    for (const ngram of sorted.filter((candidate) => candidate.n === n)) {
      for (const shard of new Set(fold(ngram.text).split(' ').map(shardOf))) {
        shards.get(shard)?.push(ngram);
      }
    }
    for (const [shard, list] of shards) {
      files.set(chartPath(n, shard), chartShard(list));
    }
  }

  const nameShards = new Map(SHARD_NAMES.map((shard) => [shard, new Set<number>()]));
  const common: CommonWord[] = [];
  for (const [word, variants] of byFolded) {
    if (variants[0]?.n !== 1) {
      continue;
    }
    const list = foldedGames(variants);
    if (list.length <= PAGE_GAMES) {
      const shard = nameShards.get(shardOf(word));
      for (const game of list) {
        shard?.add(game);
      }
      continue;
    }
    const pageYears = [];
    for (let start = 0; start < list.length; start += PAGE_GAMES) {
      const page = list.slice(start, start + PAGE_GAMES);
      files.set(commonPath(common.length, pageYears.length), nameBlock(page));
      pageYears.push(yearOf(page[0] ?? 0));
    }
    common.push([word, list.length, pageYears]);
  }
  for (const [shard, list] of nameShards) {
    files.set(namesPath(shard), nameBlock([...list].sort((a, b) => a - b)));
  }

  const totals = Array.from({ length: MAX_N }, noCounts);
  for (const row of silver.prepare('SELECT * FROM year_total').iterate()) {
    const { n, year, occurrences } = row as { n: number; year: number; occurrences: number };
    const counts = totals[n - 1];
    if (counts) {
      counts[year - firstYear] = occurrences;
    }
  }
  const unigrams = sorted.filter((ngram) => ngram.n === 1);
  files.set(COMMON_PATH, common);
  files.set(TOP_PATH, chartShard(topWords(unigrams, years)));
  files.set(MANIFEST_PATH, { crawledAt, firstYear, gameCount: games.length, totals });
  return files;
}

function main(): void {
  if (!existsSync(SILVER_PATH)) {
    throw new Error('There is no silver data yet. Run `npm run silver` first.');
  }
  const silver = new DatabaseSync(SILVER_PATH, { readOnly: true });
  const files = buildGold(silver);
  silver.close();
  rmSync(GOLD_DIR, { recursive: true, force: true });
  let bytes = 0;
  for (const [name, value] of files) {
    const path = join(GOLD_DIR, name);
    const json = JSON.stringify(value);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, json);
    bytes += Buffer.byteLength(json);
  }
  console.log(
    `Wrote ${files.size} files to ${GOLD_DIR}: ${(bytes / 1e6).toFixed(1)} MB before compression`,
  );
}

if (import.meta.main) {
  main();
}
