# Data pipeline

Everything is written to `data/`, which is not checked in.

| Stage | Command | Output |
|---|---|---|
| Bronze | `npm run bronze` | `data/bronze.db`: what Steam returned |
| Silver | `npm run silver` | `data/silver.db`: released games, n-grams and yearly counts |
| Gold | `npm run gold` | `data/gold/*.json`: compact files that ship with the page |

## Bronze

The crawl pages through `IStoreQueryService/Query`, 1,000 games at a time, sorted by app id. Each page
already includes release information. The endpoint works without an API key, but Valve doesn't document
it, so it could change. The documented alternative is `IStoreService/GetAppList`, which needs a key and
has no release dates. They would have to come from `IStoreBrowseService/GetItems`.

- `app` has one row per game: its name, Steam's release object as JSON, and when we first and last saw it.
  Games that leave the store are kept.
- `crawl` has one row per completed crawl.

A crawl that returns less than 99.5% of the number of games Steam reports is discarded.

## Silver

Silver holds games that are already released and have a name.

- **Release date** is `steam_release_date` in Pacific time, which is the date shown on the store page.
  For a game that left early access, that is the full release. For an older game that came to Steam
  late, it is the date it arrived on Steam. Bronze also keeps `original_release_date` and
  `original_steam_release_date`, should we want to use them.
- **Tokens** keep their capitalization. Trademark signs are dropped. Contractions, possessives, decimals
  and acronyms stay whole (`Assassin's`, `40,000`, `S.T.A.L.K.E.R`). Hyphenated words are split. Chinese,
  Japanese and Thai text is split into words with `Intl.Segmenter`.
- **2-grams** don't cross colons, brackets, slashes or spaced dashes, so "Half-Life 2: Episode Two" has no
  "2 Episode". They do cross commas, so "Papers, Please" is a 2-gram.

| Table | Contents |
|---|---|
| `game` | App id, name, release date, year |
| `ngram` | Each distinct 1-gram and 2-gram |
| `ngram_game` | Which games contain an n-gram, and how many times |
| `ngram_year` | Occurrences and games per n-gram per year |
| `year_total` | All occurrences per n-gram length per year |

## Gold

The formats are defined in `web/gold.ts`. Games are numbered in release order, so a sorted list of game
numbers is also in date order, and a year is a range of numbers. The browser works out yearly counts from
those lists when the page loads.

| File | Contents | Gzipped, December 2026 |
|---|---|---|
| `ngrams.json` | Every n-gram, its games, and where each year starts | 2.7 MB |
| `games.json` | App ids, names and release dates | 1.9 MB |

The chart only needs `ngrams.json`. `games.json` loads afterwards, for the game lists.
