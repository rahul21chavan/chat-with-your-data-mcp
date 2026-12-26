import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { type CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import viewHtml from '../../build/gen/view.html';
import { buildChart, ChartError } from '../lib/chart';
import type { Cell, ChartPayload, QueryResult, TableInfo } from '../lib/types';
import type { Dataset } from './dataset';
import { type Engine, QueryError } from './engine';

export const VERSION = '1.0.0';
export const VIEW_URI = 'ui://chat-with-your-data/chart.html';

const MAX_ROWS = 500;
const MAX_TEXT_ROWS = 50;

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const sqlInput = z
  .string()
  .min(1)
  .max(10_000)
  .describe('One read-only SQLite statement that starts with SELECT or WITH.');

const cell = z.union([z.string(), z.number(), z.null()]);

const queryOutput = z.object({
  columns: z.array(z.string()),
  rows: z.array(z.array(cell)),
  truncated: z.boolean(),
  ms: z.number(),
});

const chartOutput = queryOutput.extend({
  title: z.string(),
  subtitle: z.string(),
  sql: z.string(),
  format: z.enum(['number', 'currency', 'percent']),
  currency: z.string(),
  chart: z.object({
    type: z.enum(['bar', 'line', 'number', 'table']),
    xLabel: z.string(),
    xIsTime: z.boolean(),
    categories: z.array(z.string()),
    series: z.array(z.object({ name: z.string(), values: z.array(z.number().nullable()) })),
    notes: z.array(z.string()),
  }),
});

const isCurrency = (code: string) => {
  try {
    new Intl.NumberFormat('en', { style: 'currency', currency: code });
    return true;
  } catch {
    return false;
  }
};

/** A compact text table: what the assistant reads, and what hosts without charts show. */
export function toMarkdown({ columns, rows, truncated }: QueryResult): string {
  if (rows.length === 0) return 'The query returned no rows.';
  const text = (v: Cell) => (v === null ? '' : String(v).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' '));
  const line = (cells: Cell[]) => `| ${cells.map(text).join(' | ')} |`;
  const shown = rows.slice(0, MAX_TEXT_ROWS);
  const out = [line(columns), `|${' --- |'.repeat(columns.length)}`, ...shown.map(line)];
  if (truncated) out.push('', `Showing ${shown.length} rows. The query matched more than ${rows.length}.`);
  else if (rows.length > shown.length) out.push('', `Showing ${shown.length} of ${rows.length} rows.`);
  return out.join('\n');
}

export function describe(dataset: Dataset, tables: TableInfo[]): string {
  const out = [`# ${dataset.title}`, dataset.about];
  if (dataset.today) {
    out.push(`Treat ${dataset.today} as today, because the orders end there. "Last month" is the month that ends on that date. Never use date('now').`);
  }
  if (dataset.definitions.length > 0) out.push('## Definitions', dataset.definitions.map((d) => `- ${d}`).join('\n'));
  out.push('## Tables (SQLite)');
  for (const table of tables) {
    const facts = table.columns.flatMap((c) => {
      if (c.range) return [`- ${c.name}: ${c.range[0]} to ${c.range[1]}`];
      if (c.values?.length) return [`- ${c.name}: ${c.values.map((v) => `'${v}'`).join(', ')}`];
      return [];
    });
    out.push(`### ${table.name} (${table.rows.toLocaleString('en-US')} rows)`, `\`\`\`sql\n${table.ddl}\n\`\`\``);
    if (facts.length > 0) out.push(facts.join('\n'));
  }
  return out.join('\n\n');
}

/** Problems the assistant can fix come back as a tool error it can read. */
async function answer(work: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof QueryError || err instanceof ChartError) {
      return { isError: true, content: [{ type: 'text', text: err.message }] };
    }
    throw err;
  }
}

/** Builds a server. It keeps no state, so every HTTP request gets a new one. */
export function createServer(dataset: Dataset, engine: Engine): McpServer {
  const server = new McpServer(
    { name: 'chat-with-your-data', title: 'Chat with your data', version: VERSION },
    {
      instructions: [
        `Answers questions about this data: ${dataset.about}`,
        'Call describe_data once before writing SQL. It has the schema and what terms such as "revenue" mean.',
        'Use show_chart for the final answer when a chart or a headline number helps. Use run_query for lookups and intermediate steps.',
        'If a query fails, read the error, fix the SQL and try again. Only state figures that a query returned.',
      ].join('\n'),
    },
  );

  server.registerTool(
    'describe_data',
    {
      title: 'Describe the data',
      description: `Get the tables, columns, allowed values, date range and business definitions of the ${dataset.title} database. Call this before writing any SQL.`,
      inputSchema: z.object({}),
      annotations: READ_ONLY,
    },
    () => answer(async () => ({ content: [{ type: 'text', text: describe(dataset, await engine.schema()) }] })),
  );

  server.registerTool(
    'run_query',
    {
      title: 'Run a query',
      description:
        'Run one read-only SQL query and get the rows as text. Use it to look things up or check a figure. To show the user a chart, use show_chart instead.',
      inputSchema: z.object({ sql: sqlInput }),
      outputSchema: queryOutput,
      annotations: READ_ONLY,
    },
    ({ sql }) =>
      answer(async () => {
        const result = await engine.query(sql, MAX_ROWS);
        return { content: [{ type: 'text', text: toMarkdown(result) }], structuredContent: { ...result } };
      }),
  );

  registerAppTool(
    server,
    'show_chart',
    {
      title: 'Show a chart',
      description: [
        'Run one read-only SQL query and show the user the result as an interactive chart, a headline number or a table.',
        'Return tidy rows: one label or date column first, then the numeric columns.',
        'For several lines or grouped bars, return either one numeric column per series, or a series column.',
        "For trends, group dates with strftime('%Y-%m', ...). For rankings, use ORDER BY and LIMIT (10 is a good default).",
      ].join(' '),
      inputSchema: z.object({
        sql: sqlInput,
        title: z.string().min(1).max(120).describe('Says what is shown, such as "Revenue by category, June 2026".'),
        chart_type: z
          .enum(['auto', 'bar', 'line', 'number', 'table'])
          .default('auto')
          .describe('auto picks line for dates, bar for labels and number for a single row.'),
        x: z.string().optional().describe('Column for the labels or dates. Worked out from the result if left out.'),
        y: z.array(z.string()).max(8).optional().describe('Numeric columns to plot. Worked out from the result if left out.'),
        series: z.string().optional().describe('Column that splits one numeric column into several series.'),
        format: z.enum(['number', 'currency', 'percent']).default('number').describe('How to write values. percent expects 0 to 100.'),
        currency: z.string().refine(isCurrency, 'Use a three-letter currency code.').default('USD').describe('Three-letter code, for the currency format.'),
      }),
      outputSchema: chartOutput,
      annotations: READ_ONLY,
      _meta: { ui: { resourceUri: VIEW_URI } },
    },
    ({ sql, title, chart_type, x, y, series, format, currency }) =>
      answer(async () => {
        const result = await engine.query(sql, MAX_ROWS);
        const chart = buildChart(result.columns, result.rows, { type: chart_type, x, y, series });
        if (result.truncated) chart.notes.push(`Only the first ${result.rows.length} rows were read. Add a LIMIT or group the data.`);
        const payload: ChartPayload = { ...result, title, subtitle: dataset.title, sql: sql.trim(), format, currency, chart };
        const shown = chart.type === 'table' ? 'a table' : chart.type === 'number' ? 'a headline number' : `a ${chart.type} chart`;
        const text = [`Shown to the user as ${shown}: ${title}`, ...chart.notes, '', toMarkdown(result)].join('\n');
        return { content: [{ type: 'text', text }], structuredContent: { ...payload } };
      }),
  );

  registerAppResource(server, 'Chart', VIEW_URI, { description: 'Interactive chart, table and SQL for a query result.' }, async () => ({
    contents: [
      {
        uri: VIEW_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: viewHtml,
        // The view loads nothing from the network, so it asks for no domains.
        _meta: { ui: { prefersBorder: true, availableDisplayModes: ['inline', 'fullscreen'] } },
      },
    ],
  }));

  return server;
}
