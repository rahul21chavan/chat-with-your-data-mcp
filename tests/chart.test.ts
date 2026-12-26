import { describe, expect, it } from 'vitest';
import { buildChart, ChartError, parseTime } from '../src/lib/chart';
import type { Cell, ChartSpec } from '../src/lib/types';

const chart = (columns: string[], rows: Cell[][], spec: Partial<ChartSpec> = {}) => buildChart(columns, rows, { type: 'auto', ...spec });

describe('choosing a chart', () => {
  it('draws labels as bars and keeps the query order', () => {
    const c = chart(['product', 'units'], [['Tent', 9], ['Boot', 4]]);
    expect(c).toMatchObject({ type: 'bar', categories: ['Tent', 'Boot'], series: [{ name: 'units', values: [9, 4] }] });
  });
  it('draws dates as a line in date order', () => {
    const c = chart(['month', 'revenue'], [['2026-02', 5], ['2026-01', 3]]);
    expect(c).toMatchObject({ type: 'line', xIsTime: true, categories: ['2026-01', '2026-02'], series: [{ values: [3, 5] }] });
  });
  it('treats a numeric year column as dates', () => {
    expect(chart(['year', 'orders'], [[2025, 10], [2026, 12]])).toMatchObject({ type: 'line', categories: ['2025', '2026'] });
  });
  it('shows one row of figures as numbers', () => {
    expect(chart(['revenue', 'profit'], [[10, 4]])).toMatchObject({ type: 'number', series: [{ name: 'revenue', values: [10] }, { name: 'profit', values: [4] }] });
  });
  it('falls back to a table when there is nothing to plot', () => {
    expect(chart(['name'], [['a'], ['b']]).type).toBe('table');
    expect(chart(['name', 'n'], []).type).toBe('table');
  });
  it('uses bars for a line with a single point', () => {
    expect(chart(['month', 'n'], [['2026-01', 1]], { type: 'line' }).type).toBe('bar');
  });
  it('does not plot id columns unless asked', () => {
    expect(chart(['name', 'customer_id', 'orders'], [['a', 1, 5], ['b', 2, 6]]).series.map((s) => s.name)).toEqual(['orders']);
  });
});

describe('several series', () => {
  it('splits a label column into series and leaves gaps empty', () => {
    const c = chart(['month', 'channel', 'n'], [['2026-01', 'web', 1], ['2026-01', 'store', 2], ['2026-02', 'web', 3]]);
    expect(c.series).toEqual([{ name: 'web', values: [1, 3] }, { name: 'store', values: [2, null] }]);
  });
  it('keeps the eight largest series and says so', () => {
    const rows = Array.from({ length: 10 }, (_, i): Cell[][] => [['2026-01', `s${i}`, i + 1], ['2026-02', `s${i}`, i + 1]]).flat();
    const c = chart(['month', 'name', 'n'], rows);
    expect(c.series.map((s) => s.name)).toEqual(['s2', 's3', 's4', 's5', 's6', 's7', 's8', 's9']);
    expect(c.notes[0]).toMatch(/8 largest of 10/);
  });
  it('leaves out a measure on a very different scale', () => {
    const c = chart(['category', 'revenue', 'orders'], [['a', 50_000, 12], ['b', 40_000, 9]]);
    expect(c.series.map((s) => s.name)).toEqual(['revenue']);
    expect(c.notes[0]).toMatch(/orders/);
  });
});

it('limits the bars: first rows of a ranking, latest dates of a trend', () => {
  const ranked = chart(['name', 'n'], Array.from({ length: 60 }, (_, i) => [`p${i}`, 60 - i]));
  expect([ranked.categories.length, ranked.categories[0]]).toEqual([40, 'p0']);
  const days = Array.from({ length: 60 }, (_, i): Cell[] => [new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), i]);
  expect(chart(['day', 'n'], days, { type: 'bar' }).categories.at(-1)).toBe('2026-03-01');
});

describe('mistakes the assistant can fix', () => {
  const rows: Cell[][] = [['a', 'x', 1], ['a', 'y', 2]];
  it.each([
    [{ x: 'nope' }, /no column "nope".*"name", "kind", "n"/],
    [{ y: ['kind'] }, /not numeric/],
    [{ type: 'number' }, /exactly one row/],
  ] as [Partial<ChartSpec>, RegExp][])('%o', (spec, message) => {
    expect(() => chart(['name', 'kind', 'n'], rows, spec)).toThrow(ChartError);
    expect(() => chart(['name', 'kind', 'n'], rows, spec)).toThrow(message);
  });
  it('asks for grouping when labels repeat', () => {
    expect(() => chart(['name', 'n'], [['a', 1], ['a', 2]], { type: 'bar' })).toThrow(/repeated values/);
    expect(chart(['name', 'n'], [['a', 1], ['a', 2]]).type).toBe('table');
  });
});

it('reads dates strictly', () => {
  expect(parseTime('2026-Q2')).toBe(Date.UTC(2026, 3, 1));
  expect(parseTime('2026-03-14')).toBe(Date.UTC(2026, 2, 14));
  for (const bad of ['2026-13', '12', 'March', '2026-1']) expect(parseTime(bad)).toBeNull();
});
