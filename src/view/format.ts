import type { Cell, ChartPayload } from '../lib/types';

type Style = Pick<ChartPayload, 'format' | 'currency' | 'chart'>;

/** Cents matter for a $4.50 item but are noise in a chart of thousands. One chart uses one style. */
const showsCents = ({ chart }: Style) =>
  chart.series.some((s) => s.values.some((v) => v !== null && !Number.isInteger(v))) &&
  chart.series.every((s) => s.values.every((v) => Math.abs(v ?? 0) < 1000));

/** A value in full: $12,345, 45.2% or 1,234. */
export function formatValue(value: number | null, style: Style): string {
  const { format, currency } = style;
  if (value === null) return 'No data';
  if (format === 'currency') {
    const digits = showsCents(style) ? 2 : 0;
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  }
  const text = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value);
  return format === 'percent' ? `${text}%` : text;
}

/** A short value for axis ticks: $12K. */
export function formatTick(value: number, { format, currency }: Style, compact: boolean): string {
  const options: Intl.NumberFormatOptions = compact ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: 2 };
  if (format === 'currency') Object.assign(options, { style: 'currency', currency, minimumFractionDigits: 0 });
  const text = new Intl.NumberFormat('en-US', options).format(value);
  return format === 'percent' ? `${text}%` : text;
}

/** Table cells: grouped digits for figures, plain digits for years and ids. */
export function formatCell(value: Cell, column: string): string {
  if (value === null) return '';
  if (typeof value === 'string') return value;
  if (/year|(^|_)id$/i.test(column)) return String(value);
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 }).format(value);
}

/** units_sold becomes Units sold. */
export function formatName(column: string): string {
  const text = column.replace(/_+/g, ' ').trim();
  return text ? text[0].toUpperCase() + text.slice(1) : column;
}

/** 2026-03 becomes Mar 2026, and 2026-Q1 becomes Q1 2026. */
export function formatTime(value: string): string {
  const quarter = /^(\d{4})-?(Q[1-4])$/.exec(value);
  if (quarter) return `${quarter[2]} ${quarter[1]}`;
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?(.*)$/.exec(value);
  if (!m) return value;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3] ?? 1)));
  const text = date.toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'short', day: m[3] ? 'numeric' : undefined });
  return m[4] ? `${text}${m[4].replace('T', ' ')}` : text;
}

/** Round axis limits and steps that always include zero. */
export function niceScale(min: number, max: number, count = 4): { min: number; max: number; ticks: number[] } {
  const lo = Math.min(0, min);
  const hi = Math.max(0, max);
  const span = hi - lo || 1;
  const rough = span / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough * 0.999)!;
  const from = Math.floor(lo / step + 1e-9);
  const to = Math.max(from + 1, Math.ceil(hi / step - 1e-9));
  const ticks = Array.from({ length: to - from + 1 }, (_, i) => Number(((from + i) * step).toPrecision(12)));
  return { min: ticks[0], max: ticks[ticks.length - 1], ticks };
}
