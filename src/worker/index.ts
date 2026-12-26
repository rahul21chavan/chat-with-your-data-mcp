/**
 * Runs SQLite in its own thread. SQLite in WebAssembly cannot be interrupted, so
 * a runaway query is ended by stopping this thread (see src/server/engine.ts).
 */
import { parentPort, workerData } from 'node:worker_threads';
import initSqlJs, { type Database } from 'sql.js';
import wasmBinary from 'sql.js/dist/sql-wasm.wasm';
import { parseTime } from '../lib/chart';
import type { Cell, ColumnInfo, QueryResult, TableInfo } from '../lib/types';
import type { Reply, Request, Source } from './protocol';

const MAX_CELL_CHARS = 2000;
// Assistants set large tool results aside, and then the chart gets no data.
const MAX_RESULT_CHARS = 60_000;
const FEW_VALUES = 12;
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

async function open(source: Source): Promise<Database> {
  const SQL = await initSqlJs({ wasmBinary: wasmBinary.slice().buffer });
  const db = source.kind === 'sqlite' ? new SQL.Database(source.bytes) : new SQL.Database();
  if (source.kind === 'sql') db.exec(source.sql);
  if (source.kind === 'tables') {
    db.exec('BEGIN');
    for (const table of source.tables) {
      db.exec(`CREATE TABLE ${quote(table.name)} (${table.columns.map((c) => `${quote(c.name)} ${c.type}`).join(', ')})`);
      const insert = db.prepare(`INSERT INTO ${quote(table.name)} VALUES (${table.columns.map(() => '?').join(', ')})`);
      for (const row of table.rows) insert.run(row);
      insert.free();
    }
    db.exec('COMMIT');
  }
  // From here on nothing can change the data, and no query can take all the memory.
  db.exec('PRAGMA query_only = ON; PRAGMA hard_heap_limit = 134217728;');
  return db;
}

function toCell(value: unknown): Cell {
  if (value instanceof Uint8Array) return `[${value.length} bytes]`;
  if (typeof value === 'string' && value.length > MAX_CELL_CHARS) return `${value.slice(0, MAX_CELL_CHARS)}…`;
  if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
  return value as Cell;
}

function query(db: Database, sql: string, maxRows: number): QueryResult {
  const started = performance.now();
  const stmt = db.prepare(sql);
  try {
    const seen = new Map<string, number>();
    const columns = stmt.getColumnNames().map((name) => {
      const n = (seen.get(name) ?? 0) + 1;
      seen.set(name, n);
      return n === 1 ? name : `${name}_${n}`;
    });
    const rows: Cell[][] = [];
    let truncated = false;
    let size = 0;
    while (stmt.step()) {
      if (rows.length >= maxRows || size >= MAX_RESULT_CHARS) {
        truncated = true;
        break;
      }
      const row = stmt.get().map(toCell);
      for (const value of row) size += String(value).length + 1;
      rows.push(row);
    }
    return { columns, rows, truncated, ms: Math.round((performance.now() - started) * 10) / 10 };
  } finally {
    stmt.free();
  }
}

function schema(db: Database): TableInfo[] {
  const tables = query(
    db,
    "SELECT name, sql FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY rowid",
    100,
  );
  return tables.rows.map(([rawName, ddl]) => {
    const name = String(rawName);
    const table = quote(name);
    const columns = query(db, `PRAGMA table_info(${table})`, 200).rows.map((c): ColumnInfo => {
      const column: ColumnInfo = { name: String(c[1]), type: String(c[2]) };
      if (/INT|REAL|NUM|DEC|FLOA|DOUB|BLOB/i.test(column.type)) return column;
      const id = quote(column.name);
      const distinct = query(db, `SELECT DISTINCT ${id} FROM ${table} WHERE ${id} IS NOT NULL LIMIT ${FEW_VALUES + 1}`, FEW_VALUES + 1);
      const values = distinct.rows.map((r) => String(r[0]));
      if (values.length > 0 && values.every((v) => parseTime(v) !== null)) {
        const [first, last] = query(db, `SELECT MIN(${id}), MAX(${id}) FROM ${table}`, 1).rows[0];
        column.range = [String(first), String(last)];
      } else if (values.length <= FEW_VALUES && values.every((v) => v.length <= 40)) {
        column.values = values.sort();
      }
      return column;
    });
    const rows = Number(query(db, `SELECT COUNT(*) FROM ${table}`, 1).rows[0][0]);
    return { name, rows, ddl: String(ddl), columns };
  });
}

const port = parentPort!;
const db = open(workerData as Source);
// A failed open is reported through the first request, not as a crash.
db.catch(() => {});

port.on('message', async (request: Request) => {
  let reply: Reply;
  try {
    const open = await db;
    const result = request.op === 'query' ? query(open, request.sql, request.maxRows) : schema(open);
    reply = { id: request.id, ok: true, result };
  } catch (err) {
    reply = { id: request.id, ok: false, message: err instanceof Error ? err.message : String(err) };
  }
  port.postMessage(reply);
});
