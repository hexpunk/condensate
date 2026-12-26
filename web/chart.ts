import { make, makeSvg } from './dom.ts';

interface Line {
  /** Tells the lines of one chart apart. */
  id: string;
  label: string;
  /** Position in the colour order. */
  slot: number;
  values: (number | null)[];
  games: number[];
  /** When false, `games` can count a game more than once. */
  gamesExact: boolean;
  /** The term to split or merge on right-click, if any. */
  toggles: string | null;
}

const COLORS = 8;
const LABEL_GAP = 17;
const MAX_TOOLTIP_ROWS = 14;
const HOVER_DISTANCE = 28;

function seriesColor(slot: number) {
  return `var(--series-${(slot % COLORS) + 1})`;
}

/** Colours repeat after eight lines, so the repeats are dashed. */
function isDashed(slot: number) {
  return Math.floor(slot / COLORS) % 2 === 1;
}

/** A short line in a series' colour, dashed if the series is, as a key to it. */
function keyLine(slot: number, x1: number, x2: number, y: number) {
  const line = makeSvg('line', {
    x1,
    x2,
    y1: y,
    y2: y,
    class: isDashed(slot) ? 'key dashed' : 'key',
  });
  line.style.stroke = seriesColor(slot);
  return line;
}

export function swatch(slot: number) {
  const svg = makeSvg('svg', { class: 'swatch', viewBox: '0 0 18 4', 'aria-hidden': 'true' });
  svg.append(keyLine(slot, 0, 18, 2));
  return svg;
}

export function formatGames(count: number, exact: boolean) {
  // At most one game can't be counted twice.
  const prefix = exact || count <= 1 ? '' : 'up to ';
  return `${prefix}${count.toLocaleString()} ${count === 1 ? 'game' : 'games'}`;
}

export function formatShare(value: number | null) {
  if (value === null) {
    return 'no data';
  }
  const percent = value * 100;
  const size = Math.abs(percent);
  const digits =
    size === 0 || size >= 100 ? 0 : Math.min(6, Math.max(1, 2 - Math.floor(Math.log10(size))));
  return `${percent.toFixed(digits)}%`;
}

function ticks(min: number, max: number) {
  const rough = (max - min) / 5;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5, 10].find((multiple) => multiple * power >= rough) ?? 10) * power;
  const result = [];
  for (let i = Math.floor(min / step); i <= Math.ceil(max / step - 1e-9); i++) {
    result.push(i * step);
  }
  return { result, step };
}

/** Spreads labels, sorted from the top down, so they don't overlap, keeping them inside the plot. */
function spread(labels: { y: number }[], top: number, bottom: number) {
  let previous = top - LABEL_GAP;
  for (const label of labels) {
    label.y = Math.max(label.y, previous + LABEL_GAP);
    previous = label.y;
  }
  let next = bottom + LABEL_GAP;
  for (const label of labels.toReversed()) {
    label.y = Math.min(label.y, next - LABEL_GAP);
    next = label.y;
  }
}

export class Chart {
  private readonly root: HTMLElement;
  private readonly onToggle: (term: string) => void;
  private lines: Line[] = [];
  private yearStart = 0;
  private readonly focused = new Set<string>();
  private active: string | null = null;
  /** The position of the year being read. */
  private cursor: number | null = null;
  private groups = new Map<string, SVGGElement[]>();
  private width = 0;

  constructor(root: HTMLElement, onToggle: (term: string) => void) {
    this.root = root;
    this.onToggle = onToggle;
    new ResizeObserver(() => {
      if (root.clientWidth !== this.width) {
        // Drawing changes the size being observed, so wait until the observer is done.
        requestAnimationFrame(() => {
          this.render();
        });
      }
    }).observe(root);
  }

  update(lines: Line[], yearStart: number): void {
    this.lines = lines;
    this.yearStart = yearStart;
    const ids = new Set(lines.map((line) => line.id));
    for (const id of this.focused) {
      if (!ids.has(id)) {
        this.focused.delete(id);
      }
    }
    this.active = null;
    this.render();
  }

  private render(): void {
    // The tooltip starts hidden, so no year is shown.
    this.cursor = null;
    this.width = this.root.clientWidth;
    const { lines, width } = this;
    if (width === 0 || lines.length === 0) {
      this.root.replaceChildren();
      return;
    }
    const height = width < 600 ? 340 : 460;
    const longest = Math.max(...lines.map((line) => line.label.length));
    const right = Math.min(width * 0.32, longest * 7.4 + 30);
    const plot = { left: 58, right: width - right, top: 14, bottom: height - 30 };
    const years = lines[0]?.values.length ?? 0;
    const values = lines.flatMap((line) => line.values.filter((value) => value !== null));
    const { result: marks, step } = ticks(Math.min(0, ...values), Math.max(...values, 0) || 0.0001);
    const low = marks[0] ?? 0;
    const high = marks.at(-1) ?? 1;
    const x = (i: number) =>
      years === 1
        ? (plot.left + plot.right) / 2
        : plot.left + (i / (years - 1)) * (plot.right - plot.left);
    const y = (value: number) =>
      plot.bottom - ((value - low) / (high - low)) * (plot.bottom - plot.top);

    const svg = makeSvg('svg', {
      viewBox: `0 0 ${width} ${height}`,
      height,
      role: 'img',
      tabindex: 0,
      'aria-label': `Line chart of ${lines.map((line) => line.label).join(', ')}, by release year. Use the arrow keys to read values.`,
    });
    const digits = Math.min(8, Math.max(0, -Math.floor(Math.log10(step * 100) + 1e-9)));
    for (const mark of marks) {
      const label = makeSvg('text', { x: plot.left - 8, y: y(mark) + 4, 'text-anchor': 'end' });
      label.textContent = `${(mark * 100).toFixed(digits)}%`;
      svg.append(
        makeSvg('line', {
          class: 'gridline',
          x1: plot.left,
          x2: plot.right,
          y1: y(mark),
          y2: y(mark),
        }),
        label,
      );
    }
    const every = Math.max(1, Math.ceil(years / Math.max(2, (plot.right - plot.left) / 60)));
    for (let i = 0; i < years; i += every) {
      const label = makeSvg('text', { x: x(i), y: height - 8, 'text-anchor': 'middle' });
      label.textContent = String(this.yearStart + i);
      svg.append(label);
    }
    const crosshair = makeSvg('line', {
      class: 'crosshair',
      y1: plot.top,
      y2: plot.bottom,
      visibility: 'hidden',
    });
    svg.append(crosshair);

    this.groups = new Map();
    const labels: { line: Line; y: number }[] = [];
    for (const line of lines) {
      const group = makeSvg('g', {});
      let path = '';
      let pen = 'M';
      line.values.forEach((value, i) => {
        if (value === null) {
          pen = 'M';
          return;
        }
        path += `${pen}${x(i).toFixed(1)},${y(value).toFixed(1)}`;
        // A year with gaps on both sides would otherwise be invisible.
        if (pen === 'M' && (line.values[i + 1] ?? null) === null) {
          path += 'h0.01';
        }
        pen = 'L';
      });
      const stroke = makeSvg('path', {
        d: path,
        class: isDashed(line.slot) ? 'series-line dashed' : 'series-line',
      });
      stroke.style.stroke = seriesColor(line.slot);
      group.append(stroke);
      svg.append(group);
      this.groups.set(line.id, [group]);
      const last = line.values.findLast((value) => value !== null);
      if (last !== undefined) {
        labels.push({ line, y: y(last) });
      }
    }

    // When there are too many lines to name, name the highest. The list below names them all.
    labels.sort((a, b) => a.y - b.y);
    labels.length = Math.min(labels.length, Math.floor((plot.bottom - plot.top) / LABEL_GAP));
    spread(labels, plot.top, plot.bottom);
    for (const { line, y: labelY } of labels) {
      const group = makeSvg('g', {});
      const key = keyLine(line.slot, plot.right + 6, plot.right + 16, labelY);
      const text = makeSvg('text', { class: 'end-label', x: plot.right + 21, y: labelY + 4 });
      const room = Math.floor((right - 24) / 7.2);
      text.textContent =
        line.label.length > room ? `${line.label.slice(0, room - 1)}…` : line.label;
      group.append(key, text);
      group.addEventListener('click', (event) => {
        event.stopPropagation();
        this.focus(line.id);
      });
      group.addEventListener('contextmenu', (event) => {
        if (line.toggles !== null) {
          event.preventDefault();
          event.stopPropagation();
          this.onToggle(line.toggles);
        }
      });
      svg.append(group);
      this.groups.get(line.id)?.push(group);
    }

    const tooltip = make('div', 'tooltip');
    tooltip.hidden = true;

    const showYear = (index: number | null) => {
      this.cursor = index;
      tooltip.hidden = index === null;
      crosshair.setAttribute('visibility', index === null ? 'hidden' : 'visible');
      this.highlight();
      if (index === null) {
        return;
      }
      crosshair.setAttribute('x1', String(x(index)));
      crosshair.setAttribute('x2', String(x(index)));
      this.fillTooltip(tooltip, index);
      const onLeft = x(index) > (plot.left + plot.right) / 2;
      tooltip.style.left = onLeft ? 'auto' : `${x(index) + 14}px`;
      tooltip.style.right = onLeft ? `${width - x(index) + 14}px` : 'auto';
    };

    const locate = (event: MouseEvent) => {
      const box = svg.getBoundingClientRect();
      const px = event.clientX - box.left;
      const py = event.clientY - box.top;
      if (px < plot.left - 10 || px > plot.right + 5) {
        return { index: null, nearest: null };
      }
      const position =
        years === 1 ? 0 : ((px - plot.left) / (plot.right - plot.left)) * (years - 1);
      const clamped = Math.min(years - 1, Math.max(0, position));
      const before = Math.floor(clamped);
      const after = Math.min(years - 1, before + 1);
      let nearest: Line | null = null;
      let best = HOVER_DISTANCE;
      for (const line of lines) {
        const a = line.values[before] ?? line.values[after] ?? null;
        const b = line.values[after] ?? a;
        if (a === null || b === null) {
          continue;
        }
        const distance = Math.abs(y(a + (b - a) * (clamped - before)) - py);
        if (distance < best) {
          best = distance;
          nearest = line;
        }
      }
      return { index: Math.round(clamped), nearest };
    };

    svg.addEventListener('pointermove', (event) => {
      const { index, nearest } = locate(event);
      const active = nearest?.id ?? null;
      // Most moves stay in the same year, near the same line.
      if (index === this.cursor && active === this.active) {
        return;
      }
      this.active = active;
      showYear(index);
    });
    svg.addEventListener('pointerleave', () => {
      this.active = null;
      showYear(null);
    });
    svg.addEventListener('click', (event) => {
      const { nearest } = locate(event);
      // The second click of a double-click must not focus anything again.
      if (nearest && event.detail < 2) {
        this.focus(nearest.id);
      }
    });
    svg.addEventListener('dblclick', () => {
      this.focused.clear();
      this.highlight();
    });
    svg.addEventListener('contextmenu', (event) => {
      const { nearest } = locate(event);
      if (nearest && nearest.toggles !== null) {
        event.preventDefault();
        this.onToggle(nearest.toggles);
      }
    });
    svg.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        showYear(null);
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        const move = event.key === 'ArrowRight' ? 1 : -1;
        const from = this.cursor ?? (move === 1 ? -1 : years);
        showYear(Math.min(years - 1, Math.max(0, from + move)));
      }
    });
    svg.addEventListener('blur', () => {
      showYear(null);
    });

    this.root.replaceChildren(svg, tooltip);
    this.highlight();
  }

  private focus(id: string): void {
    this.focused.add(id);
    this.highlight();
  }

  private highlight(): void {
    for (const [id, groups] of this.groups) {
      const dimmed = this.focused.size > 0 && !this.focused.has(id) && this.active !== id;
      for (const group of groups) {
        group.classList.toggle('dimmed', dimmed);
        group.classList.toggle('active', this.active === id);
      }
    }
  }

  private fillTooltip(tooltip: HTMLElement, index: number): void {
    const shown = this.lines
      .filter(
        (line) => this.focused.size === 0 || this.focused.has(line.id) || line.id === this.active,
      )
      .sort((a, b) => (b.values[index] ?? -Infinity) - (a.values[index] ?? -Infinity));
    const rows = shown.slice(0, MAX_TOOLTIP_ROWS).map((line) => {
      const row = make('div', line.id === this.active ? 'row active' : 'row');
      const games = formatGames(line.games[index] ?? 0, line.gamesExact);
      row.append(
        swatch(line.slot),
        make('strong', '', formatShare(line.values[index] ?? null)),
        make('span', '', `${line.label} (${games})`),
      );
      return row;
    });
    tooltip.replaceChildren(make('div', '', String(this.yearStart + index)), ...rows);
    if (shown.length > rows.length) {
      tooltip.append(make('div', '', `and ${shown.length - rows.length} more`));
    }
  }
}
