/**
 * Tests the built bundles, which are what gets deployed. Run `npm run build` first.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { Client as OldClient } from 'mcp-sdk-v1/client/index.js';
import { StdioClientTransport } from 'mcp-sdk-v1/client/stdio.js';
import { StreamableHTTPClientTransport as OldTransport } from 'mcp-sdk-v1/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXAMPLES } from '../src/site/examples';

const bundle = '../build/http.mjs';
const { POST, OPTIONS } = (await import(/* @vite-ignore */ bundle)) as Record<string, (r: Request) => Promise<Response>>;
const url = new URL('https://example.test/mcp');
const fetch = (input: string | URL | Request, init?: RequestInit) => POST(new Request(input, init));

type Result = { isError?: boolean; content: { type: string; text: string }[]; structuredContent?: Record<string, any> };
const text = (r: Result) => r.content.map((c) => c.text).join('\n');

const modern = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode: 'auto' } });
const old = new OldClient({ name: 'test', version: '1' });
beforeAll(async () => {
  await modern.connect(new StreamableHTTPClientTransport(url, { fetch }));
  await old.connect(new OldTransport(url, { fetch }));
});
afterAll(() => Promise.all([modern.close(), old.close()]));

const call = (name: string, args: Record<string, unknown> = {}) => modern.callTool({ name, arguments: args }) as unknown as Promise<Result>;
const query = (sql: string) => call('run_query', { sql });

describe('protocol', () => {
  it('speaks 2026-07-28 to new clients and an earlier version to old ones', async () => {
    expect(modern.getNegotiatedProtocolVersion()).toBe('2026-07-28');
    expect(old.getServerVersion()?.name).toBe('chat-with-your-data');
  });
  it('offers both the same read-only tools', async () => {
    const [a, b] = [(await modern.listTools()).tools, (await old.listTools()).tools];
    expect(a.map((t) => t.name).sort()).toEqual(['describe_data', 'run_query', 'show_chart']);
    expect(b.map((t) => t.name).sort()).toEqual(a.map((t) => t.name).sort());
    expect(a.every((t) => t.annotations?.readOnlyHint)).toBe(true);
  });
  it('links show_chart to a self-contained view', async () => {
    const tool = (await old.listTools()).tools.find((t) => t.name === 'show_chart')!;
    const uri = (tool._meta as any).ui.resourceUri;
    const [view] = (await old.readResource({ uri })).contents as { mimeType: string; text: string }[];
    expect(view.mimeType).toBe('text/html;profile=mcp-app');
    expect(view.text).not.toMatch(/<(script|link|img)[^>]+(src|href)=/);
  });
  it('lets browser clients on any site call it', async () => {
    const res = await OPTIONS(new Request(url, { method: 'OPTIONS', headers: { 'Access-Control-Request-Headers': 'mcp-method, content-type' } }));
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-headers')).toBe('mcp-method, content-type');
  });
  it('refuses very large requests', async () => {
    const res = await POST(new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: `{"x":"${'a'.repeat(70_000)}"}` }));
    expect(res.status).toBe(413);
  });
});

describe('answers', () => {
  it('describes tables, values and definitions', async () => {
    const out = text(await call('describe_data'));
    for (const part of ['CREATE TABLE orders', "'cancelled', 'delivered', 'returned', 'shipped'", 'Revenue =', '2026-06-30']) expect(out).toContain(part);
  });
  it.each(EXAMPLES.slice(0, -1).map((e) => [e.question, e.args] as const))('%s', async (_, args) => {
    const r = await call('show_chart', args);
    expect(r.isError, text(r)).toBeFalsy();
    expect(r.structuredContent!.chart.type).not.toBe('table');
    expect(r.structuredContent!.chart.notes).toEqual([]);
  });
  it('gives monthly revenue that adds up to the total', async () => {
    const monthly = (await call('show_chart', EXAMPLES[1].args)).structuredContent!.rows.filter(([m]: [string]) => m >= '2026-01');
    const total = (await call('show_chart', EXAMPLES[4].args)).structuredContent!.rows[0][0];
    expect(monthly.reduce((sum: number, [, v]: [string, number]) => sum + v, 0)).toBeCloseTo(total, 1);
  });
  it('names repeated columns apart and limits long results', async () => {
    expect((await query('SELECT 1 AS a, 2 AS a')).structuredContent!.columns).toEqual(['a', 'a_2']);
    const r = await query('SELECT order_item_id FROM order_items');
    expect(r.structuredContent).toMatchObject({ truncated: true });
    expect(r.structuredContent!.rows).toHaveLength(500);
    const wide = await query("SELECT replace(hex(zeroblob(5000)), '0', 'x') AS x FROM orders");
    expect(JSON.stringify(wide.structuredContent).length).toBeLessThan(70_000);
  });
});

describe('safety', () => {
  it('returns a readable error for a write', async () => {
    const r = await query('DELETE FROM orders');
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/read-only/);
  });
  it('names the real columns after a wrong one', async () => {
    const r = await query('SELECT price FROM products');
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/no such column: price.*products\(product_id, name, category_id, unit_price/);
  });
  it('stops a query that never ends, then keeps working', async () => {
    const r = await query('WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT COUNT(*) FROM n');
    expect(text(r)).toMatch(/stopped after 5 seconds/);
    expect((await query('SELECT COUNT(*) AS n FROM orders')).structuredContent!.rows).toEqual([[500]]);
  }, 15_000);
  it('stops a query that uses too much memory, then keeps working', async () => {
    const r = await query('SELECT hex(randomblob(200000000)) AS x');
    expect(r.isError).toBe(true);
    expect((await query('SELECT 1 AS n')).structuredContent!.rows).toEqual([[1]]);
  });
});

describe('your own files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'chat-data-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  async function open(...files: string[]) {
    const client = new OldClient({ name: 'test', version: '1' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: ['build/stdio.mjs', ...files], stderr: 'ignore' }));
    return client;
  }
  it('answers from CSV files', async () => {
    const [sales, targets] = [join(dir, 'Sales.csv'), join(dir, 'targets.csv')];
    writeFileSync(sales, 'Region,Amount\nNorth,10.5\nSouth,4\nNorth,1\n');
    writeFileSync(targets, 'region,target\nNorth,10\nSouth,8\n');
    const client = await open(sales, targets);
    const about = (await client.callTool({ name: 'describe_data', arguments: {} })) as Result;
    expect(text(about)).toContain('### sales (3 rows)');
    const sql = 'SELECT region, SUM(amount) AS total, target FROM sales JOIN targets USING (region) GROUP BY region';
    const r = (await client.callTool({ name: 'show_chart', arguments: { title: 'Sales', sql } })) as Result;
    expect(r.structuredContent!.rows).toEqual([['North', 11.5, 10], ['South', 4, 8]]);
    await client.close();
  });
  it('answers from a SQLite file without changing it', async () => {
    const { default: initSqlJs } = await import('sql.js');
    const db = new (await initSqlJs()).Database();
    db.exec("CREATE TABLE pets (name TEXT, age INT); INSERT INTO pets VALUES ('Rex', 3)");
    const file = join(dir, 'pets.sqlite');
    writeFileSync(file, db.export());
    const before = readFileSync(file);
    const client = await open(file);
    const r = (await client.callTool({ name: 'run_query', arguments: { sql: 'SELECT * FROM pets' } })) as Result;
    expect(r.structuredContent!.rows).toEqual([['Rex', 3]]);
    await client.close();
    expect(readFileSync(file).equals(before)).toBe(true);
  });
});
