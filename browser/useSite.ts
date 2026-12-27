import { mkdir } from 'node:fs/promises';
import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import { SiteBrowser, type Site } from './site.ts';

/** Where a failed test saves a screenshot. */
export const FAILURES = 'browser/failures';

/**
 * Give each test in a file a new window, opened at a query such as "?content=Goat" when the test
 * first asks for it, or at the default search. A test fails if there were any errors on the page it
 * didn't take, and a failed test saves a screenshot in FAILURES.
 */
export function useSite(): (query?: string) => Promise<Site> {
  let browser: SiteBrowser;
  let site: Site | undefined;

  beforeAll(async () => {
    browser = await SiteBrowser.launch();
  });
  afterAll(async () => {
    await browser?.close();
  });

  afterEach(async ({ task }) => {
    if (!site) {
      return;
    }
    const { errors } = site;
    if (task.result?.state === 'fail' || errors.length > 0) {
      await mkdir(FAILURES, { recursive: true });
      const name = task.name.replace(/[^a-z0-9]+/gi, '-');
      // The page may have hung, which shouldn't hide the real failure.
      await site.screenshot(`${FAILURES}/${name}.png`).catch(() => undefined);
    }
    await site.close();
    site = undefined;
    expect(errors, 'errors on the page').toEqual([]);
  });

  return async (query = '') => {
    if (site) {
      throw new Error('A test opens the site once. Use load() to go to another search.');
    }
    site = await browser.open(query);
    return site;
  };
}
