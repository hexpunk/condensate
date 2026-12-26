import { mkdir } from 'node:fs/promises';
import { afterAll, afterEach, beforeAll, beforeEach, expect } from 'vitest';
import { SiteBrowser, type Site } from './site.ts';

/**
 * Give each test in a file a new window with the default search loaded, or the query given. A test
 * fails if there were any errors on the page it didn't take, and a failed test saves a screenshot
 * in browser/failures.
 */
export function useSite(query = ''): () => Site {
  let browser: SiteBrowser;
  let site: Site;

  beforeAll(async () => {
    browser = await SiteBrowser.launch();
  });
  afterAll(async () => {
    await browser?.close();
  });

  beforeEach(async () => {
    site = await browser.open(query);
  });
  afterEach(async ({ task }) => {
    const { errors } = site;
    if (task.result?.state === 'fail' || errors.length > 0) {
      await mkdir('browser/failures', { recursive: true });
      const name = task.name.replace(/[^a-z0-9]+/gi, '-');
      // The page may have hung, which shouldn't hide the real failure.
      await site.screenshot(`browser/failures/${name}.png`).catch(() => {});
    }
    await site.close();
    expect(errors, 'errors on the page').toEqual([]);
  });

  return () => site;
}
