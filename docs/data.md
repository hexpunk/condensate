# Data pipeline

Each stage reads only the output of the one before it.

| Stage | Command | Output | When it runs again |
|---|---|---|---|
| Crawl | `npm run crawl` | `data/raw.db`: the raw data, as Steam returned it | Adds to what is there |
| Index | `npm run index` | `data/index/`: the search index, with n-grams, yearly counts and game lists | Replaced |
| Site | `npm run build` | `dist/`: the finished site | Replaced |

`npm run update` runs all three. `data/` and `dist/` are not checked in.

**Back up `data/raw.db` if you care about its history.** Everything else can be rebuilt from it, but a new
crawl can't bring back games that have left the store, or when each game was first seen.

## Crawl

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
| `release_json` | The latest release object Steam sent that wasn't empty, unchanged. Its fields are listed in `src/steam.ts` |
| `first_seen`, `last_seen` | Start times of the first and latest crawls that included the game |

Games that leave the store keep their row, with an old `last_seen`, and stay in the search index.

**`crawl`** has one row per completed crawl: `started_at`, `finished_at`, `reported_total` (Steam's own count)
and `received`. All times in the raw data are Unix seconds.

## Index

The search index covers the games in the raw data that have a name and are released: Steam gives a release
date, it had passed when the latest crawl started, and the game isn't marked as coming soon.

- **Release date** is `steam_release_date` in Pacific time, which is the date shown on the store page.
  For a game that left early access, that is the full release. For an older game that came to Steam
  late, it is the date it arrived on Steam. The raw data also keeps `original_release_date` and
  `original_steam_release_date`, should we want to use them.
- **Tokens** keep their capitalization. Trademark signs are dropped. Contractions, possessives, numbers,
  times, fractions and acronyms stay whole (`Assassin's`, `40,000`, `3:33`, `2½`, `S.T.A.L.K.E.R`). So do words starting
  with "Re:" or "Re;" and no space (`Re:Legend`). Smileys standing alone are words (`:)`, `<3`).
  Hyphenated words are split. `&` is a word, and other punctuation is ignored. Words start with a
  letter or digit, so emoji, including their invisible style marks, and stray accents like `¯` are not
  words. Chinese, Japanese and Thai text is split into words with `Intl.Segmenter`. The rules are in
  `web/tokenize.ts`.
- **Case-insensitive** matching lower-cases words, and treats the Turkish `İ` as `i`.
- **2-grams** don't cross brackets, slashes, `; | ~ •`, CJK brackets and wave dashes like `〜`, or spaced
  dashes, so "Anna - Extended Edition" has no "Anna Extended". They do cross colons and commas, so "Warhammer 40,000: Rogue Trader" has "40,000 Rogue".
- **The start and end** of each name are stored as n-grams of its first and last words, such as `_START_ Half`
  and `_START_ Half Life`. They are kept apart from the others and don't count towards their totals.

### Files

The index is split so that a visitor downloads only what a search needs. The formats are defined in
`web/index-format.ts`. Sizes are gzipped, from December 2026. Brotli makes them 10 to 20% smaller.

| Files | Contents | Loaded | Size |
|---|---|---|---|
| `manifest.json` | Yearly totals and the number of games | Built into `index.html` | Under 1 KB |
| `common.json` | The list of common words | With the first two-word search or game list | 2 KB |
| `top/` (6 files) | Yearly counts for the most common n-grams, and those at the start and end of names | When searching for only wildcards, like `*` or `_START_ *` | 4 KB each |
| `chart/1/` (256 files) | Yearly counts for every 1-gram | When searching for one word | 3 KB typical |
| `chart/2/` (512 files) | Yearly counts for every 2-gram | When searching for two words | 5 KB typical, 68 KB at most |
| `chart/edge-1/` (256 files) | Yearly counts for every first and last word | When searching for one word with `_START_` or `_END_` | 3 KB typical |
| `chart/edge-2/` (512 files) | Yearly counts for every first and last 2-gram | When searching for two words with `_START_` or `_END_` | 5 KB typical, 57 KB at most |
| `names/` (1,024 files) | Games containing each word, except common words | When a list is opened | 5 KB typical, 14 KB at most |
| `common/` (about 890 files) | Games containing each common word | When a list is opened | 4 KB typical, 13 KB at most |
| `segments/` (64 files) | How each run of Chinese, Japanese or Thai in the names was split into words | When searching in those scripts | 2 KB typical, 3 KB at most |

- A hash of the lower-cased word picks its file in `chart/`, `names/` and `segments/`. Each folder has as
  many files as keeps them a few kilobytes, so the site has fewer files to upload and the browser fewer
  to ask for, while a search downloads little more than it needs.
- A 2-gram's counts are stored under both of its words, so `* Simulator` and `Goat *` each need one file.
- `top/` holds every n-gram that is in the top ten for at least one range of years, with and without
  regard to capitalization.
- **Common words** are those in more than 200 games. Their games are cut into pages of 200 in release order,
  and `common.json` gives the year each page starts.
- The games for a 2-gram are found by loading its rarer word and picking out the names that match.
- Some names repeat a word or use two capitalizations of it. `chart/` records those, so game counts for one
  n-gram and for case-insensitive searches are exact.
- Browsers don't all split Chinese, Japanese and Thai the same way, and none split them quite as the
  indexer does. Firefox splits about one run in twelve differently, as in ビタミンガール, which the
  indexer splits as ビタミン ガール. So `names/` and `common/` include the words we found in those
  names, and the page splits a search with `segments/` rather than by itself.

### Why not 3-grams?

They rarely repeat. In December 2026, 94% of the 129,668 distinct 3-grams were in a single game, and only 253
were in ten or more, against 1,536 of the 2-grams. Most of those are templates ("Curse of the") or one
series ("101 Cats in"). To add them anyway, raise `MAX_N` in `web/tokenize.ts`, give `CHART_FILES` in
`web/index-format.ts` a number of files for 3-grams, reword the messages that say "one or two words",
then run `npm run index`. Leaving out those found in only one game would keep the
files small.

## Site

`npm run build` runs Vite, which puts the page and the search index together in `dist/`. `vite.config.ts` has two
small plugins for the parts Vite doesn't do itself.

1. Vite bundles and minifies the code in `web/`, and names the files after their contents.
2. The `search-index` plugin copies the index to `dist/data/<hash>/`, and puts that address and the manifest
   into `index.html`. The hash is made from their contents, so browsers can keep the files forever and still
   pick up changes.
3. The `precompress` plugin adds a Brotli copy (`.br`) of every file that gets smaller. The originals stay, for
   clients that don't accept Brotli.
4. Vite copies `web/public/`, which holds `.htaccess` and `_headers`. They set the compression and caching rules
   on hosts that read them.

The [README](../README.md#deploying) covers deploying it.
