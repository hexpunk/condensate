import { buildIndex } from '../src/indexer.ts';
import type { SteamGame } from '../src/steam.ts';
import { Engine } from '../web/engine.ts';
import { COMMON_PATH, MANIFEST_PATH } from '../web/index-format.ts';
import type { Manifest } from '../web/index-format.ts';

export interface TestGame {
  appId: number;
  name: string;
  /** The release date as YYYY-MM-DD. */
  date: string;
  soon?: boolean;
}

/** Unix seconds at a time of day that is the same date in Pacific time, as Steam's store shows it. */
export const at = (date: string) => Date.parse(`${date}T20:00:00Z`) / 1000;

/** Every year from one to another, both included. */
export const yearsBetween = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** The games as Steam lists them. */
export function steamGames(games: TestGame[]): SteamGame[] {
  return games.map(({ appId, name, date, soon }) => ({
    appId,
    name,
    release: { steam_release_date: at(date), is_coming_soon: soon ?? false },
  }));
}

/** The app IDs of the games with any of these n-grams, from some years, in the order listed. */
export async function listedIds(
  engine: Engine,
  texts: string[],
  years: number[],
): Promise<number[]> {
  return (await Array.fromAsync(engine.listGames(texts, years))).map((game) => game.appId);
}

/**
 * Builds an index of games in memory, as crawled at `now`, and an engine that searches it. A file
 * the engine asks for that doesn't exist fails the search. Records which files it loads, besides
 * the list of common words.
 */
export function engineFor(games: TestGame[], now: number) {
  const files = buildIndex(steamGames(games), now);
  const manifest = files.get(MANIFEST_PATH) as Manifest;
  const loaded: string[] = [];
  const engine = new Engine(manifest, async (path) => {
    const file = files.get(path);
    if (file === undefined) {
      throw new Error(`${path} doesn't exist`);
    }
    if (path !== COMMON_PATH) {
      loaded.push(path);
    }
    return structuredClone(file);
  });
  return {
    engine,
    manifest,
    loaded,
    years: yearsBetween(engine.firstYear, engine.lastYear),
  };
}
