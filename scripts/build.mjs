/**
 * Builds everything with esbuild:
 *
 *   build/http.mjs   the MCP endpoint, used by api/mcp.mjs on Vercel
 *   build/local.mjs  the same endpoint plus the landing page, for local use
 *   build/stdio.mjs  the command-line server for desktop assistants
 *   dist/            the landing page
 *
 * The chart view, the SQLite worker, the WebAssembly file and the sample data are
 * embedded in the server bundles, so nothing is read from disk at run time.
 */
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
await Promise.all(['build', 'dist'].map((dir) => rm(dir, { recursive: true, force: true })));
await mkdir('build/gen', { recursive: true });

const common = { bundle: true, minify: true, legalComments: 'none', logLevel: 'warning', define: { 'process.env.NODE_ENV': '"production"' } };
const browser = { ...common, platform: 'browser', format: 'esm', target: 'es2022' };

// 1. The chart view, as one HTML file with its script and styles inside.
const view = await build({ ...browser, entryPoints: ['src/view/main.ts'], write: false });
const script = view.outputFiles[0].text.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
const styles = await readFile('src/view/view.css', 'utf8');
const shell = await readFile('src/view/view.html', 'utf8');
await writeFile('build/gen/view.html', shell.replace('/*STYLES*/', () => styles).replace('/*SCRIPT*/', () => script));

// 2. The SQLite worker, as text that is started with `new Worker(code, { eval: true })`.
await build({
  ...common,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  entryPoints: ['src/worker/index.ts'],
  outfile: 'build/gen/worker.txt',
  loader: { '.wasm': 'binary' },
});

// 3. The servers.
await build({
  ...common,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  entryPoints: { http: 'src/server/http.ts', local: 'src/server/local.ts', stdio: 'src/server/stdio.ts' },
  outdir: 'build',
  outExtension: { '.js': '.mjs' },
  loader: { '.sql': 'text', '.html': 'text', '.txt': 'text' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});

// 4. The landing page.
await cp('public', 'dist', { recursive: true });
await build({ ...browser, entryPoints: ['src/site/main.ts'], outfile: 'dist/site.js' });
await cp('src/site/index.html', 'dist/index.html');
