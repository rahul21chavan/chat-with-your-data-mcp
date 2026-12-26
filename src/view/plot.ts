import { parseTime } from '../lib/chart';
import type { ChartPayload } from '../lib/types';
import { h, s } from './dom';
import { formatName, formatTick, formatTime, formatValue, niceScale } from './format';

export interface PlotOptions {
  payload: ChartPayload;
  type: 'bar' | 'line';
  hidden: Set<string>;
  width: number;
  tall: boolean;
  selected: number | null;
  /** Left out when the host cannot pass the selection on to the assistant. */
  onSelect?: (index: number) => void;
}

const measure = document.createElement('canvas').getContext('2d')!;
function textWidth(text: string): number {
  measure.font = `12px ${getComputedStyle(document.body).fontFamily}`;
  return measure.measureText(text).width;
}
function fit(text: string, max: number): string {
  if (textWidth(text) <= max) return text;
  let cut = text.length;
  while (cut > 1 && textWidth(`${text.slice(0, cut)}…`) > max) cut--;
  return `${text.slice(0, cut).trimEnd()}…`;
}

export const color = (index: number) => `var(--s${index + 1})`;

/** A bar from the baseline to the value, rounded only at the value end. */
function barPath(x: number, y: number, w: number, hgt: number, end: 'top' | 'bottom' | 'left' | 'right'): string {
  const r = Math.min(4, w / 2, hgt / 2, end === 'top' || end === 'bottom' ? hgt : w);
  const c = { tl: 0, tr: 0, br: 0, bl: 0 };
  if (end === 'top') c.tl = c.tr = r;
  if (end === 'bottom') c.bl = c.br = r;
  if (end === 'right') c.tr = c.br = r;
  if (end === 'left') c.tl = c.bl = r;
  return [
    `M${x + c.tl},${y}H${x + w - c.tr}q${c.tr},0 ${c.tr},${c.tr}V${y + hgt - c.br}q0,${c.br} ${-c.br},${c.br}`,
    `H${x + c.bl}q${-c.bl},0 ${-c.bl},${-c.bl}V${y + c.tl}q0,${-c.tl} ${c.tl},${-c.tl}Z`,
  ].join('');
}

export function drawPlot(options: PlotOptions): HTMLElement {
  const { payload, type, hidden, width, tall, selected, onSelect } = options;
  const { chart } = payload;
  const name = (i: number) => (chart.xIsTime ? formatTime(chart.categories[i]) : chart.categories[i]);
  // The color follows the series, so hiding one does not repaint the others.
  const series = chart.series.map((item, i) => ({ ...item, color: color(i) })).filter((item) => !hidden.has(item.name));
  const values = series.flatMap((item) => item.values).filter((v): v is number => v !== null);
  const n = chart.categories.length;

  const root = h('div', { class: 'plot' });
  const tip = h('div', { class: 'tip', hidden: true });
  const place = (cx: number, cy: number) => {
    const w = tip.offsetWidth;
    const left = cx + 12 + w > width ? cx - 12 - w : cx + 12;
    tip.style.transform = `translate(${Math.max(0, Math.min(left, width - w))}px, ${Math.max(0, cy - tip.offsetHeight / 2)}px)`;
  };
  const showTip = (i: number, cx: number, cy: number) => {
    tip.replaceChildren(
      h('p', {}, name(i)),
      ...series.map((item) =>
        h('div', {}, h('i', { '--c': item.color }), h('b', {}, formatValue(item.values[i], payload)), h('span', {}, formatName(item.name))),
      ),
    );
    tip.hidden = false;
    place(cx, cy);
  };
  const hideTip = () => (tip.hidden = true);

  /** One focusable target per label: mouse, touch and arrow keys all work. */
  const target = (i: number, box: { x: number; y: number; width: number; height: number }, at: [number, number], enter?: () => void, leave?: () => void) => {
    const summary = series.map((item) => `${formatName(item.name)} ${formatValue(item.values[i], payload)}`).join(', ');
    const on = () => {
      enter?.();
      showTip(i, ...at);
    };
    const off = () => {
      leave?.();
      hideTip();
    };
    const pick = () => onSelect?.(i);
    return s('rect', {
      ...box,
      class: `hit${onSelect ? ' pick' : ''}${selected === i ? ' on' : ''}`,
      rx: 4,
      tabindex: i === (selected ?? 0) ? 0 : -1,
      role: onSelect ? 'button' : 'img',
      'aria-label': `${name(i)}: ${summary}`,
      'aria-pressed': onSelect ? String(selected === i) : undefined,
      'data-i': i,
      pointerenter: on,
      pointerleave: off,
      focus: on,
      blur: off,
      click: pick,
      keydown: (event: KeyboardEvent) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (step) {
          event.preventDefault();
          root.querySelector<SVGElement>(`[data-i="${i + step}"]`)?.focus();
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          pick();
        }
      },
    });
  };

  if (values.length === 0) {
    root.append(h('p', { class: 'message' }, 'Every series is hidden. Choose one in the legend.'));
    return root;
  }

  const scale = niceScale(Math.min(...values), Math.max(...values), tall ? 6 : 4);
  const compact = Math.max(Math.abs(scale.min), Math.abs(scale.max)) >= 10_000;
  const tick = (v: number) => formatTick(v, payload, compact);
  const label = `${payload.title}. ${type === 'line' ? 'Line' : 'Bar'} chart with ${n} values of ${chart.xLabel}. The Table tab has every value.`;

  if (type === 'bar' && !chart.xIsTime) {
    // Labels are often long, so named things get horizontal bars.
    const k = series.length;
    const thick = k === 1 ? 18 : Math.max(8, Math.min(16, 40 / k));
    const row = k * thick + (k - 1) * 2 + (k === 1 ? 12 : 16);
    const labelW = Math.min(width * 0.38, Math.max(...chart.categories.map((_, i) => textWidth(name(i)))) + 4);
    const valueText = (v: number | null) => (v === null ? '' : formatValue(v, payload));
    const valueW = Math.max(...values.map((v) => textWidth(valueText(v)))) + 8;
    const x0 = labelW + 8 + (scale.min < 0 ? valueW : 0);
    const plotW = Math.max(40, width - x0 - valueW);
    // Every bar has its value beside it, so there is no value axis to round for.
    const lo = Math.min(0, ...values);
    const hi = Math.max(0, ...values);
    const px = (v: number) => x0 + ((v - lo) / (hi - lo || 1)) * plotW;
    const svg = s('svg', { height: n * row, viewBox: `0 0 ${width} ${n * row}`, role: 'group', 'aria-label': label });
    for (let i = 0; i < n; i++) {
      const top = i * row;
      svg.append(s('text', { x: labelW, y: top + row / 2, 'text-anchor': 'end', 'dominant-baseline': 'central' }, fit(name(i), labelW)));
      series.forEach((item, j) => {
        const v = item.values[i];
        if (v === null) return;
        const y = top + (row - (k * thick + (k - 1) * 2)) / 2 + j * (thick + 2);
        const a = Math.min(px(0), px(v));
        const w = Math.max(1, Math.abs(px(v) - px(0)));
        svg.append(
          s('path', { d: barPath(a, y, w, thick, v < 0 ? 'left' : 'right'), fill: item.color }),
          s('text', { class: 'value', x: v < 0 ? a - 6 : a + w + 6, y: y + thick / 2, 'text-anchor': v < 0 ? 'end' : 'start', 'dominant-baseline': 'central' }, valueText(v)),
        );
      });
      svg.append(target(i, { x: 0, y: top + 1, width, height: row - 2 }, [Math.max(px(0), px(series[0].values[i] ?? 0)), top + row / 2]));
    }
    svg.append(s('line', { class: 'axis', x1: px(0), x2: px(0), y1: 0, y2: n * row }));
    root.append(svg, tip);
    return root;
  }

  // Dates run left to right, with a value axis.
  const left = Math.max(...scale.ticks.map((v) => textWidth(tick(v)))) + 10;
  const right = 12;
  const topPad = 12;
  const height = tall ? Math.max(320, Math.min(560, window.innerHeight - 260)) : 240;
  const bottom = height - 26;
  const plotW = width - left - right;
  const py = (v: number) => bottom - ((v - scale.min) / (scale.max - scale.min)) * (bottom - topPad);
  const band = plotW / n;
  const times = chart.categories.map((c) => (chart.xIsTime ? parseTime(c) : null));
  const t0 = times[0];
  const t1 = times[n - 1];
  // Lines are placed by real time, so a missing month leaves a wider gap.
  const px = (i: number) => {
    const t = times[i];
    if (type === 'line' && n > 1) return left + 6 + (t !== null && t0 !== null && t1 !== null && t1 > t0 ? (t - t0) / (t1 - t0) : i / (n - 1)) * (plotW - 12);
    return left + band * (i + 0.5);
  };

  const svg = s('svg', { height, viewBox: `0 0 ${width} ${height}`, role: 'group', 'aria-label': label });
  for (const v of scale.ticks) {
    const y = Math.round(py(v)) + 0.5;
    svg.append(
      s('line', { class: v === 0 ? 'axis' : 'grid', x1: left, x2: width - right, y1: y, y2: y }),
      s('text', { x: left - 8, y, 'text-anchor': 'end', 'dominant-baseline': 'central' }, tick(v)),
    );
  }
  // As many date labels as fit, always counting back from the latest.
  const widest = Math.max(...chart.categories.map((_, i) => textWidth(name(i)))) + 16;
  const every = Math.max(1, Math.ceil((n * widest) / plotW));
  for (let i = n - 1; i >= 0; i -= every) {
    const half = textWidth(name(i)) / 2;
    const cx = Math.max(half, Math.min(width - half, px(i)));
    svg.append(s('text', { x: cx, y: height - 6, 'text-anchor': 'middle' }, name(i)));
  }

  if (type === 'bar') {
    const k = series.length;
    const w = Math.max(1, Math.min(24, (band * 0.72 - (k - 1) * 2) / k));
    for (let i = 0; i < n; i++) {
      series.forEach((item, j) => {
        const v = item.values[i];
        if (v === null) return;
        const x = px(i) - (k * w + (k - 1) * 2) / 2 + j * (w + 2);
        svg.append(s('path', { d: barPath(x, Math.min(py(0), py(v)), w, Math.max(1, Math.abs(py(v) - py(0))), v < 0 ? 'bottom' : 'top'), fill: item.color }));
      });
      const peak = Math.max(...series.map((item) => item.values[i] ?? 0));
      svg.append(target(i, { x: left + band * i, y: topPad, width: band, height: bottom - topPad }, [px(i), py(peak)]));
    }
    root.append(svg, tip);
    return root;
  }

  const cross = s('line', { class: 'cross', y1: topPad, y2: bottom, visibility: 'hidden' });
  svg.append(cross);
  for (const item of series) {
    let pen = 'M';
    let d = '';
    item.values.forEach((v, i) => {
      if (v === null) pen = 'M';
      else {
        d += `${pen}${px(i).toFixed(1)},${py(v).toFixed(1)}`;
        pen = 'L';
      }
    });
    svg.append(s('path', { d, fill: 'none', stroke: item.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    // A point with no neighbors has no line, so it needs a dot to be seen.
    item.values.forEach((v, i) => {
      if (v !== null && (item.values[i - 1] ?? null) === null && (item.values[i + 1] ?? null) === null) {
        svg.append(s('circle', { class: 'dot', cx: px(i), cy: py(v), r: 4, fill: item.color }));
      }
    });
    const end = item.values.findLastIndex((v) => v !== null);
    if (end >= 0) svg.append(s('circle', { class: 'dot', cx: px(end), cy: py(item.values[end]!), r: 5, fill: item.color }));
  }
  const dots = s('g');
  svg.append(dots);
  for (let i = 0; i < n; i++) {
    const from = i === 0 ? left : (px(i - 1) + px(i)) / 2;
    const to = i === n - 1 ? width - right : (px(i) + px(i + 1)) / 2;
    const peak = Math.max(...series.map((item) => item.values[i] ?? 0));
    svg.append(
      target(
        i,
        { x: from, y: topPad, width: to - from, height: bottom - topPad },
        [px(i), py(peak)],
        () => {
          cross.setAttribute('x1', String(px(i)));
          cross.setAttribute('x2', String(px(i)));
          cross.setAttribute('visibility', 'visible');
          dots.replaceChildren(
            ...series.flatMap((item) => (item.values[i] === null ? [] : [s('circle', { class: 'dot', cx: px(i), cy: py(item.values[i]!), r: 5, fill: item.color })])),
          );
        },
        () => {
          cross.setAttribute('visibility', 'hidden');
          dots.replaceChildren();
        },
      ),
    );
  }
  root.append(svg, tip);
  return root;
}
