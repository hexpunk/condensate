# Searching

The chart shows, for each year, the percentage of all n-grams of the same length that match. For example,
"Goat Simulator" is measured against every 2-gram in that year's game names. `_START_` and `_END_` searches are
measured against the number of names instead, so `_START_ The` is the percentage of names that start with "The".

| Search | Meaning |
|---|---|
| `Zombie, Escape Room` | Compare several words or two-word phrases (up to 12) |
| `* Simulator` | The ten most common replacements for `*` within the chosen years |
| `*`, `* *` | The ten most common words, or two-word phrases, within the chosen years |
| `Craft_INF` | Every inflection: Craft, Crafts, Crafted, Crafting. Common adjectives work too: Strong, Stronger, Strongest |
| `_START_ The`, `Escape Room _END_` | Names that start or end with a word or two. The space is optional, and `*` and `_INF` work here too |
| `(Cat + Cats)`, `(War - World War)` | Add or subtract |
| `(Dungeon / Dungeons)` | Divide |
| `(Goat * 10)` | Multiply by a number |
| `[C++]` | Stop symbols from acting as operators. Names are indexed without `+` and `*`, so these are left out of the search, and the page says so. `/` and `( )` split a name into separate phrases, so a search can't cross them. Brackets also protect commas, as in `_START_ [40,000]`, and smileys inside parentheses, as in `([:)] + [:D])`. `_START_` and `_END_` still work inside |

- Searches are case-sensitive unless **Case-insensitive** is ticked. It applies to every kind of search. With
  `*` and `_INF`, all capitalizations of a phrase count as one result.
- **Smoothing** of 1 averages each year with one year on either side. The average is cut short at the ends
  of the chosen range. Combined searches smooth each part before doing the arithmetic.
- Click a line to focus it, and double-click to reset. Right-click a combined line to split or merge it,
  or use the button in the list below the chart.
- Wildcards, inflections and combined searches can match one game in several ways. The page says "up to" for
  their game counts, because finding the exact number would mean loading every game. The percentages are
  not affected.
- The page address holds the whole search, using Google's parameter names: `content`, `year_start`,
  `year_end`, `smoothing` and `case_insensitive`.

## Differences from Google's viewer

- Phrases have one or two words. Google allows up to seven.
- `_START_` and `_END_` mean the start and end of a name, not a sentence.
- There are no part-of-speech tags, dependency (`=>`) searches or alternative corpora.
- There is no minimum frequency. Google leaves out n-grams found in fewer than 40 books.
- Wildcards and `_INF` can be case-insensitive. Google allows only one or the other.
- `* *` finds the most common phrases. Google allows only one `*` in a phrase.
- Possessives and contractions are one word, so "Assassin's Creed" is a 2-gram.
- `_INF` uses spelling rules and lists of irregular words and adjectives, so it can make mistakes.
- The default range starts in 2006 and smoothing defaults to 1. Few games on Steam have an earlier release
  date, so earlier years are very noisy.
