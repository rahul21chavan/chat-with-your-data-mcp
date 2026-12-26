/** Local web server: the landing page plus the MCP endpoint, as on Vercel. */
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localhostHostValidation, localhostOriginValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { handle } from './http';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const port = Number(process.env.PORT ?? 3000);
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const mcp = toNodeHandler({ fetch: handle });
const validHost = localhostHostValidation();
const validOrigin = localhostOriginValidation();

createServer(async (req, res) => {
  if (!validHost(req, res) || !validOrigin(req, res)) return;
  const { pathname } = new URL(req.url ?? '/', 'http://localhost');
  if (pathname === '/mcp') return void mcp(req, res);
  try {
    const file = normalize(join(root, pathname === '/' ? 'index.html' : decodeURIComponent(pathname)));
    if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) throw new Error('outside root');
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`Try it:       http://localhost:${port}`);
  console.log(`MCP endpoint: http://localhost:${port}/mcp`);
});
