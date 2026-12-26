import type { CsvTable } from '../lib/csv';
import type { QueryResult, TableInfo } from '../lib/types';

export type Source =
  | { kind: 'sql'; sql: string }
  | { kind: 'sqlite'; bytes: Uint8Array }
  | { kind: 'tables'; tables: CsvTable[] };

export type Request = { id: number } & ({ op: 'query'; sql: string; maxRows: number } | { op: 'schema' });
export type Reply =
  | { id: number; ok: true; result: QueryResult | TableInfo[] }
  | { id: number; ok: false; message: string };
