import { expect, it } from 'vitest';
import { DEFAULT_TERMS, gamesWith } from './fixture.ts';
import type { Site } from './site.ts';
import { useSite } from './useSite.ts';

const site = useSite();

const DEFAULT_CONTENT = DEFAULT_TERMS.join(',');

const value = (s: Site, selector: string) =>
  s.page.$eval(selector, (e) => (e as HTMLInputElement).value);

/** How many years the data table has, opening it if it's closed, since it's filled in then. */
async function tableRows(s: Site): Promise<number> {
  if (!(await s.page.$eval('#table-view', (e) => (e as HTMLDetailsElement).open))) {
    await s.page.click('#table-view summary');
    await s.page.waitForSelector('#table tbody tr');
  }
  return s.page.$$eval('#table tbody tr', (rows) => rows.length);
}

const resultsShown = (s: Site) => s.page.$eval('#results', (e) => !(e as HTMLElement).hidden);

it('sending the form searches, and Back and Forward go between searches', async () => {
  const s = site();
  await s.search('Goat, Cat');
  expect(await s.terms()).toStrictEqual(['Goat', 'Cat']);
  expect(await s.page.title()).toBe('Goat, Cat - Condensate');
  const search = '?content=Goat%2C+Cat&year_start=2006&year_end=2024&smoothing=1';
  expect(await s.page.evaluate(() => location.search)).toBe(search);

  await s.page.goBack();
  await s.settled('');
  expect(await s.terms()).toStrictEqual(DEFAULT_CONTENT.split(','));
  expect(await value(s, '#content')).toBe(DEFAULT_CONTENT);

  await s.page.goForward();
  await s.settled(search);
  expect(await s.terms()).toStrictEqual(['Goat', 'Cat']);
  expect(await value(s, '#content')).toBe('Goat, Cat');
});

it('a link to a search fills in the form', async () => {
  const s = site();
  await s.load('?content=Goat&year_start=2010&year_end=2020&smoothing=3&case_insensitive=true');
  expect(await value(s, '#content')).toBe('Goat');
  expect(await value(s, '#year-start')).toBe('2010');
  expect(await value(s, '#year-end')).toBe('2020');
  expect(await value(s, '#smoothing')).toBe('3');
  expect(await s.page.$eval('#case-insensitive', (e) => (e as HTMLInputElement).checked)).toBe(
    true,
  );
  expect(await s.terms()).toStrictEqual(['Goat (All)']);
});

it.each([
  ['before and after the data', '?content=Goat&year_start=1990&year_end=2100', '2006', '2024'],
  ['the wrong way round', '?content=Goat&year_start=2020&year_end=2010', '2020', '2020'],
  ['not numbers', '?content=Goat&year_start=soon&year_end=', '2006', '2024'],
])("a link's years %s are kept within the data", async (_, query, start, end) => {
  const s = site();
  await s.load(query);
  expect([await value(s, '#year-start'), await value(s, '#year-end')]).toStrictEqual([start, end]);
  expect(await tableRows(s)).toBe(Number(end) - Number(start) + 1);
});

it('the arrows beside the years step them, within the data', async () => {
  const s = site();
  const click = async (arrow: string) => {
    await s.page.click(arrow);
    await s.settled();
    return [await value(s, '#year-start'), await value(s, '#year-end')];
  };
  expect(await click('#year-start ~ .down')).toStrictEqual(['2006', '2024']);
  expect(await click('#year-start ~ .up')).toStrictEqual(['2007', '2024']);
  expect(await s.page.evaluate(() => location.search)).toContain('year_start=2007');
  expect(await click('#year-end ~ .up')).toStrictEqual(['2007', '2024']);
  expect(await click('#year-end ~ .down')).toStrictEqual(['2007', '2023']);
  expect(await tableRows(s)).toBe(17);
});

it('years typed the wrong way round are swapped', async () => {
  const s = site();
  await s.page.$eval('#year-start', (e) => {
    (e as HTMLInputElement).value = '2020';
  });
  await s.page.$eval('#year-end', (e) => {
    (e as HTMLInputElement).value = '2010';
  });
  await s.search('Goat');
  expect([await value(s, '#year-start'), await value(s, '#year-end')]).toStrictEqual([
    '2010',
    '2020',
  ]);
  expect(await s.page.evaluate(() => location.search)).toContain('year_start=2010&year_end=2020');
});

it('changing the options searches again', async () => {
  const s = site();
  await s.search('goat');
  expect(await s.terms()).toStrictEqual(['goat']);
  await s.page.click('#case-insensitive');
  await s.settled();
  expect(await s.terms()).toStrictEqual(['goat (All)']);
  const anyCase = gamesWith('goat', { caseInsensitive: true });
  expect(await s.chips('goat (All)')).toContain(`All ${anyCase.length}`);
  await s.page.select('#smoothing', '0');
  await s.settled();
  expect(await s.page.evaluate(() => location.search)).toBe(
    '?content=goat&year_start=2006&year_end=2024&smoothing=0&case_insensitive=true',
  );
});

it.each([
  [
    'a word no name has',
    'qqqzz',
    ['No game names contain “qqqzz” with that capitalization.'],
    false,
  ],
  [
    'some words no name has',
    'Goat, qqqzz',
    ['No game names contain “qqqzz” with that capitalization.'],
    true,
  ],
  ['only commas', ' , ', ['Enter a word or a two-word phrase to search for.'], false],
  ['a mistake', '(Goat', [expect.stringContaining('parenthesis is not closed')], false],
])('explains a search with %s', async (_, content, notices, shown) => {
  const s = site();
  await s.search(content);
  expect(await s.notices()).toStrictEqual(notices);
  expect(await resultsShown(s)).toBe(shown);
});

it('says so when the data for a search fails to load, and loads it on the next try', async () => {
  const s = site();
  const stop = await s.failRequests('/chart/');
  await s.search('Cat');
  expect(await s.notices()).toStrictEqual([
    'The data for this search couldn’t be loaded. Try again, or reload the page.',
  ]);
  expect(await resultsShown(s)).toBe(false);
  expect(s.takeErrors()).toHaveLength(1);
  await stop();
  await s.search('Cat');
  expect(await s.notices()).toStrictEqual([]);
  expect(await s.terms()).toStrictEqual(['Cat']);
});

it("says so when the page can't start", async () => {
  const s = site();
  await s.page.setRequestInterception(true);
  s.page.on('request', (request) => {
    if (!request.isNavigationRequest()) {
      void request.continue();
      return;
    }
    void fetch(request.url())
      .then((response) => response.text())
      .then((html) =>
        request.respond({
          contentType: 'text/html',
          body: html.replace(/(<script id="manifest"[^>]*>)[^<]*/, '$1{'),
        }),
      );
  });
  await s.page.reload();
  await s.page.waitForFunction(
    () => document.querySelector('#notices')!.textContent !== 'Loading…',
  );
  expect(await s.notices()).toStrictEqual([
    'The data couldn’t be loaded. Reload the page to try again.',
  ]);
  expect(await s.page.$eval('#form', (e) => (e as HTMLFormElement).inert)).toBe(true);
  expect(s.takeErrors()).toHaveLength(1);
});
