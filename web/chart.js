/**
 * @typedef {object} Line
 * @property {string} id
 * @property {string} label
 * @property {number} slot Position in the colour order, fixed for as long as the line exists.
 * @property {(number | null)[]} values
 * @property {number[]} games
 * @property {boolean} gamesExact When false, `games` can count a game more than once.
 * @property {boolean} toggles Whether right-click splits or merges it.
 */

const SVG = 'http://www.w3.org/2000/svg';
const COLORS = 8;
const LABEL_GAP = 17;
const MAX_TOOLTIP_ROWS = 14;
const HOVER_DISTANCE = 28;

/** @param {number} slot */
export function seriesColor(slot) {
  return `var(--series-${(slot % COLORS) + 1})`;
}

/**
 * Colours repeat after eight lines, so the repeats are dashed.
 * @param {number} slot
 */
export function isDashed(slot) {
  return Math.floor(slot / COLORS) % 2 === 1;
}

/** @param {number} slot */
export function swatch(slot) {
  const svg = svgElement('svg', { class: 'swatch', viewBox: '0 0 18 4', 'aria-hidden': 'true' });
  const line = svgElement('line', {
    x1: 0,
    x2: 18,
    y1: 2,
    y2: 2,
    class: isDashed(slot) ? 'key dashed' : 'key',
  });
  line.style.stroke = seriesColor(slot);
  svg.append(line);
  return svg;
}

/**
 * @param {number} count
 * @param {boolean} exact
 */
export function formatGames(count, exact) {
  // At most one game can't be counted twice.
  const prefix = exact || count <= 1 ? '' : 'up to ';
  return `${prefix}${count.toLocaleString()} ${count === 1 ? 'game' : 'games'}`;
}

/** @param {number | null} value */
export function formatShare(value) {
  if (value === null) {
    return 'no data';
  }
  const percent = value * 100;
  const size = Math.abs(percent);
  const digits =
    size === 0 || size >= 100 ? 0 : Math.min(6, Math.max(1, 2 - Math.floor(Math.log10(size))));
  return `${percent.toFixed(digits)}%`;
}

/**
 * @template {keyof SVGElementTagNameMap} K
 * @param {K} name
 * @param {Record<string, string | number>} attributes
 * @returns {SVGElementTagNameMap[K]}
 */
function svgElement(name, attributes) {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) {
    element.setAttribute(key, String(value));
  }
  return element;
}

/**
 * @param {number} min
 * @param {number} max
 */
function ticks(min, max) {
  const rough = (max - min) / 5;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5, 10].find((multiple) => multiple * power >= rough) ?? 10) * power;
  const result = [];
  for (let i = Math.floor(min / step); i <= Math.ceil(max / step - 1e-9); i++) {
    result.push(i * step);
  }
  return { result, step };
}

/** Spreads label positions so they don't overlap, keeping them inside the plot.
 * @param {{ y: number }[]} labels
 * @param {number} top
 * @param {number} bottom
 */
function spread(labels, top, bottom) {
  labels.sort((a, b) => a.y - b.y);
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
  /**
   * @param {HTMLElement} root
   * @param {(id: string) => void} onToggle
   */
  constructor(root, onToggle) {
    this.root = root;
    this.onToggle = onToggle;
    /** @type {Line[]} */
    this.lines = [];
    this.yearStart = 0;
    /** @type {Set<string>} */
    this.focused = new Set();
    /** @type {string | null} */
    this.active = null;
    /** @type {number | null} */
    this.cursor = null;
    /** @type {Map<string, SVGGElement[]>} */
    this.groups = new Map();
    this.width = 0;
    new ResizeObserver(() => {
      if (root.clientWidth !== this.width) {
        this.render();
      }
    }).observe(root);
  }

  /**
   * @param {Line[]} lines
   * @param {number} yearStart
   */
  update(lines, yearStart) {
    this.lines = lines;
    this.yearStart = yearStart;
    const ids = new Set(lines.map((line) => line.id));
    this.focused = new Set([...this.focused].filter((id) => ids.has(id)));
    this.active = null;
    this.cursor = null;
    this.render();
  }

  render() {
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
    /** @param {number} i */
    const x = (i) =>
      years === 1
        ? (plot.left + plot.right) / 2
        : plot.left + (i / (years - 1)) * (plot.right - plot.left);
    /** @param {number} value */
    const y = (value) => plot.bottom - ((value - low) / (high - low)) * (plot.bottom - plot.top);

    const svg = svgElement('svg', {
      viewBox: `0 0 ${width} ${height}`,
      height,
      role: 'img',
      tabindex: 0,
      'aria-label': `Line chart of ${lines.map((line) => line.label).join(', ')}, by release year. Use the arrow keys to read values.`,
    });
    const digits = Math.min(8, Math.max(0, -Math.floor(Math.log10(step * 100) + 1e-9)));
    for (const mark of marks) {
      const label = svgElement('text', { x: plot.left - 8, y: y(mark) + 4, 'text-anchor': 'end' });
      label.textContent = `${(mark * 100).toFixed(digits)}%`;
      svg.append(
        svgElement('line', {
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
      const label = svgElement('text', { x: x(i), y: height - 8, 'text-anchor': 'middle' });
      label.textContent = String(this.yearStart + i);
      svg.append(label);
    }
    const crosshair = svgElement('line', {
      class: 'crosshair',
      y1: plot.top,
      y2: plot.bottom,
      visibility: 'hidden',
    });
    svg.append(crosshair);

    this.groups = new Map();
    const labels = [];
    for (const line of lines) {
      const group = svgElement('g', {});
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
      const stroke = svgElement('path', {
        d: path,
        class: isDashed(line.slot) ? 'series-line dashed' : 'series-line',
      });
      stroke.style.stroke = seriesColor(line.slot);
      group.append(stroke);
      svg.append(group);
      this.groups.set(line.id, [group]);
      const last = line.values.findLast((value) => value !== null);
      if (last !== undefined && last !== null) {
        labels.push({ line, y: y(last) });
      }
    }

    // When there are too many lines to name, name the highest. The list below names them all.
    labels.sort((a, b) => a.y - b.y);
    labels.length = Math.min(labels.length, Math.floor((plot.bottom - plot.top) / LABEL_GAP));
    spread(labels, plot.top, plot.bottom);
    for (const { line, y: labelY } of labels) {
      const group = svgElement('g', {});
      const key = svgElement('line', {
        class: 'key',
        x1: plot.right + 6,
        x2: plot.right + 16,
        y1: labelY,
        y2: labelY,
      });
      key.style.stroke = seriesColor(line.slot);
      const text = svgElement('text', { class: 'end-label', x: plot.right + 21, y: labelY + 4 });
      const room = Math.floor((right - 24) / 7.2);
      text.textContent =
        line.label.length > room ? `${line.label.slice(0, room - 1)}…` : line.label;
      group.append(key, text);
      group.addEventListener('click', (event) => {
        event.stopPropagation();
        this.focus(line.id);
      });
      group.addEventListener('contextmenu', (event) => {
        if (line.toggles) {
          event.preventDefault();
          event.stopPropagation();
          this.onToggle(line.id);
        }
      });
      svg.append(group);
      this.groups.get(line.id)?.push(group);
    }

    const tooltip = document.createElement('div');
    tooltip.className = 'tooltip';
    tooltip.hidden = true;

    /** @param {number | null} index */
    const showYear = (index) => {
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

    /** @param {MouseEvent} event */
    const locate = (event) => {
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
      let nearest = null;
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
      this.active = nearest?.id ?? null;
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
      if (nearest?.toggles) {
        event.preventDefault();
        this.onToggle(nearest.id);
      }
    });
    svg.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        showYear(null);
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        const move = event.key === 'ArrowRight' ? 1 : -1;
        showYear(
          this.cursor === null
            ? move === 1
              ? 0
              : years - 1
            : Math.min(years - 1, Math.max(0, this.cursor + move)),
        );
      }
    });
    svg.addEventListener('blur', () => {
      showYear(null);
    });

    this.root.replaceChildren(svg, tooltip);
    this.highlight();
  }

  /** @param {string} id */
  focus(id) {
    this.focused.add(id);
    this.highlight();
  }

  highlight() {
    for (const [id, groups] of this.groups) {
      const dimmed = this.focused.size > 0 && !this.focused.has(id) && this.active !== id;
      for (const group of groups) {
        group.classList.toggle('dimmed', dimmed);
        group.classList.toggle('active', this.active === id);
      }
    }
  }

  /**
   * @param {HTMLElement} tooltip
   * @param {number} index
   */
  fillTooltip(tooltip, index) {
    const heading = document.createElement('div');
    heading.textContent = String(this.yearStart + index);
    const shown = this.lines
      .filter(
        (line) => this.focused.size === 0 || this.focused.has(line.id) || line.id === this.active,
      )
      .sort((a, b) => (b.values[index] ?? -Infinity) - (a.values[index] ?? -Infinity));
    const rows = shown.slice(0, MAX_TOOLTIP_ROWS).map((line) => {
      const row = document.createElement('div');
      row.className = line.id === this.active ? 'row active' : 'row';
      const value = document.createElement('strong');
      value.textContent = formatShare(line.values[index] ?? null);
      const label = document.createElement('span');
      label.textContent = `${line.label} (${formatGames(line.games[index] ?? 0, line.gamesExact)})`;
      row.append(swatch(line.slot), value, label);
      return row;
    });
    tooltip.replaceChildren(heading, ...rows);
    if (shown.length > rows.length) {
      const more = document.createElement('div');
      more.textContent = `and ${shown.length - rows.length} more`;
      tooltip.append(more);
    }
  }
}
