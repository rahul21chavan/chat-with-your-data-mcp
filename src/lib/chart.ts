import type { Cell, ChartModel, ChartSeries, ChartSpec } from './types';

/** The palette has eight colors, and they are never reused within a chart. */
export const MAX_SERIES = 8;
/** Bars past this many are unreadable inline. The table keeps every row. */
export const MAX_BARS = 40;
export const MAX_POINTS = 500;

/** A mistake in the chart request that the assistant can fix and retry. */
export class ChartError extends Error {}

const TIME = /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?|-?Q[1-4])?([ T]\d{2}:\d{2}(:\d{2})?.*)?$/;

/** Milliseconds for '2026', '2026-03', '2026-Q1' or '2026-03-14', else null. */
export function parseTime(value: string): number | null {
  if (!TIME.test(value)) return null;
  const quarter = /^(\d{4})-?Q([1-4])/.exec(value);
  if (quarter) return Date.UTC(Number(quarter[1]), (Number(quarter[2]) - 1) * 3, 1);
  const iso = value.replace(' ', 'T');
  const ms = Date.parse(/T\d{2}:\d{2}(:\d{2})?$/.test(iso) ? `${iso}Z` : iso);
  return Number.isNaN(ms) ? null : ms;
}

const label = (cell: Cell) => (cell === null || cell === '' ? '(blank)' : String(cell));
const list = (names: string[]) => names.map((n) => `"${n}"`).join(', ');

/**
 * Turns query rows and a loose request into something the view can draw.
 * Named columns must exist. Anything left out is worked out from the data.
 */
export function buildChart(columns: string[], rows: Cell[][], spec: ChartSpec): ChartModel {
  const notes: string[] = [];
  const find = (name: string, role: string) => {
    let i = columns.indexOf(name);
    if (i < 0) i = columns.findIndex((c) => c.toLowerCase() === name.toLowerCase());
    if (i < 0) throw new ChartError(`There is no column "${name}" to use as ${role}. The query returned: ${list(columns)}.`);
    return i;
  };
  const isNumeric = columns.map(
    (_, c) => rows.some((r) => typeof r[c] === 'number') && rows.every((r) => r[c] === null || typeof r[c] === 'number'),
  );
  const isTime = columns.map((name, c) => {
    const values = rows.map((r) => r[c]).filter((v) => v !== null);
    if (values.length === 0) return false;
    if (isNumeric[c]) return /year/i.test(name) && values.every((v) => Number.isInteger(v) && Number(v) >= 1000 && Number(v) <= 9999);
    return values.every((v) => parseTime(String(v)) !== null);
  });

  const table = (note?: string): ChartModel => ({
    type: 'table', xLabel: '', xIsTime: false, categories: [], series: [], notes: note ? [note] : [],
  });
  if (spec.type === 'table') return table();
  if (rows.length === 0) return table('The query returned no rows.');

  const wantX = spec.x === undefined ? undefined : find(spec.x, 'x');
  const wantSeries = spec.series === undefined ? undefined : find(spec.series, 'series');
  const wantY = spec.y?.length ? spec.y.map((name) => find(name, 'y')) : undefined;
  for (const y of wantY ?? []) {
    if (!isNumeric[y]) throw new ChartError(`Column "${columns[y]}" is not numeric, so it cannot be used as y.`);
  }

  const measures = columns.map((_, i) => i).filter((i) => isNumeric[i] && !isTime[i] && i !== wantX && i !== wantSeries);

  // One row of figures reads best as large numbers.
  if (spec.type === 'number' || (spec.type === 'auto' && rows.length === 1 && wantX === undefined && measures.length > 0 && measures.length <= 4)) {
    if (rows.length !== 1) throw new ChartError(`A number display needs exactly one row, but the query returned ${rows.length}.`);
    const picked = (wantY ?? measures).slice(0, 4);
    if (picked.length === 0) throw new ChartError('A number display needs a numeric column.');
    return {
      ...table(),
      type: 'number',
      series: picked.map((i) => ({ name: columns[i], values: [rows[0][i] as number | null] })),
    };
  }

  // x: the first date column, else the first column of text, else the first column.
  const free = columns.map((_, i) => i).filter((i) => i !== wantSeries && !wantY?.includes(i));
  const x = wantX ?? free.find((i) => isTime[i]) ?? free.find((i) => !isNumeric[i]) ?? (columns.length > 1 ? free[0] : undefined);
  let y = wantY ?? measures.filter((i) => i !== x && !/(^|_)id$/i.test(columns[i]));
  if (x === undefined || y.length === 0) {
    if (spec.type === 'auto') return table('Shown as a table because there is no numeric column to plot against a label.');
    throw new ChartError(`A ${spec.type} chart needs one label or date column and at least one numeric column. The query returned: ${list(columns)}.`);
  }

  // Measures of very different size would need two axes, which misleads.
  const peak = (i: number) => Math.max(...rows.map((r) => Math.abs(Number(r[i] ?? 0))));
  if (y.length > 1) {
    const first = peak(y[0]) || 1;
    const far = y.filter((i) => peak(i) > first * 20 || peak(i) < first / 20);
    if (far.length > 0) {
      y = y.filter((i) => !far.includes(i));
      notes.push(`Not plotted because the scale is too different: ${far.map((i) => columns[i]).join(', ')}. See the table.`);
    }
  }

  const xs = rows.map((r) => label(r[x]));
  const repeats = new Set(xs).size < xs.length;
  const seriesCol =
    wantSeries ??
    (repeats && y.length === 1 ? columns.map((_, i) => i).find((i) => i !== x && !isNumeric[i]) : undefined);
  if (seriesCol !== undefined && y.length > 1) {
    throw new ChartError('Use either several y columns or one series column, not both.');
  }

  let categories = [...new Set(xs)];
  if (isTime[x]) categories.sort((a, b) => (parseTime(a) ?? 0) - (parseTime(b) ?? 0));
  const position = new Map(categories.map((c, i) => [c, i]));

  let series: ChartSeries[];
  if (seriesCol === undefined) {
    if (repeats) {
      const why = `"${columns[x]}" has repeated values. Group by it, or name a series column.`;
      if (spec.type === 'auto') return table(`Shown as a table because ${why}`);
      throw new ChartError(why);
    }
    series = y.map((i) => {
      const values: (number | null)[] = Array(categories.length).fill(null);
      rows.forEach((r, n) => (values[position.get(xs[n])!] = r[i] as number | null));
      return { name: columns[i], values };
    });
  } else {
    const byName = new Map<string, (number | null)[]>();
    rows.forEach((r, n) => {
      const name = label(r[seriesCol]);
      let values = byName.get(name);
      if (!values) byName.set(name, (values = Array(categories.length).fill(null)));
      const at = position.get(xs[n])!;
      if (values[at] !== null) {
        throw new ChartError(`There is more than one row for "${xs[n]}" and "${name}". Group by "${columns[x]}" and "${columns[seriesCol]}".`);
      }
      values[at] = r[y[0]] as number | null;
    });
    series = [...byName].map(([name, values]) => ({ name, values }));
  }

  if (series.length > MAX_SERIES) {
    const total = (s: ChartSeries) => s.values.reduce<number>((sum, v) => sum + Math.abs(v ?? 0), 0);
    const kept = new Set([...series].sort((a, b) => total(b) - total(a)).slice(0, MAX_SERIES));
    notes.push(`Showing the ${MAX_SERIES} largest of ${series.length} series. The table has all of them.`);
    series = series.filter((s) => kept.has(s));
  }

  let type = spec.type === 'auto' ? (isTime[x] ? 'line' : 'bar') : spec.type;
  if (type === 'line' && categories.length < 2) type = 'bar';
  const limit = type === 'line' ? MAX_POINTS : Math.max(1, Math.floor(MAX_BARS / series.length));
  if (categories.length > limit) {
    // Keep the latest dates, or the first rows of a ranked list.
    const from = isTime[x] ? categories.length - limit : 0;
    notes.push(`Showing the ${isTime[x] ? 'latest' : 'first'} ${limit} of ${categories.length} values of ${columns[x]}. The table has all of them.`);
    categories = categories.slice(from, from + limit);
    series = series.map((s) => ({ ...s, values: s.values.slice(from, from + limit) }));
  }
  return { type, xLabel: columns[x], xIsTime: isTime[x], categories, series, notes };
}
