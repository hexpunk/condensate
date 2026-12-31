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

To update the live site with the latest games from Steam, run:

```sh
npm run data    # crawl Steam and rebuild the index
npm run deploy  # build the site and upload it
```

The build names the index's folder after a hash of its contents and writes that name into the page. So build after the
last change to the index, or the page points to a folder that isn't there. `npm run deploy` always builds first, so it
can't upload a stale page. Running `npm run update` before it works too, but builds twice.

`npm run deploy` builds the site and uploads it over SSH with rsync. It uploads the page last, so the page online never
asks for files that aren't there yet, and then removes old versions. `npm run logs` copies the server's
logs into `logs/`. Both use the same SSH login, which you put in `.env` as
`DEPLOY_TO=member_site@ssh.example.com` — NFSN's "SSH/SFTP Information" box shows the value. The GitHub
Actions workflow sets the same login from two repository secrets, `DEPLOY_USER` and `DEPLOY_HOST`, so the
host and user don't appear in the repo.

- **Compression:** the build puts a Brotli copy (`.br`) beside each file, and a first visit downloads about 15 KB
  with them. Browsers only accept Brotli over HTTPS, so turn that on.
- **Caching:** everything under `assets/` and `data/` can be cached forever, because the names change with
  the contents. `index.html` must be checked each time.
- **Apache hosts,** such as NearlyFreeSpeech.NET, get both from `dist/.htaccess`. It needs `mod_rewrite` and
  `mod_headers`. Make sure your upload tool includes hidden files.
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
- `src/` holds the data pipeline and `web/` holds everything that runs in the browser. The pipeline
  imports the tokenizer from `web/`, so names and searches are always split the same way. For Chinese,
  Japanese and Thai, which browsers split differently, the index records how it split them.
- `vite.config.ts` builds the site. Files in `web/public/` are copied into it unchanged.
- `web/favicon.svg` is the site's icon. After changing it, run `node scripts/icons.ts` to redraw the copies for
  clients that can't use an SVG: `web/apple-touch-icon.png` for iPhones and `web/public/favicon.ico`.

## Commands

| Command | What it does |
|---|---|
| `npm run crawl` | Fetches every game from Steam into `data/raw.db`. An incomplete crawl leaves the old data alone |
| `npm run index` | Builds the search index in `data/index/` from `data/raw.db` |
| `npm run data` | Runs `crawl`, then `index` |
| `npm run build` | Builds the site in `dist/` from the page and the search index |
| `npm run update` | Runs `data`, then `build` |
| `npm start` | Serves the built site at http://localhost:8080 |
| `npm run dev` | Serves the page at http://localhost:8080 and reloads it as you edit |
| `npm run deploy` | Runs `build`, then uploads `dist/` to the host in `DEPLOY_TO` |
| `npm run logs` | Copies the host's logs into `logs/`, adding only what is new |
| `npm test` | Runs the tests with Vitest |
| `npm run test:browser` | Runs the site in headless Firefox and tests what's on the page |
| `npm run typecheck` | Checks the types |
| `npm run format` | Formats the code with Prettier |
| `npm run format:check` | Checks the formatting without changing anything |

## Documentation

- [Data pipeline](docs/data.md): where the data comes from, what each stage holds, and how the site is built
- [Searching](docs/searching.md): the query language, and how it differs from Google's
