import { existsSync, renameSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { BRONZE_PATH, SILVER_PATH } from './paths.ts';
import type { SteamRelease } from './steam.ts';
import { tokenizePhrases } from '../web/tokenize.ts';

export interface SourceGame {
  appId: number;
  name: string;
  release: SteamRelease;
}

interface Ngram {
  n: number;
  text: string;
  games: Map<number, number>;
}

// Steam's store pages show dates in Pacific time.
const storeDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The date on the game's store page as YYYY-MM-DD, or null if it isn't out as of `now`. */
export function releaseDate(release: SteamRelease, now: number): string | null {
  const time = release.steam_release_date;
  if (!time || release.is_coming_soon || time > now) {
    return null;
  }
  return storeDate.format(time * 1000);
}

/** Fills an empty database with the 1-gram and 2-gram tables. */
export function buildSilver(db: DatabaseSync, source: Iterable<SourceGame>, crawledAt: number): void {
  db.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
    CREATE TABLE game (
      app_id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      release_date TEXT NOT NULL,
      year INTEGER NOT NULL
    );
    CREATE TABLE ngram (
      id INTEGER PRIMARY KEY,
      n INTEGER NOT NULL,
      text TEXT NOT NULL
    );
    CREATE TABLE ngram_game (
      ngram_id INTEGER NOT NULL,
      app_id INTEGER NOT NULL,
      occurrences INTEGER NOT NULL,
      PRIMARY KEY (ngram_id, app_id)
    ) WITHOUT ROWID;
    CREATE TABLE ngram_year (
      ngram_id INTEGER NOT NULL,
      year INTEGER NOT NULL,
      occurrences INTEGER NOT NULL,
      games INTEGER NOT NULL,
      PRIMARY KEY (ngram_id, year)
    ) WITHOUT ROWID;
    CREATE TABLE year_total (
      n INTEGER NOT NULL,
      year INTEGER NOT NULL,
      occurrences INTEGER NOT NULL,
      PRIMARY KEY (n, year)
    ) WITHOUT ROWID;
    BEGIN;
  `);

  const ngrams = new Map<string, Ngram>();
  function count(appId: number, ...tokens: string[]): void {
    const text = tokens.join(' ');
    let ngram = ngrams.get(text);
    if (!ngram) {
      ngram = { n: tokens.length, text, games: new Map() };
      ngrams.set(text, ngram);
    }
    ngram.games.set(appId, (ngram.games.get(appId) ?? 0) + 1);
  }

  const insertGame = db.prepare('INSERT INTO game VALUES (?, ?, ?, ?)');
  for (const { appId, name, release } of source) {
    const date = releaseDate(release, crawledAt);
    if (date === null || name.trim() === '') {
      continue;
    }
    insertGame.run(appId, name.trim(), date, Number(date.slice(0, 4)));
    for (const phrase of tokenizePhrases(name)) {
      for (const [i, token] of phrase.entries()) {
        count(appId, token);
        const following = phrase[i + 1];
        if (following !== undefined) {
          count(appId, token, following);
        }
      }
    }
  }

  const insertNgram = db.prepare('INSERT INTO ngram VALUES (?, ?, ?)');
  const insertPosting = db.prepare('INSERT INTO ngram_game VALUES (?, ?, ?)');
  let id = 0;
  for (const ngram of ngrams.values()) {
    id++;
    insertNgram.run(id, ngram.n, ngram.text);
    for (const [appId, occurrences] of ngram.games) {
      insertPosting.run(id, appId, occurrences);
    }
  }
  db.prepare("INSERT INTO meta VALUES ('crawled_at', ?)").run(String(crawledAt));
  db.exec(`
    INSERT INTO ngram_year
      SELECT ngram_id, year, SUM(occurrences), COUNT(*)
      FROM ngram_game JOIN game USING (app_id) GROUP BY ngram_id, year;
    INSERT INTO year_total
      SELECT n, year, SUM(occurrences)
      FROM ngram_year JOIN ngram ON ngram.id = ngram_id GROUP BY n, year;
    CREATE UNIQUE INDEX ngram_text ON ngram (text);
    COMMIT;
  `);
}

function main(): void {
  if (!existsSync(BRONZE_PATH)) {
    throw new Error('There is no bronze data yet. Run `npm run bronze` first.');
  }
  const bronze = new DatabaseSync(BRONZE_PATH, { readOnly: true });
  const crawl = bronze.prepare('SELECT MAX(started_at) AS at FROM crawl').get() as { at: number };
  const rows = bronze.prepare('SELECT app_id, name, release_json FROM app ORDER BY app_id').all() as {
    app_id: number;
    name: string;
    release_json: string;
  }[];
  bronze.close();

  // Build beside the live file, then swap, so a failed build leaves the old data usable.
  const temporary = `${SILVER_PATH}.tmp`;
  rmSync(temporary, { force: true });
  const db = new DatabaseSync(temporary);
  buildSilver(
    db,
    rows.map((row) => ({
      appId: row.app_id,
      name: row.name,
      release: JSON.parse(row.release_json) as SteamRelease,
    })),
    crawl.at,
  );
  const summary = db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM game) AS games,
              (SELECT COUNT(*) FROM ngram WHERE n = 1) AS unigrams,
              (SELECT COUNT(*) FROM ngram WHERE n = 2) AS bigrams`,
    )
    .get();
  db.close();
  renameSync(temporary, SILVER_PATH);
  console.log(`Wrote ${SILVER_PATH}`, { ...summary });
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
