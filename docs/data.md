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

The index is split so that a search downloads only the few small files it needs. The formats are
defined in `web/index-format.ts`. Sizes are as the site serves them, with Brotli, from December 2026.
The few browsers without Brotli get gzip, which is about 20% larger.

| Files | Contents | Size |
|---|---|---|
| `manifest.json` | The first year, the yearly totals that shares are divided by, the number of games and when the data was crawled | Under 1 KB, built into `index.html` |
| `common.json` | Every common word, with its number of games and the year each page of its games starts | 2 KB |
| `top/` (6 files) | For a phrase of only wildcards, like `*` or `_START_ * *`: the n-grams that are in the top ten for some range of years | 3 KB typical, 4 KB at most |
| `chart/1/` (256 files) | Yearly counts for every 1-gram | 2 KB typical, 3 KB at most |
| `chart/2/` (512 files) | Yearly counts for every 2-gram | 4 KB typical, 57 KB at most |
| `chart/edge-1/` (256 files) | Yearly counts for every first and last word | 3 KB |
| `chart/edge-2/` (512 files) | Yearly counts for every first and last 2-gram | 4 KB typical, 48 KB at most |
| `names/` (1,024 files) | The games of every word that isn't common, in release order | 4 KB typical, 11 KB at most |
| `common/` (886 files) | The games of each common word, 200 to a file, in release order | 3 KB typical, 10 KB at most |
| `segments/` (64 files) | How the indexer split each run of Chinese, Japanese or Thai in the names into words | 2 KB |

- **Common words** are those in more than 200 games. There were 251 in December 2026. Their games are cut into
  pages of 200 in release order.
- **Which file:** a hash of the folded word, lower-cased with `İ` as `i`, picks the file in `chart/`, `names/`
  and `segments/`. So every capitalization of a word is in the same file. Each folder has as many files as
  keeps them a few kilobytes: fewer files make the site quicker to upload and kinder to hosts that limit how
  many it may have, while more make each search download less. A 1-gram takes less space than a 2-gram, so
  `chart/1/` has fewer files. The counts are `CHART_FILES`, `NAMES_PATHS` and `SEGMENTS_PATHS`.
- **Both words:** a 2-gram's counts are stored in the files of both of its words, so `* Simulator` and
  `Goat *` each need one file.
- **No missing files:** every file a search can ask for is written, even if it is empty, so a word no name
  has loads an empty file rather than failing.
- **Repeats:** some names repeat a word or use two capitalizations of it. `chart/` records those, so game
  counts for one n-gram and for case-insensitive searches are exact.
- **Chinese, Japanese and Thai:** browsers don't all split these the same way, and none split them quite as
  the indexer does. Firefox splits about one run in twelve differently, as in ビタミンガール, which the
  indexer splits as ビタミン ガール. So `names/` and `common/` include the words we found in those names, and
  the page splits a search with `segments/` rather than by itself. A run that no released name has is split
  by the browser.

### How the page uses them

**Opening the page** loads no index files. The manifest is built into `index.html`.

**A search** is split at commas into up to 12 terms. For each term:

1. If it has Chinese, Japanese or Thai, the page loads the `segments/` file of each run and splits the run
   as it says.
2. Each phrase in the term loads one chart file. Its length and whether it has `_START_` or `_END_` pick the
   folder, and the hash of one of its words picks the file.
   - With two words, the page uses the rarer word's file, which is the smaller. It loads `common.json` to
     tell which is rarer. A word that isn't in it is rarer than any word that is.
   - A wildcard next to a word uses that word's file and takes every n-gram in it that fits. With only
     wildcards, it uses `top/`.
   - `_INF` loads `chart/1/` for each possible base form, to find which is a word. Then each phrase it makes
     from the forms loads its file, as above. The forms hash differently, so this is usually a few files.
   - Ignoring case loads the same file, since all capitalizations share it.
   - Sums and multipliers, like `(Goat + Farm)` or `(Goat * 10)`, load the files of each phrase in them.
3. Each line's share is its counts divided by the manifest's totals. Smoothing and the range of years need
   no files.

For example, from December 2026:

| Search | Files | Download |
|---|---|---|
| `Zombie` | One `chart/1/` file | 2 KB |
| `Goat Simulator` | `common.json`, and the `chart/2/` file for goat | 6 KB |
| `zombie_INF` | Four `chart/1/` files | 9 KB |
| `* Simulator` | The `chart/2/` file for simulator, a common word | 11 KB |
| `*` | `top/1.json` | 4 KB |
| `_START_ Super` | One `chart/edge-1/` file | 3 KB |
| `ビタミンガール` | A `segments/` file, `common.json` and a `chart/2/` file | 8 KB |
| The four words searched by default | Four `chart/1/` files | 10 KB |

**A game list,** opened with a line's buttons, loads for each n-gram on the line the files of its rarer word:

- For a word that isn't common, its `names/` file. The page picks out the names that contain the n-gram,
  splitting each name again, or using the stored words of a Chinese, Japanese or Thai name.
- For a common word, its pages in `common/`, but only those that hold the chosen years. The list shows 200
  games at a time, and "Show more" loads further pages only when it reaches them. A page holds the word in
  every capitalization, so a list that minds capitals may need more than one page for its first 200 games.
- A list of up to 200 games loads all its files at once, since it shows them all.
- A line made of several n-grams, such as a case-insensitive search or `_INF`, merges their lists, oldest
  first, each game once.

### In production

- The index is served from `data/<hash>/`, named after a hash of its contents. `.htaccess` lets browsers keep
  everything in `data/` and `assets/` for good, and makes them check `index.html` on each visit. So a new
  index reaches visitors on their next visit, and files they already have are never downloaded again.
- The build adds a Brotli copy beside each file, and `.htaccess` sends it to browsers that accept it.
- In the page, each file is loaded at most once per visit, however many searches need it. A load that fails
  is forgotten, so a later search tries it again.
- A first visit downloads about 15 KB: the page, its script and its styles. The first search adds a few
  kilobytes for each word.
- `npm run deploy` uploads a new `data/<hash>/` before the page that points to it, then deletes the old one.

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
4. Vite copies `web/public/`, which holds `.htaccess`. It sets the compression and caching rules on Apache
   hosts.

The [README](../README.md#deploying) covers deploying it.
