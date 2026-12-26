import { createMcpHandler } from '@modelcontextprotocol/server';
import { SHOP } from './dataset';
import { Engine } from './engine';
import { createServer } from './mcp';

const engine = new Engine(SHOP.source);

/**
 * Serves both the stateless 2026-07-28 protocol and, from the same tools, older
 * clients that still open with an initialize request.
 */
const mcp = createMcpHandler(() => createServer(SHOP, engine), {
  maxRequestBodySize: 64 * 1024,
  onerror: (err) => console.error('[mcp]', err.message),
});

/** The data is public and there are no cookies or logins, so any site may call it. */
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, DELETE, OPTIONS',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id, MCP-Protocol-Version',
  'Access-Control-Max-Age': '86400',
};

export async function handle(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') {
    const headers = new Headers(CORS);
    headers.set('Access-Control-Allow-Headers', request.headers.get('Access-Control-Request-Headers') ?? 'Content-Type');
    headers.set('Vary', 'Access-Control-Request-Headers');
    return new Response(null, { status: 204, headers });
  }
  const response = await mcp.fetch(request);
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(CORS)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export { handle as DELETE, handle as GET, handle as OPTIONS, handle as POST };
