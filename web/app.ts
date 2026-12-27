import { Chart, swatch } from './chart.ts';
import { sum } from './counts.ts';
import { make } from './dom.ts';
import { formatGames, formatShare, formatYears, isExact } from './format.ts';
import { Engine, MAX_SMOOTHING } from './engine.ts';
import type { Game, QueryOptions, Series } from './engine.ts';
import { yearOf } from './index-format.ts';
import type { Manifest } from './index-format.ts';

type State = QueryOptions & { content: string };

/** A line on the chart. */
interface Entry {
  series: Series;
  /** The series this is a part of, when that is split. */
  parent: Series | null;
}

const DEFAULT_CONTENT = 'Zombie,Dungeon,Simulator,Escape';
const DEFAULT_YEAR_START = 2006;
const DEFAULT_SMOOTHING = 1;
const SMOOTHING_CHOICES = [0, 1, 2, 3, 4, 5, 10, 20, 50];
const MAX_RANGES = 5;
const PAGE_SIZE = 200;

function byId<T extends HTMLElement>(id: string, type: new () => T): T {
  const element = document.getElementById(id);
  if (!(element instanceof type)) {
    throw new Error(`#${id} is missing`);
  }
  return element;
}

/** Loads a file of the search index. The folder's name changes with its contents, so files can be cached for good. */
async function loadIndexFile(path: string): Promise<unknown> {
  const response = await fetch(`${document.body.dataset['index']}/${path}`);
  if (!response.ok) {
    throw new Error(`${path} returned ${response.status}`);
  }
  return response.json();
}

const form = byId('form', HTMLFormElement);
const contentInput = byId('content', HTMLInputElement);
const yearStartInput = byId('year-start', HTMLInputElement);
const yearEndInput = byId('year-end', HTMLInputElement);
const caseInput = byId('case-insensitive', HTMLInputElement);
const smoothingInput = byId('smoothing', HTMLSelectElement);
const results = byId('results', HTMLElement);
const notices = byId('notices', HTMLElement);
const termList = byId('terms', HTMLUListElement);
const tableView = byId('table-view', HTMLDetailsElement);
const table = byId('table', HTMLTableElement);

const chart = new Chart(byId('chart', HTMLElement), toggle);

let engine: Engine;
let state: State;
let series: Series[] = [];
/** The terms of combined lines that are split into their parts. */
let expanded = new Set<string>();
/** The years on the chart, which lag behind the form while a search loads. */
let shownYears = { start: 0, end: 0 };
/** What is being loaded, so that a slow search can't replace a newer one. */
let latestSearch = 0;

function stateFromUrl(): State {
  const params = new URLSearchParams(location.search);
  const number = (name: string, fallback: number, min: number, max: number) => {
    const value = parseInt(params.get(name) ?? '', 10);
    return Math.min(max, Math.max(min, Number.isNaN(value) ? fallback : value));
  };
  const { firstYear, lastYear } = engine;
  const yearStart = number('year_start', DEFAULT_YEAR_START, firstYear, lastYear);
  return {
    content: params.get('content') ?? DEFAULT_CONTENT,
    yearStart,
    yearEnd: number('year_end', lastYear, yearStart, lastYear),
    smoothing: number('smoothing', DEFAULT_SMOOTHING, 0, MAX_SMOOTHING),
    caseInsensitive: params.get('case_insensitive') === 'true',
  };
}

function fillForm(): void {
  contentInput.value = state.content;
  yearStartInput.value = String(state.yearStart);
  yearEndInput.value = String(state.yearEnd);
  caseInput.checked = state.caseInsensitive;
  const choices = [...new Set([...SMOOTHING_CHOICES, state.smoothing])].sort((a, b) => a - b);
  smoothingInput.replaceChildren(
    ...choices.map((choice) => new Option(String(choice), String(choice))),
  );
  smoothingInput.value = String(state.smoothing);
}

function showNotices(messages: string[]) {
  notices.replaceChildren(...messages.map((message) => make('p', '', message)));
}

async function load(): Promise<void> {
  const search = ++latestSearch;
  fillForm();
  document.title = state.content ? `${state.content} - Condensate` : 'Condensate';
  results.classList.add('loading');
  try {
    const found = await engine.search(state.content, state);
    if (search !== latestSearch) {
      return;
    }
    series = found.series;
    shownYears = { start: state.yearStart, end: state.yearEnd };
    // As on Google's viewer, wildcards and inflections start split and case variants start merged.
    expanded = new Set(
      series
        .filter((item) => item.type === 'wildcard' || item.type === 'inflection')
        .map((item) => item.term),
    );
    results.hidden = series.length === 0;
    // A search of only commas has no terms, so it finds nothing to say either.
    showNotices(
      series.length === 0 && found.notices.length === 0
        ? ['Enter a word or a two-word phrase to search for.']
        : found.notices,
    );
    render();
  } catch (error) {
    if (search !== latestSearch) {
      return;
    }
    console.error(error);
    results.hidden = true;
    showNotices(['The data for this search couldn’t be loaded. Try again, or reload the page.']);
  }
  results.classList.remove('loading');
}

/** Every line on the chart, merged or split. */
function entries(): Entry[] {
  return series.flatMap((item): Entry[] =>
    expanded.has(item.term)
      ? item.children.map((child) => ({ series: child, parent: item }))
      : [{ series: item, parent: null }],
  );
}

/** Splits a combined line, or merges the parts back. */
function toggle(term: string): void {
  if (!expanded.delete(term)) {
    expanded.add(term);
  }
  render();
}

function render(): void {
  const all = entries();
  chart.update(
    all.map(({ series: item, parent }, slot) => ({
      id: `${parent?.term ?? ''}\n${item.term}`,
      label: item.label,
      slot,
      values: item.values,
      games: item.games,
      gamesExact: item.gamesExact,
      toggles: parent?.term ?? (item.children.length > 0 ? item.term : null),
    })),
    shownYears.start,
  );

  const rows: HTMLElement[] = [];
  for (const [slot, { series: item, parent }] of all.entries()) {
    if (parent && item === parent.children[0]) {
      rows.push(termRow(parent, null, 'Merge'));
    }
    const row = termRow(item, slot, item.children.length > 0 ? 'Split' : null);
    row.classList.toggle('child', parent !== null);
    rows.push(row);
  }
  termList.replaceChildren(...rows);
  // The table is closed unless someone opens it, so it's only filled in then.
  if (tableView.open) {
    renderTable(all);
  }
}

interface YearRange {
  from: number;
  to: number;
  count: number;
}

/** Divides the years into ranges holding roughly equal numbers of games. */
function yearRanges(games: number[]) {
  const total = sum(games);
  const ranges: YearRange[] = [];
  let seen = 0;
  let current: YearRange | null = null;
  for (const [i, count] of games.entries()) {
    if (count === 0) {
      continue;
    }
    const year = shownYears.start + i;
    current ??= { from: year, to: year, count: 0 };
    current.to = year;
    current.count += count;
    seen += count;
    if (seen >= (total * (ranges.length + 1)) / MAX_RANGES) {
      ranges.push(current);
      current = null;
    }
  }
  if (current) {
    ranges.push(current);
  }
  return { total, ranges };
}

type ChipLabel = (count: number, exact: boolean) => string;

function termRow(item: Series, slot: number | null, toggleLabel: string | null) {
  const row = make('li');
  const head = make('div', 'term');
  if (slot !== null) {
    head.append(swatch(slot));
  }
  head.append(make('span', 'term-name', item.label));
  const chips = make('div', 'ranges');
  const panel = make('div', 'games');
  panel.hidden = true;

  const addChip = (label: ChipLabel, from: number, to: number, count: number) => {
    const chip = make('button');
    chip.type = 'button';
    let known = { count, exact: item.gamesExact };
    const show = () => {
      chip.textContent = label(known.count, known.exact);
      chip.title = formatGames(known.count, known.exact);
    };
    show();
    chip.setAttribute('aria-expanded', 'false');
    chip.addEventListener('click', () => {
      const wasOpen = chip.getAttribute('aria-expanded') === 'true';
      for (const other of chips.children) {
        other.setAttribute('aria-expanded', 'false');
      }
      panel.hidden = wasOpen;
      if (!wasOpen) {
        chip.setAttribute('aria-expanded', 'true');
        openGames(panel, item, from, to, known, (listed) => {
          known = { count: listed, exact: true };
          show();
        });
      }
    });
    chips.append(chip);
  };

  const { total, ranges } = yearRanges(item.games);
  if (total === 0) {
    chips.append(make('span', 'hint', 'No games in these years'));
  } else {
    addChip(
      (count, exact) =>
        isExact(count, exact)
          ? `All ${count.toLocaleString()}`
          : `All (up to ${count.toLocaleString()})`,
      shownYears.start,
      shownYears.end,
      total,
    );
    if (ranges.length > 1) {
      for (const { from, to, count } of ranges) {
        addChip(() => formatYears(from, to), from, to, count);
      }
    }
  }
  head.append(chips);
  if (toggleLabel !== null) {
    const button = make('button', 'split', toggleLabel);
    button.type = 'button';
    button.addEventListener('click', () => {
      toggle(item.term);
    });
    head.append(button);
  }
  row.append(head, panel);
  return row;
}

/** Lists games in a panel. Calls `onListed` with the exact count once all of them are shown. */
function openGames(
  panel: HTMLElement,
  item: Series,
  from: number,
  to: number,
  { count, exact }: { count: number; exact: boolean },
  onListed: (count: number) => void,
) {
  const years = item.games.flatMap((matches, i) => {
    const year = shownYears.start + i;
    return matches > 0 && year >= from && year <= to ? [year] : [];
  });
  const listGames = () => engine.listGames(item.texts, years, count <= PAGE_SIZE);
  let games = listGames();
  const status = make('p', '', 'Loading…');
  const list = make('ol');
  const more = make('button', '', 'Show more');
  more.type = 'button';
  more.hidden = true;
  panel.replaceChildren(status, list, more);
  let shown = 0;
  let current: { year: number; games: number; label: HTMLElement } | null = null;
  /** The count under a heading is an upper limit until all games of that year are listed. */
  const finishYear = () => {
    if (current) {
      current.label.textContent = formatGames(current.games, true);
    }
  };

  const showPage = async () => {
    more.disabled = true;
    try {
      const page: Game[] = [];
      let finished = false;
      while (page.length < PAGE_SIZE && !finished) {
        const next = await games.next();
        if (!next.done) {
          page.push(next.value);
        }
        finished = next.done === true || (exact && shown + page.length >= count);
      }
      for (const game of page) {
        const year = yearOf(game.releaseDate);
        if (current?.year !== year) {
          finishYear();
          const heading = make('li', 'year', String(year));
          const inYear = item.games[year - shownYears.start] ?? 0;
          const label = make('span', '', formatGames(inYear, item.gamesExact));
          heading.append(label);
          list.append(heading);
          current = { year, games: 0, label };
        }
        current.games++;
        list.append(gameRow(game));
      }
      shown += page.length;
      if (finished) {
        finishYear();
        onListed(shown);
      }
      status.textContent = finished
        ? `${formatGames(shown, true)}${shown === 1 ? '' : ', oldest first'}`
        : `First ${shown.toLocaleString()} of ${formatGames(count, exact)}, oldest first`;
      more.textContent = 'Show more';
      more.hidden = finished;
    } catch (error) {
      console.error(error);
      // A generator that failed is finished, so start the list again.
      games = listGames();
      list.replaceChildren();
      shown = 0;
      current = null;
      status.textContent = 'The games couldn’t be loaded.';
      more.textContent = 'Try again';
      more.hidden = false;
    }
    more.disabled = false;
  };
  more.addEventListener('click', showPage);
  void showPage();
}

/** The year is in the heading above. Release dates have no time zone, so none may shift them. */
const DAY = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

function gameRow(game: Game) {
  const row = make('li');
  const date = make('time', '', DAY.format(new Date(game.releaseDate)));
  date.dateTime = game.releaseDate;
  const link = make('a');
  link.href = `https://store.steampowered.com/app/${game.appId}/`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.append(date, make('span', '', game.name));
  row.append(link);
  return row;
}

function renderTable(all: Entry[]) {
  const head = make('thead');
  const headRow = make('tr');
  for (const label of ['Year', ...all.map((entry) => entry.series.label)]) {
    const cell = make('th', '', label);
    cell.scope = 'col';
    headRow.append(cell);
  }
  head.append(headRow);
  const body = make('tbody');
  for (let year = shownYears.start; year <= shownYears.end; year++) {
    const row = make('tr');
    const heading = make('th', '', String(year));
    heading.scope = 'row';
    row.append(heading);
    for (const entry of all) {
      row.append(make('td', '', formatShare(entry.series.values[year - shownYears.start] ?? null)));
    }
    body.append(row);
  }
  table.replaceChildren(head, body);
}

function submit(): void {
  if (!form.reportValidity()) {
    return;
  }
  const from = Number(yearStartInput.value);
  const to = Number(yearEndInput.value);
  state = {
    content: contentInput.value.trim(),
    yearStart: Math.min(from, to),
    yearEnd: Math.max(from, to),
    smoothing: Number(smoothingInput.value),
    caseInsensitive: caseInput.checked,
  };
  const params = new URLSearchParams({
    content: state.content,
    year_start: String(state.yearStart),
    year_end: String(state.yearEnd),
    smoothing: String(state.smoothing),
  });
  if (state.caseInsensitive) {
    params.set('case_insensitive', 'true');
  }
  const url = `?${params}`;
  if (url !== location.search) {
    history.pushState(null, '', url);
  }
  void load();
}

tableView.addEventListener('toggle', () => {
  if (tableView.open) {
    renderTable(entries());
  }
});
form.addEventListener('submit', (event) => {
  event.preventDefault();
  submit();
});
for (const input of [yearStartInput, yearEndInput, caseInput, smoothingInput]) {
  input.addEventListener('change', submit);
}
window.addEventListener('popstate', () => {
  state = stateFromUrl();
  void load();
});

for (const input of [yearStartInput, yearEndInput]) {
  // The arrows beside the box, which stand in for the browser's own.
  input.parentElement?.addEventListener('click', ({ target }) => {
    if (!(target instanceof HTMLButtonElement)) {
      return;
    }
    const before = input.value;
    if (target.className === 'up') {
      input.stepUp();
    } else {
      input.stepDown();
    }
    if (input.value !== before) {
      submit();
    }
  });
}
async function start(): Promise<void> {
  const manifest = JSON.parse(byId('manifest', HTMLScriptElement).text) as Manifest;
  engine = new Engine(manifest, loadIndexFile);
  state = stateFromUrl();
  for (const input of [yearStartInput, yearEndInput]) {
    input.min = String(engine.firstYear);
    input.max = String(engine.lastYear);
  }
  const crawled = new Date(manifest.crawledAt * 1000).toLocaleDateString(undefined, {
    dateStyle: 'long',
  });
  byId('footer', HTMLElement).textContent =
    `${manifest.gameCount.toLocaleString()} released games from the Steam store, as of ${crawled}. ` +
    'Not affiliated with Valve.';
  form.inert = false;
  await load();
}

try {
  await start();
} catch (error) {
  console.error(error);
  showNotices(['The data couldn’t be loaded. Reload the page to try again.']);
}
