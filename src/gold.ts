import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { PAGE_GAMES, SHARDS, shardOf, toGaps, TOP_REPLACEMENTS } from '../web/gold.ts';
import type { ChartShard, CommonWord, Manifest, NameBlock, YearCounts } from '../web/gold.ts';
import { fold, hasUnspacedScript, MAX_N, tokenizePhrases } from '../web/tokenize.ts';
import { GOLD_DIR, SILVER_PATH } from './paths.ts';

const MS_PER_DAY = 86_400_000;

interface Game {
  app_id: number;
  name: string;
  release_date: string;
  year: number;
}

interface Ngram {
  text: string;
  n: number;
  /** Per year. */
  occurrences: number[];
  /** Positions in release order. */
  games: number[];
}

function pairs(counts: number[]): YearCounts {
  return counts.flatMap((count, year) => (count > 0 ? [year, count] : []));
}

/** Finds the words that make the top ten for at least one range of years. */
function topWords(unigrams: Ngram[], years: number): Ngram[] {
  const running = unigrams.map((ngram) => {
    let sum = 0;
    return [0, ...ngram.occurrences.map((count) => (sum += count))];
  });
  const found = new Set<number>();
  for (let from = 0; from < years; from++) {
    for (let to = from + 1; to <= years; to++) {
      let best: { i: number; count: number }[] = [];
      for (const [i, sums] of running.entries()) {
        const count = (sums[to] ?? 0) - (sums[from] ?? 0);
        const last = best[TOP_REPLACEMENTS - 1];
        // Keep ties, so that breaking them is left to the page.
        if (count > 0 && (!last || count >= last.count)) {
          best.push({ i, count });
          best.sort((a, b) => b.count - a.count);
          const cutoff = best[TOP_REPLACEMENTS - 1]?.count ?? 0;
          best = best.filter((entry) => entry.count >= cutoff);
        }
      }
      // Very early years have hundreds of words tied on one occurrence. Those come from `running`
      // order, which is alphabetical like the page's own final tie-break.
      const total = (i: number): number => running[i]?.[years] ?? 0;
      best.sort((a, b) => b.count - a.count || total(b.i) - total(a.i) || a.i - b.i);
      for (const { i } of best.slice(0, TOP_REPLACEMENTS)) {
        found.add(i);
      }
    }
  }
  return unigrams.filter((_, i) => found.has(i));
}

/** Packs the silver tables into the files the page loads, keyed by path. */
export function buildGold(silver: DatabaseSync): Map<string, Manifest | ChartShard | NameBlock> {
  const meta = silver.prepare("SELECT value FROM meta WHERE key = 'crawled_at'").get() as {
    value: string;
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
  const add = (counts: number[], year: number, amount: number): void => {
    counts[year] = (counts[year] ?? 0) + amount;
  };
  const yearOf = (game: number): number => (games[game]?.year ?? firstYear) - firstYear;

  const ngrams = new Map<number, Ngram>();
  for (const row of silver.prepare('SELECT id, n, text FROM ngram').iterate()) {
    const { id, n, text } = row as { id: number; n: number; text: string };
    ngrams.set(id, { text, n, occurrences: noCounts(), games: [] });
  }
  const positions = new Map(games.map((game, i) => [game.app_id, i]));
  for (const row of silver.prepare('SELECT * FROM ngram_game').iterate()) {
    const { ngram_id, app_id, occurrences } = row as {
      ngram_id: number;
      app_id: number;
      occurrences: number;
    };
    const ngram = ngrams.get(ngram_id);
    const game = positions.get(app_id);
    if (ngram && game !== undefined) {
      ngram.games.push(game);
      add(ngram.occurrences, yearOf(game), occurrences);
    }
  }
  const sorted = [...ngrams.values()].sort((a, b) => (a.text < b.text ? -1 : 1));

  /** Occurrences minus distinct games, per year. */
  const repeats = (occurrences: number[], distinct: Iterable<number>): YearCounts => {
    const extra = [...occurrences];
    for (const game of distinct) {
      add(extra, yearOf(game), -1);
    }
    return pairs(extra);
  };

  const byFolded = Map.groupBy(sorted, (ngram) => fold(ngram.text));
  const foldedGames = (variants: Ngram[]): number[] =>
    [...new Set(variants.flatMap((variant) => variant.games))].sort((a, b) => a - b);
  const chartShard = (list: Ngram[]): ChartShard => {
    const shard: ChartShard = { ngrams: [], repeats: {}, foldedRepeats: {} };
    for (const ngram of list) {
      shard.ngrams.push([ngram.text, pairs(ngram.occurrences)]);
      const own = repeats(ngram.occurrences, ngram.games);
      if (own.length > 0) {
        shard.repeats[ngram.text] = own;
      }
    }
    for (const folded of new Set(list.map((ngram) => fold(ngram.text)))) {
      const variants = byFolded.get(folded) ?? [];
      const occurrences = noCounts();
      for (const variant of variants) {
        variant.occurrences.forEach((count, year) => {
          add(occurrences, year, count);
        });
      }
      const across = repeats(occurrences, foldedGames(variants));
      if (across.length > 0) {
        shard.foldedRepeats[folded] = across;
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
      days: toGaps(rows.map((row) => Date.parse(row.release_date) / MS_PER_DAY)),
      phrases,
    };
  };

  const files = new Map<string, Manifest | ChartShard | NameBlock>();
  const chartShards = new Map<string, Ngram[]>();
  const nameShards = new Map<string, Set<number>>();
  for (let i = 0; i < SHARDS; i++) {
    const shard = i.toString(16).padStart(3, '0');
    chartShards.set(shard, []);
    nameShards.set(shard, new Set());
  }
  // An n-gram goes under each of its words, so that a wildcard in any position needs one file.
  for (const ngram of sorted) {
    for (const shard of new Set(fold(ngram.text).split(' ').map(shardOf))) {
      chartShards.get(shard)?.push(ngram);
    }
  }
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
      files.set(
        `common/${common.length}-${pageYears.length}.json`,
        nameBlock(list.slice(start, start + PAGE_GAMES)),
      );
      pageYears.push(yearOf(list[start] ?? 0));
    }
    common.push([word, list.length, pageYears]);
  }
  for (const [shard, list] of chartShards) {
    files.set(`chart/${shard}.json`, chartShard(list));
  }
  for (const [shard, list] of nameShards) {
    files.set(`names/${shard}.json`, nameBlock([...list].sort((a, b) => a - b)));
  }

  const totals = Array.from({ length: MAX_N }, noCounts);
  for (const ngram of sorted) {
    const counts = totals[ngram.n - 1];
    ngram.occurrences.forEach((count, year) => {
      if (counts) {
        add(counts, year, count);
      }
    });
  }
  const unigrams = sorted.filter((ngram) => ngram.n === 1);
  files.set('manifest.json', {
    crawledAt: Number(meta.value),
    firstYear,
    gameCount: games.length,
    totals,
    common,
    top: chartShard(topWords(unigrams, years)),
  });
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

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
