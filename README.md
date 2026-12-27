# Condensate

An n-gram viewer for the names of games on Steam, modelled on the
[Google Books Ngram Viewer](https://books.google.com/ngrams/).

## Running it

You need Node 24.2 or later. No Steam API key is needed.

```sh
npm install
npm run update  # crawl Steam, process the results and build the site (about a minute)
npm start       # serve the built site at http://localhost:8080
```

## Updating

| Command | Use it to |
|---|---|
| `npm run update` | Refresh everything with the latest games from Steam |
| `npm run index && npm run build` | Reprocess the crawl you already have, for example after changing the tokenizer |
| `npm run build` | Rebuild the site after changing only the page |

If a step fails, the ones after it don't run. A failed or incomplete crawl leaves the old data alone.

## Deploying

Upload `dist/` to any static host. All its paths are relative, so it also works from a subfolder.

`npm run deploy` builds the site and uploads it over SSH with rsync. Put the SSH login in `.env`, as
`DEPLOY_TO=member_site@ssh.example.com`. It uploads the page last, so the page online never
asks for files that aren't there yet, and then removes old versions. `npm run logs` copies the server's
logs into `logs/`.

- **Compression:** the build puts a Brotli copy (`.br`) beside each file, and a first visit downloads about 16 KB
  with them. Browsers only accept Brotli over HTTPS, so turn that on.
- **Caching:** everything under `assets/` and `data/` can be cached forever, because the names change with
  the contents. `index.html` must be checked each time.
- **Apache hosts,** such as NearlyFreeSpeech.NET, get both from `dist/.htaccess`. It needs `mod_rewrite` and
  `mod_headers`. Make sure your upload tool includes hidden files.
- **Cloudflare Pages and Netlify** read the caching rules from `dist/_headers` and do their own compression.
- **Old versions:** delete the old contents of `assets/` and `data/` after uploading, or they pile up.
  `npm run deploy` does this.
- There are about 7,000 files, so check that the host allows that many.

## Development

- `npm run dev` serves the page at http://localhost:8080 and reloads it as you edit. It needs a search index, so run
  `npm run data` first.
- `npm test` runs the tests with Vitest. `test/properties.test.ts` searches random names and queries full of unusual
  characters, a hundred of each per property. For a deeper check, `RUNS=10000 npx vitest run test/properties.test.ts`
  runs more, in about 6 minutes. A failure prints the smallest example it found.
- `npm run test:browser` runs the site in headless Firefox and tests what's on the page, in about 10 seconds.
  It searches a small set of made-up games in `browser/fixture.ts`, so it doesn't need a crawl. It uses the Firefox
  at `/usr/bin/firefox`, or the one in the `FIREFOX` environment variable. Screenshots of failed tests go in
  `browser/failures/`. To run fewer, add a file name or `-t "part of a test's name"` after `--`.
- `npm run typecheck` checks the types.
- `npm run format` formats the code with Prettier, and `npm run format:check` only checks it.
- `src/` holds the data pipeline and `web/` holds everything that runs in the browser. The pipeline
  imports the tokenizer from `web/`, so names and searches are always split the same way. For Chinese,
  Japanese and Thai, which browsers split differently, the index records how it split them.
- `vite.config.ts` builds the site. Files in `web/public/` are copied into it unchanged.

## Documentation

- [Data pipeline](docs/data.md): where the data comes from, what each stage holds, and how the site is built
- [Searching](docs/searching.md): the query language, and how it differs from Google's
