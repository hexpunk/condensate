import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { BRONZE_PATH, DATA_DIR } from './paths.ts';
import { fetchAllGames } from './steam.ts';

/** A crawl that returns less than this share of Steam's own total is thrown away. */
const MIN_COMPLETENESS = 0.995;

mkdirSync(DATA_DIR, { recursive: true });
const startedAt = Math.floor(Date.now() / 1000);

const { total, games } = await fetchAllGames((fetched, all) => {
  if (process.stdout.isTTY) {
    process.stdout.write(`\rFetched ${fetched.toLocaleString()} of ${all.toLocaleString()} games`);
  }
});
console.log(
  `\nSteam lists ${total.toLocaleString()} games; received ${games.length.toLocaleString()}.`,
);
if (games.length < total * MIN_COMPLETENESS) {
  throw new Error('The crawl is incomplete, so the existing bronze data was left alone.');
}

const db = new DatabaseSync(BRONZE_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS app (
    app_id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    release_json TEXT NOT NULL,
    first_seen INTEGER NOT NULL,
    last_seen INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS crawl (
    started_at INTEGER PRIMARY KEY,
    finished_at INTEGER NOT NULL,
    reported_total INTEGER NOT NULL,
    received INTEGER NOT NULL
  );
  BEGIN;
`);
// Games that leave the store keep their row, with an old last_seen.
const upsert = db.prepare(`
  INSERT INTO app (app_id, name, release_json, first_seen, last_seen)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT (app_id) DO UPDATE SET
    name = CASE WHEN excluded.name = '' THEN name ELSE excluded.name END,
    release_json = excluded.release_json,
    last_seen = excluded.last_seen
`);
for (const game of games) {
  upsert.run(game.appid, game.name, JSON.stringify(game.release), startedAt, startedAt);
}
db.prepare('INSERT INTO crawl VALUES (?, ?, ?, ?)').run(
  startedAt,
  Math.floor(Date.now() / 1000),
  total,
  games.length,
);
db.exec('COMMIT; PRAGMA wal_checkpoint(TRUNCATE);');
db.close();
console.log(`Wrote ${BRONZE_PATH}`);
