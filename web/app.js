import { Chart, formatGames, formatShare, swatch } from './chart.js';
import { Engine, MAX_SMOOTHING } from './engine.ts';

/** @typedef {import('./engine.ts').Series} Series */
/** @typedef {import('./engine.ts').Game} Game */
/** @typedef {import('./gold.ts').Manifest} Manifest */
/** @typedef {{ series: Series, id: string, slot: number, parent: string | null }} Entry */
/** @typedef {{ content: string, yearStart: number, yearEnd: number, smoothing: number, caseInsensitive: boolean }} State */

const DEFAULT_CONTENT = 'Zombie,Dungeon,Simulator,Escape';
const DEFAULT_YEAR_START = 2006;
const DEFAULT_SMOOTHING = 1;
const SMOOTHING_CHOICES = [0, 1, 2, 3, 4, 5, 10, 20, 50];
const MAX_RANGES = 5;
const PAGE_SIZE = 100;

/**
 * @template {HTMLElement} T
 * @param {string} id
 * @param {new () => T} type
 * @returns {T}
 */
function byId(id, type) {
  const element = document.getElementById(id);
  if (!(element instanceof type)) {
    throw new Error(`#${id} is missing`);
  }
  return element;
}

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} name
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElementTagNameMap[K]}
 */
function make(name, className = '', text = '') {
  const element = document.createElement(name);
  element.className = className;
  element.textContent = text;
  return element;
}

/**
 * Loads a gold file. The folder's name changes with its contents, so files can be cached for good.
 * @param {string} path
 * @returns {Promise<unknown>}
 */
async function loadGold(path) {
  const response = await fetch(`${document.body.dataset['gold']}/${path}`);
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
const table = byId('table', HTMLTableElement);

const chart = new Chart(byId('chart', HTMLElement), toggle);

/** @type {Engine} */
let engine;
/** @type {State} */
let state;
/** @type {Series[]} */
let series = [];
/** The combined lines currently split into their parts. @type {Set<string>} */
let expanded = new Set();
/** The years on the chart, which lag behind the form while a search loads. */
let shownYears = { start: 0, end: 0 };
/** What is being loaded, so that a slow search can't replace a newer one. */
let latestSearch = 0;

/** @returns {State} */
function stateFromUrl() {
  const params = new URLSearchParams(location.search);
  /**
   * @param {string} name
   * @param {number} fallback
   * @param {number} min
   * @param {number} max
   */
  const number = (name, fallback, min, max) => {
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

function fillForm() {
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

/** @param {string[]} messages */
function showNotices(messages) {
  notices.replaceChildren(...messages.map((message) => make('p', '', message)));
}

async function load() {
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
    showNotices(
      state.content === '' ? ['Enter a word or a two-word phrase to search for.'] : found.notices,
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

/** Every line, merged or split, with a fixed colour slot. @returns {Entry[]} */
function entries() {
  let slot = 0;
  return series.flatMap(
    /** @returns {Entry[]} */ (item) => {
      if (!expanded.has(item.term)) {
        return [{ series: item, id: item.term, slot: slot++, parent: null }];
      }
      return item.children.map((child) => ({
        series: child,
        id: `${item.term}\n${child.term}`,
        slot: slot++,
        parent: item.term,
      }));
    },
  );
}

/** Splits a combined line, or merges the parts back. @param {string} id */
function toggle(id) {
  const term = id.split('\n')[0] ?? id;
  if (!expanded.delete(term)) {
    expanded.add(term);
  }
  render();
}

function render() {
  const all = entries();
  chart.update(
    all.map(({ series: item, id, slot, parent }) => ({
      id,
      label: item.label,
      slot,
      values: item.values,
      games: item.games,
      gamesExact: item.gamesExact,
      toggles: parent !== null || item.children.length > 0,
    })),
    shownYears.start,
  );

  const rows = [];
  let previousParent = null;
  for (const entry of all) {
    if (entry.parent !== null && entry.parent !== previousParent) {
      const parent = series.find((item) => item.term === entry.parent);
      if (parent) {
        rows.push(termRow(parent, null, 'Merge'));
      }
    }
    previousParent = entry.parent;
    const row = termRow(
      entry.series,
      entry.slot,
      entry.series.children.length > 0 ? 'Split' : null,
    );
    row.classList.toggle('child', entry.parent !== null);
    rows.push(row);
  }
  termList.replaceChildren(...rows);
  renderTable(all);
}

/**
 * Divides the years into ranges holding roughly equal numbers of games.
 * @param {number[]} games
 */
function yearRanges(games) {
  const total = games.reduce((sum, count) => sum + count, 0);
  /** @type {{ from: number, to: number, count: number }[]} */
  const ranges = [];
  let seen = 0;
  /** @type {{ from: number, to: number, count: number } | null} */
  let current = null;
  games.forEach((count, i) => {
    if (count === 0) {
      return;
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
  });
  if (current) {
    ranges.push(current);
  }
  return { total, ranges };
}

/**
 * @param {Series} item
 * @param {number | null} slot
 * @param {string | null} toggleLabel
 */
function termRow(item, slot, toggleLabel) {
  const row = make('li');
  const head = make('div', 'term');
  if (slot !== null) {
    head.append(swatch(slot));
  }
  head.append(make('span', 'term-name', item.label));
  const chips = make('div', 'ranges');
  const panel = make('div', 'games');
  panel.hidden = true;

  /**
   * @param {string} text
   * @param {number} from
   * @param {number} to
   * @param {number} count
   */
  const addChip = (text, from, to, count) => {
    const chip = make('button', 'chip', text);
    chip.type = 'button';
    chip.title = formatGames(count, item.gamesExact);
    chip.setAttribute('aria-expanded', 'false');
    chip.addEventListener('click', () => {
      const wasOpen = chip.getAttribute('aria-expanded') === 'true';
      for (const other of chips.children) {
        other.setAttribute('aria-expanded', 'false');
      }
      panel.hidden = wasOpen;
      if (!wasOpen) {
        chip.setAttribute('aria-expanded', 'true');
        openGames(panel, item, from, to, count);
      }
    });
    chips.append(chip);
  };

  const { total, ranges } = yearRanges(item.games);
  if (total === 0) {
    chips.append(make('span', 'hint', 'No games in these years'));
  } else {
    addChip(
      item.gamesExact || total === 1
        ? `All ${total.toLocaleString()}`
        : `All (up to ${total.toLocaleString()})`,
      shownYears.start,
      shownYears.end,
      total,
    );
    if (ranges.length > 1) {
      for (const { from, to, count } of ranges) {
        addChip(from === to ? String(from) : `${from}–${to}`, from, to, count);
      }
    }
  }
  head.append(chips);
  if (toggleLabel !== null) {
    const button = make('button', 'chip split', toggleLabel);
    button.type = 'button';
    button.addEventListener('click', () => {
      toggle(item.term);
    });
    head.append(button);
  }
  row.append(head, panel);
  return row;
}

/**
 * @param {HTMLElement} panel
 * @param {Series} item
 * @param {number} from
 * @param {number} to
 * @param {number} count How many games to expect.
 */
function openGames(panel, item, from, to, count) {
  let games = engine.listGames(item.texts, from, to);
  const status = make('p', '', 'Loading…');
  const list = make('ol');
  const more = make('button', 'chip', 'Show more');
  more.type = 'button';
  more.hidden = true;
  panel.replaceChildren(status, list, more);

  const showPage = async () => {
    more.disabled = true;
    try {
      const page = [];
      let finished = false;
      while (page.length < PAGE_SIZE && !finished) {
        const next = await games.next();
        if (next.done) {
          finished = true;
        } else {
          page.push(gameRow(next.value));
        }
      }
      list.append(...page);
      const now = list.children.length;
      finished ||= item.gamesExact && now >= count;
      status.textContent = finished
        ? `${formatGames(now, true)}${now === 1 ? '' : ', oldest first'}`
        : `First ${now.toLocaleString()} of ${formatGames(count, item.gamesExact)}, oldest first`;
      more.textContent = 'Show more';
      more.hidden = finished;
    } catch (error) {
      console.error(error);
      // A generator that failed is finished, so start the list again.
      games = engine.listGames(item.texts, from, to);
      list.replaceChildren();
      status.textContent = 'The games couldn’t be loaded.';
      more.textContent = 'Try again';
      more.hidden = false;
    }
    more.disabled = false;
  };
  more.addEventListener('click', showPage);
  void showPage();
}

/** @param {Game} game */
function gameRow(game) {
  const row = make('li');
  const date = make('time', '', game.releaseDate);
  date.dateTime = game.releaseDate;
  const link = make('a', '', game.name);
  link.href = `https://store.steampowered.com/app/${game.appId}/`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  row.append(date, link);
  return row;
}

/** @param {Entry[]} all */
function renderTable(all) {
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

function submit() {
  if (!form.reportValidity()) {
    return;
  }
  const years = [Number(yearStartInput.value), Number(yearEndInput.value)].sort((a, b) => a - b);
  state = {
    content: contentInput.value.trim(),
    yearStart: years[0] ?? engine.firstYear,
    yearEnd: years[1] ?? engine.lastYear,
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

async function start() {
  const manifest = /** @type {Manifest} */ (await loadGold('manifest.json'));
  engine = new Engine(manifest, loadGold);
  for (const input of [yearStartInput, yearEndInput]) {
    input.min = String(engine.firstYear);
    input.max = String(engine.lastYear);
  }
  const date = new Date(manifest.crawledAt * 1000).toLocaleDateString(undefined, {
    dateStyle: 'long',
  });
  byId('footer', HTMLElement).textContent =
    `${manifest.gameCount.toLocaleString()} released games from the Steam store, as of ${date}. ` +
    'Not affiliated with Valve or Google.';
  state = stateFromUrl();
  form.inert = false;
  await load();
}

try {
  await start();
} catch (error) {
  console.error(error);
  showNotices(['The data couldn’t be loaded. Reload the page to try again.']);
}
