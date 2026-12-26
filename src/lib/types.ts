export type Cell = string | number | null;

export interface QueryResult {
  columns: string[];
  rows: Cell[][];
  /** True when the query had more rows than the limit. */
  truncated: boolean;
  ms: number;
}

export interface ColumnInfo {
  name: string;
  type: string;
  /** Every distinct value, for text columns that have only a few. */
  values?: string[];
  /** First and last value, for date columns. */
  range?: [string, string];
}

export interface TableInfo {
  name: string;
  rows: number;
  ddl: string;
  columns: ColumnInfo[];
}

export type ChartType = 'bar' | 'line' | 'number' | 'table';
export type ValueFormat = 'number' | 'currency' | 'percent';

export interface ChartSpec {
  type: ChartType | 'auto';
  x?: string;
  y?: string[];
  series?: string;
}

export interface ChartSeries {
  name: string;
  values: (number | null)[];
}

/** What the view draws. The server works it out so every host gets the same chart. */
export interface ChartModel {
  type: ChartType;
  xLabel: string;
  xIsTime: boolean;
  categories: string[];
  series: ChartSeries[];
  notes: string[];
}

/** The structured result of the show_chart tool. */
export interface ChartPayload {
  title: string;
  subtitle: string;
  sql: string;
  format: ValueFormat;
  currency: string;
  columns: string[];
  rows: Cell[][];
  truncated: boolean;
  ms: number;
  chart: ChartModel;
}
