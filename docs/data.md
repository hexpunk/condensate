# Data pipeline

Everything is written to `data/`, which is not checked in.

| Stage | Command | Output |
|---|---|---|
| Bronze | `npm run bronze` | `data/bronze.db`: what Steam returned |
| Silver | `npm run silver` | `data/silver.db`: released games, n-grams and yearly counts |
| Gold | `npm run gold` | `data/gold/`: small files that ship with the page |

`npm run refine` runs silver and gold. `npm run update` runs all three and then builds the site.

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
| `meta` | When the crawl was made |

### Why not 3-grams?

They rarely repeat. In December 2026, 93% of the 101,340 distinct 3-grams were in a single game, and only 229
were in ten or more, against 1,500 of the 2-grams. Most of those are templates ("Curse of the") or one
series ("101 Cats in"). To add them anyway, raise `MAX_N` in `web/tokenize.ts`, reword the messages
that say "one or two words", then run `npm run refine`. Leaving out those found in only one game would keep the
files small.

## Gold

Gold is split so that a visitor downloads only what a search needs. The formats are defined in
`web/gold.ts`. Sizes are gzipped, from December 2026.

| Files | Contents | Loaded | Size |
|---|---|---|---|
| `manifest.json` | Yearly totals and the list of common words | Every visit | 3 KB |
| `top.json` | Yearly counts for a bare `*` | When searching for `*` | 3 KB |
| `chart/1/` (1,024 files) | Yearly counts for every 1-gram | When searching for one word | 1 KB typical |
| `chart/2/` (1,024 files) | Yearly counts for every 2-gram | When searching for two words | 2 KB typical, 60 KB at most |
| `names/` (1,024 files) | Games containing each word, except common words | When a list is opened | 5 KB typical |
| `common/` (about 890 files) | Games containing each common word | When a list is opened | 3 to 8 KB |

- A hash of the lower-cased word picks its file in `chart/` and `names/`.
- A 2-gram's counts are stored under both of its words, so `* Simulator` and `Goat *` each need one file.
- **Common words** are those in more than 200 games. Their games are cut into pages of 200 in release order,
  and the manifest gives the year each page starts.
- The games for a 2-gram are found by loading its rarer word and picking out the names that match.
- Some names repeat a word or use two capitalizations of it. `chart/` records those, so game counts for one
  n-gram and for case-insensitive searches are exact.
