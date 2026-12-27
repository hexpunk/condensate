import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer, {
  type Browser,
  type BrowserContext,
  type ElementHandle,
  type HTTPRequest,
  type Page,
} from 'puppeteer-core';
import { createServer, type ViteDevServer } from 'vite';
import { buildIndex, writeIndex } from '../src/indexer.ts';
import { WEB_DIR } from '../src/paths.ts';
import { searchIndex } from '../vite.config.ts';
import { CRAWLED_AT, STEAM_GAMES } from './fixture.ts';

/**
 * Runs the site in headless Firefox, for browser tests and one-off scripts. It starts its own dev
 * server, which serves an index of the games in fixture.ts, not the crawled one. Firefox uses a
 * temporary profile, and the server's cache and index are in the same folder, so copies can run at
 * once and never share one. Uses the Firefox that's installed, or the one at the path in the
 * FIREFOX environment variable. A watchdog cleans up Firefox and its profile even if this process
 * is killed.
 */
export class SiteBrowser {
  private server: ViteDevServer;
  private browser: Browser;
  private watchdog: ChildProcess;

  private constructor(server: ViteDevServer, browser: Browser, watchdog: ChildProcess) {
    this.server = server;
    this.browser = browser;
    this.watchdog = watchdog;
  }

  static async launch(): Promise<SiteBrowser> {
    const profile = await mkdtemp(join(tmpdir(), 'condensate-firefox-'));
    const watchdog = startWatchdog(profile);
    // Firefox takes longest to start, so it starts while the index is built and served.
    const launching = puppeteer.launch({
      browser: 'firefox',
      executablePath: process.env.FIREFOX ?? '/usr/bin/firefox',
      headless: true,
      userDataDir: profile,
      timeout: 20_000,
      // How long any one thing asked of the page can take, in case it hangs.
      protocolTimeout: 20_000,
    });
    // It's waited for below, but it can fail before then.
    launching.catch(() => undefined);
    let server: ViteDevServer | undefined;
    try {
      const index = join(profile, 'index');
      writeIndex(buildIndex(STEAM_GAMES, CRAWLED_AT), index);
      server = await createServer({
        // Only what the site needs, so that the index is the one above.
        configFile: false,
        root: WEB_DIR,
        base: './',
        mode: 'development',
        logLevel: 'error',
        plugins: [searchIndex(index)],
        // A new cache each time. With an old one, a page that imports a package file for the first
        // time has to reload, which it can't do without hmr.
        cacheDir: join(profile, 'vite'),
        // Errors on the page are in Site.errors instead, and files changing doesn't reload it.
        server: {
          hmr: false,
          watch: null,
          forwardConsole: false,
          fs: { allow: [WEB_DIR, index] },
        },
      });
      await server.listen();
      return new SiteBrowser(server, await launching, watchdog);
    } catch (error) {
      await (await launching.catch(() => undefined))?.close();
      watchdog.stdin!.end();
      await server?.close();
      throw error;
    }
  }

  /**
   * Open the site in a new window that shares nothing with any other, with a query such as
   * "?content=Goat" if given, and wait for its search to finish.
   */
  async open(query = ''): Promise<Site> {
    const context = await this.browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width: 1200, height: 900 });
    const site = new Site(context, page, this.server.resolvedUrls!.local[0]!);
    await site.load(query);
    return site;
  }

  async close(): Promise<void> {
    try {
      await this.browser.close();
    } finally {
      // Deletes the profile, cache and index, and stops Firefox if it's still running.
      this.watchdog.stdin!.end();
      await this.server.close();
    }
  }
}

/**
 * Start a separate process that cleans up the Firefox using a profile once its input closes. That
 * happens when this process ends it, or when this process stops for any reason.
 */
function startWatchdog(profile: string): ChildProcess {
  const script = fileURLToPath(new URL('./watchdog.ts', import.meta.url));
  // Detached, so stopping this process with Ctrl+C doesn't stop the watchdog too.
  const watchdog = spawn(process.execPath, [script, profile], {
    stdio: ['pipe', 'ignore', 'ignore'],
    detached: true,
  });
  watchdog.unref();
  return watchdog;
}

/** A game in an open list. */
export interface ListedGame {
  date: string;
  /** The date as the list shows it. */
  day: string;
  name: string;
  href: string;
}

/** The games of one year in an open list. */
export interface ListedYear {
  year: string;
  /** The count beside the year. */
  label: string;
  games: ListedGame[];
}

/** What an open list of games shows. */
export interface GameList {
  status: string;
  years: ListedYear[];
  /** The text of the button below the list, or null if it's hidden. */
  button: string | null;
}

/** A window with the site in it. */
export class Site {
  readonly page: Page;
  /** Every error on the page and in its console. */
  readonly errors: string[] = [];
  /** The paths of the index files the page has asked for, in order. */
  readonly loaded: string[] = [];
  private context: BrowserContext;
  private url: string;

  constructor(context: BrowserContext, page: Page, url: string) {
    this.context = context;
    this.page = page;
    this.url = url;
    page.on('pageerror', (error) => {
      this.errors.push(error instanceof Error ? error.message : String(error));
    });
    page.on('console', (message) => {
      if (message.type() === 'error') {
        this.errors.push(message.text());
      }
    });
    page.on('request', (request) => {
      const path = /\/index\/(.+)$/.exec(new URL(request.url()).pathname)?.[1];
      if (path) {
        this.loaded.push(path);
      }
    });
  }

  /** Load the site with a query, and wait for its search to finish. */
  async load(query = ''): Promise<void> {
    await this.page.goto(this.url + query);
    await this.settled();
  }

  async close(): Promise<void> {
    await this.context.close();
  }

  /**
   * Make every request whose address has this in it fail, and let the rest through. Returns a
   * function that stops it.
   */
  async failRequests(part: string): Promise<() => Promise<void>> {
    const handler = (request: HTTPRequest) => {
      void (request.url().includes(part) ? request.abort() : request.continue());
    };
    await this.page.setRequestInterception(true);
    this.page.on('request', handler);
    return async () => {
      this.page.off('request', handler);
      await this.page.setRequestInterception(false);
    };
  }

  /** Errors so far, which the test expects. They no longer fail it. */
  takeErrors(): string[] {
    return this.errors.splice(0);
  }

  /**
   * Wait until the page has started up and its latest search has finished. A search starts as soon
   * as the form is sent, but going back starts one a moment later, so wait for its address first.
   */
  async settled(search?: string): Promise<void> {
    await this.page.waitForFunction(
      (expected) =>
        (expected === undefined || location.search === expected) &&
        !document.querySelector('form')!.inert &&
        !document.querySelector('#results')!.classList.contains('loading'),
      { timeout: 10_000 },
      search,
    );
  }

  /** Type into the search box and send it, and wait for the search to finish. */
  async search(content: string): Promise<void> {
    await this.page.evaluate((value) => {
      document.querySelector<HTMLInputElement>('#content')!.value = value;
    }, content);
    await this.page.click('.search button');
    await this.settled();
  }

  /** The text of each notice above the chart. */
  async notices(): Promise<string[]> {
    return this.page.$$eval('#notices p', (list) => list.map((p) => p.textContent));
  }

  /** The name of each line in the list below the chart, with "Merge" rows left out. */
  async terms(): Promise<string[]> {
    return this.page.$$eval('#terms .term-name', (list) => list.map((e) => e.textContent));
  }

  /** The labels at the right end of the lines. */
  async labels(): Promise<string[]> {
    return this.page.$$eval('.end-label', (list) => list.map((e) => e.textContent));
  }

  /** How many lines are drawn, and how many of them are dimmed. */
  async lines(): Promise<{ drawn: number; dimmed: number }> {
    return this.page.evaluate(() => ({
      drawn: document.querySelectorAll('#chart path.series-line').length,
      dimmed: document.querySelectorAll('#chart g.dimmed path.series-line').length,
    }));
  }

  /** Where on the page a line is, a fraction of the way along it. */
  async pointOnLine(index: number, fraction: number): Promise<{ x: number; y: number }> {
    return this.page.evaluate(
      (i, f) => {
        const path = document.querySelectorAll<SVGPathElement>('#chart path.series-line')[i]!;
        const point = path.getPointAtLength(path.getTotalLength() * f);
        const box = document.querySelector('#chart svg')!.getBoundingClientRect();
        return { x: box.left + point.x, y: box.top + point.y };
      },
      index,
      fraction,
    );
  }

  /** The row in the list below the chart of the line with this name. */
  private async row(term: string): Promise<ElementHandle<HTMLLIElement>> {
    const row = await this.page.evaluateHandle(
      (name) =>
        [...document.querySelectorAll<HTMLLIElement>('#terms > li')].find(
          (item) => item.querySelector('.term-name')?.textContent === name,
        ) ?? null,
      term,
    );
    const element = row.asElement();
    if (!element) {
      throw new Error(`There's no row for "${term}"`);
    }
    return element as ElementHandle<HTMLLIElement>;
  }

  /**
   * Click the visible, enabled button whose text starts with this, in the row of a line. Its list
   * of games is in its row too.
   */
  async clickInRow(term: string, text: string): Promise<void> {
    const row = await this.row(term);
    const clicked = await row.evaluate((item, start) => {
      const button = [...item.querySelectorAll('button')].find(
        (b) => b.textContent.startsWith(start) && !b.disabled && b.offsetParent !== null,
      );
      button?.click();
      return button !== undefined;
    }, text);
    if (!clicked) {
      throw new Error(`"${term}" has no visible, enabled button that starts with "${text}"`);
    }
  }

  /** The text of each button beside a line's name, for its games. */
  async chips(term: string): Promise<string[]> {
    const row = await this.row(term);
    return row.$$eval('.ranges button', (buttons) => buttons.map((b) => b.textContent));
  }

  /** What a line's open list of games shows, after waiting for it to finish loading. */
  async list(term: string): Promise<GameList> {
    const row = await this.row(term);
    await this.page.waitForFunction(
      (item) => {
        const panel = item.querySelector<HTMLElement>('.games');
        const status = panel?.querySelector('p')?.textContent;
        const button = panel?.querySelector<HTMLButtonElement>(':scope > button');
        return panel?.hidden === false && status !== 'Loading…' && !button?.disabled;
      },
      {},
      row,
    );
    return row.evaluate((item) => {
      const panel = item.querySelector('.games')!;
      const years: ListedYear[] = [];
      for (const entry of panel.querySelectorAll('li')) {
        if (entry.className === 'year') {
          years.push({
            year: entry.firstChild!.textContent ?? '',
            label: entry.querySelector('span')!.textContent,
            games: [],
          });
        } else {
          const link = entry.querySelector('a')!;
          const time = entry.querySelector('time')!;
          years.at(-1)!.games.push({
            date: time.dateTime,
            day: time.textContent,
            name: link.querySelector('span')!.textContent,
            href: link.href,
          });
        }
      }
      const button = panel.querySelector<HTMLButtonElement>(':scope > button')!;
      return {
        status: panel.querySelector('p')!.textContent,
        years,
        button: button.hidden ? null : button.textContent,
      };
    });
  }

  /** Press "Show more" below a line's open list until every game is listed, and return the list. */
  async listAll(term: string): Promise<GameList> {
    let list = await this.list(term);
    while (list.button === 'Show more') {
      await this.clickInRow(term, 'Show more');
      list = await this.list(term);
    }
    return list;
  }

  /**
   * The cells of the data table, a row for each year after the headings. Opens it if it's closed,
   * since it's only filled in while it's open.
   */
  async table(): Promise<string[][]> {
    if (!(await this.page.$eval('#table-view', (e) => (e as HTMLDetailsElement).open))) {
      await this.page.click('#table-view summary');
      await this.page.waitForSelector('#table tbody tr');
    }
    return this.page.$eval('#table', (table) =>
      [...table.querySelectorAll('tr')].map((row) =>
        [...row.cells].map((cell) => cell.textContent),
      ),
    );
  }

  /** How far the page is wider than the window, which is 0 unless it scrolls sideways. */
  async overflow(): Promise<number> {
    return this.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  }

  /** Save a screenshot of the whole page. */
  async screenshot(path: `${string}.png`): Promise<void> {
    await this.page.screenshot({ path, fullPage: true });
  }
}
