import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { addYears, byFrequency, mergeCase, sum } from '../web/counts.ts';
import {
  chartPath,
  COMMON_PATH,
  commonPath,
  MANIFEST_PATH,
  namesPath,
  packDates,
  packYears,
  PAGE_GAMES,
  PHRASE_SHAPES,
  releaseOrder,
  SEGMENTS_PATHS,
  segmentsPath,
  SHARD_NAMES,
  shardOf,
  TOP_REPLACEMENTS,
  topPath,
  totalOf,
  yearOf,
} from '../web/index-format.ts';
import type {
  ChartShard,
  CommonWord,
  Manifest,
  NameBlock,
  SegmentsFile,
  YearCounts,
} from '../web/index-format.ts';
import {
  fold,
  hasUnspacedScript,
  isEdge,
  MAX_N,
  ngramsOf,
  segmentRuns,
  tokenizePhrases,
  wordsOf,
} from '../web/tokenize.ts';
import { INDEX_DIR, RAW_PATH } from './paths.ts';
import { releaseDate } from './steam.ts';
import type { SteamGame, SteamRelease } from './steam.ts';

type IndexFile = Manifest | CommonWord[] | ChartShard | NameBlock | SegmentsFile;

interface Game {
  appId: number;
  name: string;
  /** YYYY-MM-DD */
  date: string;
  /** Counted from the first year of the data. */
  year: number;
}

interface Ngram {
  text: string;
  /** The text with capitalization ignored, worked out once since grouping needs it often. */
  folded: string;
  tokens: string[];
  /** Per year. */
  occurrences: number[];
  /** Positions in release order. */
  games: number[];
}

/** Finds the n-grams that make the top ten for at least one range of years. */
function topNgrams<T extends { text: string; occurrences: number[] }>(
  ngrams: T[],
  years: number,
): T[] {
  // Whichever is met first wins a tie, as when the page ranks them.
  const ranked = ngrams.toSorted(byFrequency).map((ngram) => {
    let total = 0;
    const running = [0, ...ngram.occurrences.map((count) => (total += count))];
    return { ngram, running, total };
  });
  const found = new Set<T>();
  for (let from = 0; from < years; from++) {
    for (let to = from + 1; to <= years; to++) {
      const best: { ngram: T; count: number }[] = [];
      for (const { ngram, running, total } of ranked) {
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
  return ngrams.filter((ngram) => found.has(ngram));
}

/** Lists the games that have a name and were out as of `now`, in release order. */
function releasedGames(source: SteamGame[], now: number): Omit<Game, 'year'>[] {
  return source
    .flatMap(({ appId, name, release }) => {
      const date = releaseDate(release, now);
      return date === null || name.trim() === '' ? [] : [{ appId, name: name.trim(), date }];
    })
    .sort((a, b) => releaseOrder(a.date, a.appId, b.date, b.appId));
}

/**
 * Every chart file there is. Phrases at either edge share theirs, so the paths are worked out once,
 * without repeats.
 */
const CHART_PATHS = [
  ...new Set(PHRASE_SHAPES.flatMap((shape) => SHARD_NAMES.map((shard) => chartPath(shape, shard)))),
];

/** Turns the games Steam lists into the files the page loads, keyed by path. */
export function buildIndex(source: SteamGame[], crawledAt: number): Map<string, IndexFile> {
  const released = releasedGames(source, crawledAt);
  const first = released[0];
  const last = released.at(-1);
  if (!first || !last) {
    throw new Error('None of the games in the raw data are released.');
  }
  const firstYear = yearOf(first.date);
  const years = yearOf(last.date) - firstYear + 1;
  const games: Game[] = released.map((game) => ({ ...game, year: yearOf(game.date) - firstYear }));
  const noCounts = (): number[] => new Array<number>(years).fill(0);
  const add = (counts: number[], year: number, amount: number): void => {
    counts[year] = (counts[year] ?? 0) + amount;
  };

  const ngrams = new Map<string, Ngram>();
  const totals = Array.from({ length: MAX_N + 1 }, noCounts);
  for (const [position, { name, year }] of games.entries()) {
    const phrases = tokenizePhrases(name);
    for (const tokens of ngramsOf(phrases)) {
      const text = tokens.join(' ');
      let ngram = ngrams.get(text);
      if (!ngram) {
        ngram = { text, folded: fold(text), tokens, occurrences: noCounts(), games: [] };
        ngrams.set(text, ngram);
      }
      if (ngram.games.at(-1) !== position) {
        ngram.games.push(position);
      }
      add(ngram.occurrences, year, 1);
      if (!tokens.some(isEdge)) {
        add(totals[totalOf(tokens)] ?? [], year, 1);
      }
    }
    if (phrases.length > 0) {
      add(totals[MAX_N] ?? [], year, 1);
    }
  }
  const sorted = [...ngrams.values()].sort((a, b) => (a.text < b.text ? -1 : 1));

  const byFolded = Map.groupBy(sorted, (ngram) => ngram.folded);
  /** A list's n-grams grouped by capitalization, as byFolded groups them. */
  const byCase = (list: Ngram[]): Ngram[][] =>
    [...new Set(list.map((ngram) => ngram.folded))].map((folded) => byFolded.get(folded) ?? []);
  const allGames = (group: Ngram[]): number[] =>
    group.length === 1
      ? (group[0]?.games ?? [])
      : [...new Set(group.flatMap((ngram) => ngram.games))].sort((a, b) => a - b);
  /** Occurrences beyond the first in each game, counting the whole group as one n-gram. */
  const repeatsOf = (group: Ngram[]): YearCounts => {
    const positions = allGames(group);
    const repeats = addYears(group.map((ngram) => ngram.occurrences));
    if (sum(repeats) === positions.length) {
      return [];
    }
    for (const position of positions) {
      add(repeats, games[position]?.year ?? 0, -1);
    }
    return packYears(repeats);
  };
  const chartShard = (list: Ngram[]): ChartShard => {
    const shard: ChartShard = { ngrams: [], foldedRepeats: [] };
    // Most shards of a small index are empty.
    if (list.length === 0) {
      return shard;
    }
    for (const ngram of list) {
      const occurrences = packYears(ngram.occurrences);
      const repeats = repeatsOf([ngram]);
      shard.ngrams.push(
        repeats.length > 0 ? [ngram.text, occurrences, repeats] : [ngram.text, occurrences],
      );
    }
    for (const group of byCase(list)) {
      const repeats = repeatsOf(group);
      if (repeats.length > 0 && group[0]) {
        shard.foldedRepeats.push([group[0].folded, repeats]);
      }
    }
    return shard;
  };

  const nameBlock = (list: number[]): NameBlock => {
    const rows = list.flatMap((game) => games[game] ?? []);
    const phrases: Record<string, string[][]> = {};
    for (const [i, row] of rows.entries()) {
      // As the tokenizer sees it, since normalizing can turn other characters into these scripts,
      // as ㍿ becomes 株式会社.
      if (hasUnspacedScript(row.name.normalize('NFKC'))) {
        phrases[i] = tokenizePhrases(row.name);
      }
    }
    return {
      appIds: rows.map((row) => row.appId),
      names: rows.map((row) => row.name),
      days: packDates(rows.map((row) => row.date)),
      phrases,
    };
  };

  const files = new Map<string, IndexFile>();

  // Every file a search can ask for is written, even an empty one, so that no search fails to load
  // one, as for an unknown word or for "* *" when no name has two words.
  const shards = new Map(CHART_PATHS.map((path) => [path, [] as Ngram[]]));
  const tops = new Map(PHRASE_SHAPES.map((shape) => [topPath(shape), [] as Ngram[]]));
  for (const ngram of sorted) {
    tops.get(topPath(ngram.tokens))?.push(ngram);
    // An n-gram goes under each of its words, so that a wildcard in any position needs one file.
    for (const shard of new Set(wordsOf(ngram.tokens).map(shardOf))) {
      shards.get(chartPath(ngram.tokens, shard))?.push(ngram);
    }
  }
  for (const [path, list] of shards) {
    files.set(path, chartShard(list));
  }
  for (const [path, list] of tops) {
    const top = new Set([
      ...topNgrams(list, years),
      ...topNgrams(byCase(list).map(mergeCase), years).flatMap((merged) => merged.variants),
    ]);
    files.set(path, chartShard(list.filter((ngram) => top.has(ngram))));
  }

  // How each run of an unspaced script in the names was split, for the page to split searches alike.
  const segments = new Map(SEGMENTS_PATHS.map((path) => [path, new Map<string, string[]>()]));
  for (const { name } of games) {
    if (hasUnspacedScript(name.normalize('NFKC'))) {
      for (const [run, words] of segmentRuns(name)) {
        segments.get(segmentsPath(run))?.set(run, words);
      }
    }
  }
  for (const [path, runs] of segments) {
    files.set(
      path,
      [...runs].sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  }

  const nameShards = new Map(SHARD_NAMES.map((shard) => [shard, new Set<number>()]));
  const common: CommonWord[] = [];
  for (const [word, variants] of byFolded) {
    if (variants[0]?.tokens.length !== 1) {
      continue;
    }
    const list = allGames(variants);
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
      pageYears.push(games[page[0] ?? 0]?.year ?? 0);
    }
    common.push([word, list.length, pageYears]);
  }
  for (const [shard, list] of nameShards) {
    files.set(namesPath(shard), nameBlock([...list].sort((a, b) => a - b)));
  }

  files.set(COMMON_PATH, common);
  files.set(MANIFEST_PATH, { crawledAt, firstYear, gameCount: games.length, totals });
  return files;
}

function main(): void {
  if (!existsSync(RAW_PATH)) {
    throw new Error('There is no raw data yet. Run `npm run crawl` first.');
  }
  const raw = new DatabaseSync(RAW_PATH, { readOnly: true });
  const crawl = raw.prepare('SELECT MAX(started_at) AS at FROM crawl').get() as { at: number };
  const rows = raw.prepare('SELECT app_id, name, release_json FROM app').all() as {
    app_id: number;
    name: string;
    release_json: string;
  }[];
  raw.close();
  const files = buildIndex(
    rows.map((row) => ({
      appId: row.app_id,
      name: row.name,
      release: JSON.parse(row.release_json) as SteamRelease,
    })),
    crawl.at,
  );
  const bytes = writeIndex(files, INDEX_DIR);
  console.log(
    `Wrote ${files.size} files to ${INDEX_DIR}: ${(bytes / 1e6).toFixed(1)} MB before compression`,
  );
}

/** Replaces what is in a folder with the files of an index. Returns how many bytes they are. */
export function writeIndex(files: Map<string, IndexFile>, folder: string): number {
  rmSync(folder, { recursive: true, force: true });
  let bytes = 0;
  for (const [name, value] of files) {
    const path = join(folder, name);
    const json = JSON.stringify(value);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, json);
    bytes += Buffer.byteLength(json);
  }
  return bytes;
}

if (import.meta.main) {
  main();
}
