import type { Cell } from './types';

/** Splits CSV text into rows of fields (RFC 4180 quoting, any newline style). */
export function parseCsv(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const endRow = () => {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
    field = '';
  };
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (src[i + 1] === '"') field += src[++i];
      else quoted = false;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n') endRow();
    else if (ch === '\r') {
      if (src[i + 1] === '\n') i++;
      endRow();
    } else field += ch;
  }
  if (field !== '' || row.length > 0) endRow();
  return rows;
}

/** 'Order Date' becomes order_date, so the assistant can write SQL without quoting. */
export function toIdentifier(name: string, fallback: string): string {
  const id = name.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '').toLowerCase();
  if (!id) return fallback;
  return /^\d/.test(id) ? `_${id}` : id;
}

export interface CsvTable {
  name: string;
  columns: { name: string; type: 'INTEGER' | 'REAL' | 'TEXT' }[];
  rows: Cell[][];
}

// Leading zeros mean an identifier such as a postcode, so those stay text.
const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;

/** Reads a CSV file with a header row into a typed table. */
export function csvToTable(name: string, text: string): CsvTable {
  const firstLine = text.slice(0, text.search(/[\r\n]|$/));
  const count = (d: string) => firstLine.split(d).length;
  const delimiter = [',', ';', '\t'].reduce((best, d) => (count(d) > count(best) ? d : best));
  const [header, ...body] = parseCsv(text, delimiter);
  if (!header) throw new Error(`${name} is empty.`);
  const used = new Set<string>();
  const columns = header.map((raw, c) => {
    const base = toIdentifier(raw, `column_${c + 1}`);
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}_${n}`;
    used.add(id);
    const values = body.map((r) => (r[c] ?? '').trim()).filter((v) => v !== '');
    const numeric = values.length > 0 && values.every((v) => NUMBER.test(v) && Number.isFinite(Number(v)) && Math.abs(Number(v)) <= Number.MAX_SAFE_INTEGER);
    const type = !numeric ? 'TEXT' : values.every((v) => Number.isInteger(Number(v))) ? 'INTEGER' : 'REAL';
    return { name: id, type } as const;
  });
  const rows = body.map((r) =>
    columns.map(({ type }, c): Cell => {
      const v = (r[c] ?? '').trim();
      if (v === '') return null;
      return type === 'TEXT' ? v : Number(v);
    }),
  );
  return { name: toIdentifier(name, 'data'), columns: [...columns], rows };
}
