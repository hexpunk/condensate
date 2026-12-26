# Data pipeline

Each stage reads only the output of the one before it.

| Stage | Command | Output | When it runs again |
|---|---|---|---|
| Bronze | `npm run bronze` | `data/bronze.db`: what Steam returned | Adds to what is there |
| Silver | `npm run silver` | `data/silver.db`: released games, n-grams and yearly counts | Replaced |
| Gold | `npm run gold` | `data/gold/`: small files for the page | Replaced |
| Site | `npm run build` | `dist/`: the finished site | Replaced |

`npm run update` runs all four. `npm run refine` runs silver and gold. `data/` and `dist/` are not checked in.

**Back up `data/bronze.db` if you care about its history.** Everything else can be rebuilt from it, but a new
crawl can't bring back games that have left the store, or when each game was first seen.

## Bronze

The crawl pages through `IStoreQueryService/Query`, 1,000 games at a time, sorted by app id. Each page
already includes release information. The endpoint works without an API key, but Valve doesn't document
it, so it could change. The documented alternative is `IStoreService/GetAppList`, which needs a key and
has no release dates. They would have to come from `IStoreBrowseService/GetItems`.

A crawl that returns less than 99.5% of the number of games Steam reports is discarded. Otherwise it is saved
in one transaction.

**`app`** has one row for every game ever seen, released or not.

| Column | Contents |
|---|---|
| `app_id` | Steam's app id |
| `name` | The latest name that wasn't blank |
| `release_json` | Steam's release object, unchanged. Its fields are listed in `src/steam.ts` |
| `first_seen`, `last_seen` | Start times of the first and latest crawls that included the game |

Games that leave the store keep their row, with an old `last_seen`, and stay in the later stages.

**`crawl`** has one row per completed crawl: `started_at`, `finished_at`, `reported_total` (Steam's own count)
and `received`. All times in bronze are Unix seconds.

## Silver

Silver holds the games in bronze that have a name and are released: Steam gives a release date, it had passed
when the latest crawl started, and the game isn't marked as coming soon. The new database is built in a
temporary file and then swapped in, so a failed run leaves the old one in place.

- **Release date** is `steam_release_date` in Pacific time, which is the date shown on the store page.
  For a game that left early access, that is the full release. For an older game that came to Steam
  late, it is the date it arrived on Steam. Bronze also keeps `original_release_date` and
  `original_steam_release_date`, should we want to use them.
- **Tokens** keep their capitalization. Trademark signs are dropped. Contractions, possessives, decimals
  and acronyms stay whole (`Assassin's`, `40,000`, `S.T.A.L.K.E.R`). Hyphenated words are split. `&` is a
  word, and other punctuation is ignored. Chinese, Japanese and Thai text is split into words with
  `Intl.Segmenter`. The rules are in `web/tokenize.ts`.
- **2-grams** don't cross colons, brackets, slashes or spaced dashes, so "Half-Life 2: Episode Two" has no
  "2 Episode". They do cross commas, so "Papers, Please" is a 2-gram.

| Table | Columns | Contents |
|---|---|---|
| `game` | `app_id`, `name`, `release_date`, `year` | Released games. Dates are `YYYY-MM-DD` |
| `ngram` | `id`, `n`, `text` | Each distinct n-gram. `n` is its length, and the words in `text` are separated by a space |
| `ngram_game` | `ngram_id`, `app_id`, `occurrences` | Which games contain an n-gram, and how many times each |
| `ngram_year` | `ngram_id`, `year`, `occurrences`, `games` | The same, added up per year |
| `year_total` | `n`, `year`, `occurrences` | All occurrences of n-grams of one length per year |
| `meta` | `crawled_at` | Start time of the latest crawl, in Unix seconds |

The chart's percentages are `ngram_year.occurrences` divided by `year_total.occurrences`. For example:

```sql
SELECT year, games, 100.0 * ngram_year.occurrences / year_total.occurrences AS percent
FROM ngram
JOIN ngram_year ON ngram_id = id
JOIN year_total USING (n, year)
WHERE text = 'Zombie'
ORDER BY year;
```

### Why not 3-grams?

They rarely repeat. In December 2026, 93% of the 101,340 distinct 3-grams were in a single game, and only 229
were in ten or more, against 1,500 of the 2-grams. Most of those are templates ("Curse of the") or one
series ("101 Cats in"). To add them anyway, raise `MAX_N` in `web/tokenize.ts`, reword the messages
that say "one or two words", then run `npm run refine`. Leaving out those found in only one game would keep the
files small.

## Gold

Gold is split so that a visitor downloads only what a search needs. The formats are defined in
`web/gold.ts`. Sizes are gzipped, from December 2026. Brotli makes
them 10 to 20% smaller.

| Files | Contents | Loaded | Size |
|---|---|---|---|
| `manifest.json` | Yearly totals and the number of games | Built into `index.html` | Under 1 KB |
| `common.json` | The list of common words | With the first two-word search or game list | 2 KB |
| `top.json` | Yearly counts for a bare `*` | When searching for `*` | 3 KB |
| `chart/1/` (1,024 files) | Yearly counts for every 1-gram | When searching for one word | 1 KB typical |
| `chart/2/` (1,024 files) | Yearly counts for every 2-gram | When searching for two words | 2 KB typical, 60 KB at most |
| `names/` (1,024 files) | Games containing each word, except common words | When a list is opened | 5 KB typical, 14 KB at most |
| `common/` (about 890 files) | Games containing each common word | When a list is opened | 4 KB typical, 13 KB at most |

- A hash of the lower-cased word picks its file in `chart/` and `names/`.
- A 2-gram's counts are stored under both of its words, so `* Simulator` and `Goat *` each need one file.
- **Common words** are those in more than 200 games. Their games are cut into pages of 200 in release order,
  and `common.json` gives the year each page starts.
- The games for a 2-gram are found by loading its rarer word and picking out the names that match.
- Some names repeat a word or use two capitalizations of it. `chart/` records those, so game counts for one
  n-gram and for case-insensitive searches are exact.
- Browsers don't all split Chinese, Japanese and Thai the same way, so `names/` and `common/` include the
  words we found in those names.

## Site

`npm run build` runs Vite, which puts the page and the gold files together in `dist/`. `vite.config.ts` has two
small plugins for the parts Vite doesn't do itself.

1. Vite bundles and minifies the code in `web/`, and names the files after their contents.
2. The `gold-data` plugin copies the gold files to `dist/data/<hash>/`, and puts that address and the manifest
   into `index.html`. The hash is made from their contents, so browsers can keep the files forever and still
   pick up changes.
3. The `precompress` plugin adds a Brotli copy (`.br`) of every file that gets smaller. The originals stay, for
   clients that don't accept Brotli.
4. Vite copies `web/public/`, which holds `.htaccess` and `_headers`. They set the compression and caching rules
   on hosts that read them.

The [README](../README.md#deploying) covers deploying it.
