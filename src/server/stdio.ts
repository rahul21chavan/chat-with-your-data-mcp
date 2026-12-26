#!/usr/bin/env node
/**
 * Runs the server on your own computer, over stdio, for desktop assistants.
 *
 *   chat-with-your-data                      the sample shop
 *   chat-with-your-data sales.csv costs.csv  your CSV files, one table each
 *   chat-with-your-data shop.sqlite          your SQLite database
 */
import { readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { csvToTable } from '../lib/csv';
import { type Dataset, SHOP } from './dataset';
import { Engine } from './engine';
import { createServer } from './mcp';

function load(files: string[]): Dataset {
  if (files.length === 0) return SHOP;
  const names = files.map((f) => basename(f)).join(', ');
  const own = { title: names, about: `The user's own data, loaded from ${names}.`, definitions: [], today: null };
  const isCsv = (f: string) => ['.csv', '.tsv'].includes(extname(f).toLowerCase());
  if (files.every(isCsv)) {
    const tables = files.map((f) => csvToTable(basename(f, extname(f)), readFileSync(f, 'utf8')));
    const taken = new Set<string>();
    for (const table of tables) {
      const base = table.name;
      for (let n = 2; taken.has(table.name); n++) table.name = `${base}_${n}`;
      taken.add(table.name);
    }
    return { ...own, source: { kind: 'tables', tables } };
  }
  if (files.length > 1) throw new Error('Pass either CSV files or a single SQLite database.');
  const bytes = readFileSync(files[0]);
  if (bytes.subarray(0, 15).toString('latin1') !== 'SQLite format 3') {
    throw new Error(`${names} is not a CSV file or a SQLite database.`);
  }
  return { ...own, source: { kind: 'sqlite', bytes: new Uint8Array(bytes) } };
}

try {
  const dataset = load(process.argv.slice(2));
  // Larger files take longer to load, and that counts towards the first query.
  const engine = new Engine(dataset.source, 30_000);
  serveStdio(() => createServer(dataset, engine));
  // stdout carries the protocol, so messages for people go to stderr.
  console.error(`chat-with-your-data is ready: ${dataset.title}`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
