/**
 * The landing page is a small MCP host. It connects to the same endpoint an
 * assistant uses, calls show_chart, and shows the same chart view in a sandbox.
 */
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';
import { EXAMPLES, type Example } from './examples';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const endpoint = new URL('/mcp', location.href).href;
const VIEW_URI = 'ui://chat-with-your-data/chart.html';
const dark = matchMedia('(prefers-color-scheme: dark)');
const theme = () => (dark.matches ? 'dark' : 'light');

$('url').textContent = endpoint;
$('cli').textContent = `claude mcp add --transport http chat-with-your-data ${endpoint}`;
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(endpoint);
    $('copy').textContent = 'Copied';
  } catch {
    getSelection()?.selectAllChildren($('url'));
    $('copy').textContent = 'Press Ctrl+C';
  }
  setTimeout(() => ($('copy').textContent = 'Copy address'), 2000);
});

let connection: Promise<{ client: Client; html: string }> | null = null;
function connect() {
  connection ??= (async () => {
    const client = new Client({ name: 'chat-with-your-data-site', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } });
    await client.connect(new StreamableHTTPClientTransport(new URL(endpoint)));
    const { contents } = await client.readResource({ uri: VIEW_URI });
    const [view] = contents;
    if (!view || !('text' in view)) throw new Error('The server did not return the chart view.');
    return { client, html: view.text };
  })().catch((err) => {
    connection = null;
    throw err;
  });
  return connection;
}

let bridge: AppBridge | null = null;
let run = 0;
let current: Example = EXAMPLES[0];

async function show(example: Example) {
  const id = ++run;
  $('told').textContent = '';
  $<HTMLButtonElement>('run').disabled = true;
  try {
    const { client, html } = await connect();
    const result = await client.callTool({ name: 'show_chart', arguments: { ...example.args } });
    if (id !== run) return;

    const frame = document.createElement('iframe');
    frame.title = example.args.title;
    // No allow-same-origin: the view cannot reach this page, as in a real host.
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.className = 'wait';
    const next = new AppBridge(null, { name: 'chat-with-your-data-site', version: '1.0.0' }, { updateModelContext: { text: {} } }, {
      hostContext: { theme: theme(), displayMode: 'inline', availableDisplayModes: ['inline'], platform: 'web' },
    });
    next.addEventListener('initialized', () => {
      void next.sendToolInput({ arguments: { ...example.args } });
      void next.sendToolResult(result);
      setTimeout(() => {
        if (id !== run) return;
        // Swap only once the new chart is drawn, so the page does not flash.
        for (const old of [...$('frame').children]) if (old !== frame) old.remove();
        frame.className = '';
      }, 60);
    });
    next.addEventListener('sizechange', ({ height }) => {
      if (height) frame.style.height = `${Math.ceil(height)}px`;
    });
    next.onupdatemodelcontext = async ({ content }) => {
      const text = (content ?? []).flatMap((c) => (c.type === 'text' ? [c.text] : [])).join(' ');
      $('told').textContent = `Your assistant would now be told: ${text}`;
      return {};
    };
    void bridge?.close();
    bridge = next;
    for (const old of $('frame').querySelectorAll('iframe.wait')) old.remove();
    $('frame').append(frame);
    await next.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!));
    frame.srcdoc = html;
  } catch (err) {
    if (id !== run) return;
    console.error(err);
    const note = document.createElement('p');
    note.textContent = 'The server did not answer. Wait a few seconds, then choose the question again.';
    $('frame').replaceChildren(note);
  } finally {
    if (id === run) $<HTMLButtonElement>('run').disabled = false;
  }
}

const buttons = EXAMPLES.map((example) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = example.question;
  button.addEventListener('click', () => {
    choose(example);
    // On a phone the answer is below the list of questions.
    if (matchMedia('(max-width: 780px)').matches) $('question').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  return button;
});
$('asks').append(...buttons);

function choose(example: Example) {
  current = example;
  buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(EXAMPLES[i] === example)));
  $('question').textContent = example.question;
  $<HTMLTextAreaElement>('sql').value = example.args.sql;
  void show(example);
}

$('form').addEventListener('submit', (event) => {
  event.preventDefault();
  const sql = $<HTMLTextAreaElement>('sql').value;
  const edited = sql.trim() !== current.args.sql.trim();
  const args = edited ? { title: 'Result of your SQL', sql } : current.args;
  if (edited) $('question').textContent = 'My own SQL';
  void show({ question: current.question, args });
});
dark.addEventListener('change', () => bridge?.setHostContext({ theme: theme(), displayMode: 'inline', availableDisplayModes: ['inline'], platform: 'web' }));

choose(EXAMPLES[0]);
