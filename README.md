# Condensate

An n-gram viewer for the names of games on Steam, modelled on the
[Google Books Ngram Viewer](https://books.google.com/ngrams/).

## Running it

You need Node 24 or later. No Steam API key is needed.

```sh
npm install
npm run data    # crawl Steam and process the results (about a minute)
npm run build   # assemble the site in dist/
npm start       # serve it at http://localhost:8080
```

`dist/` is a plain static site, so any static host can serve it. Make sure the host compresses JSON.
All its paths are relative, so it also works from a subfolder.

To refresh the data, run `npm run data` and `npm run build` again.

## Development

- `npm test` runs the tests.
- `npm run typecheck` checks the types.
- `src/` holds the data pipeline and `web/` holds everything that runs in the browser. The pipeline
  imports the tokenizer from `web/`, so names and searches are always split the same way.

## Documentation

- [Data pipeline](docs/data.md): where the data comes from and what each stage holds
- [Searching](docs/searching.md): the query language, and how it differs from Google's
