# Condensate

An n-gram viewer for the names of games on Steam, modelled on the
[Google Books Ngram Viewer](https://books.google.com/ngrams/).

## Running it

You need Node 24.2 or later. No Steam API key is needed.

```sh
npm install
npm run update  # crawl Steam, process the results and build the site (about a minute)
npm start       # serve it at http://localhost:8080
```

## Updating

| Command | Use it to |
|---|---|
| `npm run update` | Refresh everything with the latest games from Steam |
| `npm run refine && npm run build` | Reprocess the crawl you already have, for example after changing the tokenizer |
| `npm run build` | Rebuild the site after changing only the page |

If a step fails, the ones after it don't run. A failed or incomplete crawl leaves the old data alone.

## Deploying

Upload `dist/` to any static host. All its paths are relative, so it also works from a subfolder.

- Make sure the host compresses JSON. A first visit is then about 25 KB.
- Everything under `assets/` and `data/` can be cached forever, because the folder names change with the
  contents. `dist/_headers` sets this up on Cloudflare Pages and Netlify. On other hosts, send
  `Cache-Control: public, max-age=31536000, immutable` for those folders, but not for `index.html`.
- There are about 4,000 files, so check that the host allows that many.

## Development

- `npm test` runs the tests.
- `npm run typecheck` checks the types.
- `npm run format` formats the code with Prettier, and `npm run format:check` only checks it.
- `src/` holds the data pipeline and `web/` holds everything that runs in the browser. The pipeline
  imports the tokenizer from `web/`, so names and searches are always split the same way.

## Documentation

- [Data pipeline](docs/data.md): where the data comes from, what each stage holds, and how the site is built
- [Searching](docs/searching.md): the query language, and how it differs from Google's
