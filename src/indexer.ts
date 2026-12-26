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
  TOP_REPLACEMENTS,
  topPath,
} from '../web/index-format.ts';
import type {
  ChartShard,
  CommonWord,
  Manifest,
  NameBlock,
  YearCounts,
} from '../web/index-format.ts';
import {
  END,
  fold,
  hasUnspacedScript,
  isEdge,
  kindOf,
  KINDS,
  ngramsOf,
  START,
  tokenizePhrases,
} from '../web/tokenize.ts';
import type { Kind } from '../web/tokenize.ts';
import { INDEX_DIR, RAW_PATH } from './paths.ts';
import { releaseDate } from './steam.ts';
import type { SteamGame, SteamRelease } from './steam.ts';

type IndexFile = Manifest | CommonWord[] | ChartShard | NameBlock;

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
  kind: Kind;
  /** Per year. */
  occurrences: number[];
  /** Positions in release order. */
  games: Set<number>;
}

/** Finds the n-grams that make the top ten for at least one range of years. */
function topNgrams<T extends { occurrences: number[] }>(ngrams: T[], years: number): T[] {
  // Most common first. The sort keeps equal n-grams in alphabetical order, so whichever is met
  // first wins a tie, exactly as when the page ranks them.
  const ranked = ngrams
    .map((ngram) => {
      let total = 0;
      const running = [0, ...ngram.occurrences.map((count) => (total += count))];
      return { ngram, running, total };
    })
    .sort((a, b) => b.total - a.total);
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

/** Counts all capitalizations of an n-gram as one, in alphabetical order of the most common. */
function mergeCase(ngrams: Ngram[]) {
  const total = (ngram: Ngram): number => ngram.occurrences.reduce((sum, count) => sum + count, 0);
  return [...Map.groupBy(ngrams, (ngram) => fold(ngram.text)).values()]
    .map((variants) => ({
      text: variants.reduce((best, ngram) => (total(ngram) > total(best) ? ngram : best)).text,
      occurrences: variants.reduce(
        (sums, ngram) => sums.map((sum, year) => sum + (ngram.occurrences[year] ?? 0)),
        variants[0]?.occurrences.map(() => 0) ?? [],
      ),
      variants,
    }))
    .sort((a, b) => (a.text < b.text ? -1 : 1));
}

/** Lists the games that have a name and were out as of `now`, in release order. */
function releasedGames(source: SteamGame[], now: number): Omit<Game, 'year'>[] {
  return source
    .flatMap(({ appId, name, release }) => {
      const date = releaseDate(release, now);
      return date === null || name.trim() === '' ? [] : [{ appId, name: name.trim(), date }];
    })
    .sort((a, b) => (a.date === b.date ? a.appId - b.appId : a.date < b.date ? -1 : 1));
}

/** Turns the games Steam lists into the files the page loads, keyed by path. */
export function buildIndex(source: SteamGame[], crawledAt: number): Map<string, IndexFile> {
  const released = releasedGames(source, crawledAt);
  const yearIn = (date: string | undefined): number => Number(date?.slice(0, 4));
  const firstYear = yearIn(released[0]?.date);
  const years = yearIn(released.at(-1)?.date) - firstYear + 1;
  if (Number.isNaN(years)) {
    throw new Error('None of the games in the raw data are released.');
  }
  const games: Game[] = released.map((game) => ({ ...game, year: yearIn(game.date) - firstYear }));
  const noCounts = (): number[] => Array.from({ length: years }, () => 0);
  const add = (counts: number[], year: number, amount: number): void => {
    counts[year] = (counts[year] ?? 0) + amount;
  };

  const ngrams = new Map<string, Ngram>();
  const totals = KINDS.map(noCounts);
  for (const [position, { name, year }] of games.entries()) {
    for (const tokens of ngramsOf(tokenizePhrases(name))) {
      const text = tokens.join(' ');
      let ngram = ngrams.get(text);
      if (!ngram) {
        ngram = { text, kind: kindOf(tokens), occurrences: noCounts(), games: new Set() };
        ngrams.set(text, ngram);
      }
      ngram.games.add(position);
      add(ngram.occurrences, year, 1);
      // A name has both a start and an end, but is only one name.
      if (tokens.at(-1) !== END) {
        add(totals[KINDS.indexOf(ngram.kind)] ?? [], year, 1);
      }
    }
  }
  const sorted = [...ngrams.values()].sort((a, b) => (a.text < b.text ? -1 : 1));

  const byFolded = Map.groupBy(sorted, (ngram) => fold(ngram.text));
  const allGames = (group: Ngram[]): number[] =>
    [...new Set(group.flatMap((ngram) => [...ngram.games]))].sort((a, b) => a - b);
  /** Occurrences beyond the first in each game, counting the whole group as one n-gram. */
  const repeatsOf = (group: Ngram[]): YearCounts => {
    const positions = allGames(group);
    const total = group
      .flatMap((ngram) => ngram.occurrences)
      .reduce((sum, count) => sum + count, 0);
    if (total === positions.length) {
      return [];
    }
    const repeats = noCounts();
    for (const { occurrences } of group) {
      for (const [year, count] of occurrences.entries()) {
        add(repeats, year, count);
      }
    }
    for (const position of positions) {
      add(repeats, games[position]?.year ?? 0, -1);
    }
    return packYears(repeats);
  };
  const chartShard = (list: Ngram[]): ChartShard => {
    const shard: ChartShard = { ngrams: [], foldedRepeats: [] };
    for (const ngram of list) {
      const occurrences = packYears(ngram.occurrences);
      const repeats = repeatsOf([ngram]);
      shard.ngrams.push(
        repeats.length > 0 ? [ngram.text, occurrences, repeats] : [ngram.text, occurrences],
      );
    }
    for (const folded of new Set(list.map((ngram) => fold(ngram.text)))) {
      const repeats = repeatsOf(byFolded.get(folded) ?? []);
      if (repeats.length > 0) {
        shard.foldedRepeats.push([folded, repeats]);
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
      appIds: rows.map((row) => row.appId),
      names: rows.map((row) => row.name),
      days: packDates(rows.map((row) => row.date)),
      phrases,
    };
  };

  const files = new Map<string, IndexFile>();

  // An n-gram goes under each of its words, so that a wildcard in any position needs one file.
  for (const kind of KINDS) {
    const shards = new Map(SHARD_NAMES.map((shard) => [shard, [] as Ngram[]]));
    for (const ngram of sorted.filter((candidate) => candidate.kind === kind)) {
      const words = ngram.text.split(' ').filter((token) => !isEdge(token));
      for (const shard of new Set(words.map((word) => shardOf(fold(word))))) {
        shards.get(shard)?.push(ngram);
      }
    }
    for (const [shard, list] of shards) {
      files.set(chartPath(kind, shard), chartShard(list));
    }
  }

  const topLists = {
    1: sorted.filter((ngram) => ngram.kind === '1'),
    2: sorted.filter((ngram) => ngram.kind === '2'),
    start: sorted.filter((ngram) => ngram.text.startsWith(START)),
    end: sorted.filter((ngram) => ngram.text.endsWith(END)),
  };
  for (const name of ['1', '2', 'start', 'end'] as const) {
    const list = topLists[name];
    const top = new Set([
      ...topNgrams(list, years),
      ...topNgrams(mergeCase(list), years).flatMap((merged) => merged.variants),
    ]);
    files.set(topPath(name), chartShard(list.filter((ngram) => top.has(ngram))));
  }

  const nameShards = new Map(SHARD_NAMES.map((shard) => [shard, new Set<number>()]));
  const common: CommonWord[] = [];
  for (const [word, variants] of byFolded) {
    if (variants[0]?.kind !== '1') {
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
  rmSync(INDEX_DIR, { recursive: true, force: true });
  let bytes = 0;
  for (const [name, value] of files) {
    const path = join(INDEX_DIR, name);
    const json = JSON.stringify(value);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, json);
    bytes += Buffer.byteLength(json);
  }
  console.log(
    `Wrote ${files.size} files to ${INDEX_DIR}: ${(bytes / 1e6).toFixed(1)} MB before compression`,
  );
}

if (import.meta.main) {
  main();
}
