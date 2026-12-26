import { App, applyDocumentTheme, applyHostFonts, applyHostStyleVariables, type McpUiHostContext } from '@modelcontextprotocol/ext-apps';
import type { ChartPayload } from '../lib/types';
import { h } from './dom';
import { formatCell, formatName, formatTime, formatValue } from './format';
import { color, drawPlot } from './plot';

type Tab = 'chart' | 'table' | 'sql';
const TABLE_PREVIEW = 10;

const root = document.getElementById('app')!;
const app = new App({ name: 'chat-with-your-data-chart', version: '1.0.0' }, { availableDisplayModes: ['inline', 'fullscreen'] });

let payload: ChartPayload | null = null;
let message: { title: string; text: string | null } = { title: 'Loading', text: null };
let tab: Tab = 'chart';
let type: 'bar' | 'line' = 'bar';
let hidden = new Set<string>();
let selected: number | null = null;
let showAll = false;
let width = 0;

const isFull = () => app.getHostContext()?.displayMode === 'fullscreen';

function segment<T extends string>(label: string, options: [T, string][], value: T, pick: (v: T) => void) {
  return h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': label },
    ...options.map(([v, text]) =>
      h('button', { type: 'button', 'aria-pressed': String(v === value), 'data-key': `${label}-${v}`, click: () => pick(v) }, text),
    ),
  );
}

function fullscreenButton() {
  const modes = app.getHostContext()?.availableDisplayModes ?? [];
  if (isFull() || !modes.includes('fullscreen')) return null;
  const button = h('button', { type: 'button', class: 'icon', 'aria-label': 'Open full screen', title: 'Open full screen', 'data-key': 'full' });
  button.innerHTML =
    '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.5 3H15v4.5M15 3l-5 5M7.5 15H3v-4.5M3 15l5-5"/></svg>';
  button.addEventListener('click', () => void app.requestDisplayMode({ mode: 'fullscreen' }).catch(() => {}));
  return button;
}

function legend(p: ChartPayload) {
  if (p.chart.series.length < 2) return null;
  return h(
    'div',
    { class: `legend ${type}`, role: 'group', 'aria-label': 'Series' },
    ...p.chart.series.map((item, i) =>
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(!hidden.has(item.name)),
          'data-key': `series-${i}`,
          click: () => {
            if (!hidden.delete(item.name)) hidden.add(item.name);
            render();
          },
        },
        h('i', { '--c': color(i) }),
        formatName(item.name),
      ),
    ),
  );
}

function figures(p: ChartPayload) {
  const { series } = p.chart;
  return h(
    'div',
    { class: `figures${series.length > 1 ? ' many' : ''}` },
    ...series.map((item) => h('div', {}, h('strong', {}, formatValue(item.values[0], p)), h('p', {}, formatName(item.name)))),
  );
}

function table(p: ChartPayload) {
  if (p.rows.length === 0) return h('p', { class: 'message' }, 'The query returned no rows.');
  const numeric = p.columns.map((_, c) => p.rows.some((r) => typeof r[c] === 'number'));
  const rows = showAll ? p.rows : p.rows.slice(0, TABLE_PREVIEW);
  return h(
    'div',
    {},
    h(
      'div',
      { class: 'scroll' },
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, ...p.columns.map((c, i) => h('th', { scope: 'col', class: numeric[i] ? 'num' : undefined }, c)))),
        h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((v, i) => h('td', { class: numeric[i] ? 'num' : undefined }, formatCell(v, p.columns[i])))))),
      ),
    ),
    p.rows.length > TABLE_PREVIEW &&
      h(
        'button',
        { type: 'button', class: 'text-btn', 'data-key': 'more', click: () => ((showAll = !showAll), render()) },
        showAll ? 'Show fewer rows' : `Show all ${p.rows.length} rows`,
      ),
  );
}

const pointName = (p: ChartPayload, i: number) => (p.chart.xIsTime ? formatTime(p.chart.categories[i]) : p.chart.categories[i]);

/** Tells the assistant which point is selected, so "why is this one high?" works. */
function select(p: ChartPayload, i: number) {
  selected = selected === i ? null : i;
  render();
  const point =
    selected === null
      ? 'Nothing is selected in the chart now.'
      : [
          `In the chart "${p.title}" the user selected ${p.chart.xLabel} = ${p.chart.categories[i]}`,
          `(${p.chart.series.map((item) => `${item.name}: ${item.values[i] ?? 'no data'}`).join(', ')}).`,
          'If they say "this" or "it", they mean this point.',
        ].join(' ');
  void app.updateModelContext({ content: [{ type: 'text', text: point }] }).catch(() => {});
}

function measureWidth() {
  const style = getComputedStyle(root);
  return Math.floor(root.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
}

function render() {
  width = Math.max(240, measureWidth());
  // Redrawing replaces the buttons, so put the keyboard focus back afterwards.
  const active = document.activeElement;
  const focus = active?.getAttribute('data-key') ? `[data-key="${CSS.escape(active.getAttribute('data-key')!)}"]` : active?.getAttribute('data-i') ? `[data-i="${active.getAttribute('data-i')}"]` : null;
  document.documentElement.classList.toggle('full', isFull());

  const p = payload;
  if (!p) {
    root.replaceChildren(
      h('header', {}, h('div', {}, h('h1', {}, message.title))),
      message.text === null ? h('div', { class: 'skeleton', role: 'status', 'aria-label': 'Loading' }) : h('p', { class: 'message' }, message.text),
    );
    return;
  }

  const drawable = p.chart.type !== 'table';
  const plotted = p.chart.type === 'bar' || p.chart.type === 'line';
  const tabs: [Tab, string][] = [['table', 'Table'], ['sql', 'SQL']];
  if (drawable) tabs.unshift(['chart', p.chart.type === 'number' ? 'Number' : 'Chart']);
  const canPick = app.getHostCapabilities()?.updateModelContext !== undefined;

  const notes = h('div', { class: 'notes', 'aria-live': 'polite' });
  if (tab !== 'sql') notes.append(...p.chart.notes.map((note) => h('p', {}, note)));
  if (tab === 'sql') notes.append(h('p', {}, `Ran read-only in ${p.ms} ms and returned ${p.rows.length}${p.truncated ? '+' : ''} ${p.rows.length === 1 ? 'row' : 'rows'}.`));
  if (tab === 'chart' && plotted && canPick) {
    notes.append(
      selected === null
        ? h('p', {}, `Select a ${type === 'line' ? 'point' : 'bar'} to ask about it in the chat.`)
        : h('p', {}, h('b', {}, pointName(p, selected)), ' is selected. Ask about it in the chat.'),
    );
  }

  root.replaceChildren(
    h('header', {}, h('div', {}, h('h1', {}, p.title), h('p', { class: 'sub' }, p.subtitle)), fullscreenButton()),
    h(
      'div',
      { class: 'tools' },
      segment('View', tabs, tab, (v) => ((tab = v), render())),
      tab === 'chart' && plotted && p.chart.xIsTime && p.chart.categories.length > 1
        ? segment('Chart type', [['line', 'Line'], ['bar', 'Bars']], type, (v) => ((type = v), render()))
        : null,
    ),
    ...(tab === 'chart'
      ? plotted
        ? [
            legend(p),
            drawPlot({ payload: p, type, hidden, width, tall: isFull(), selected, onSelect: canPick ? (i) => select(p, i) : undefined }),
          ]
        : [figures(p)]
      : tab === 'table'
        ? [table(p)]
        : [h('pre', {}, p.sql)]
    ).filter((node) => node !== null),
    notes,
  );
  if (focus) root.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
}

function applyContext(context: Partial<McpUiHostContext>) {
  if (context.theme) applyDocumentTheme(context.theme);
  if (context.styles?.variables) applyHostStyleVariables(context.styles.variables);
  if (context.styles?.css?.fonts) applyHostFonts(context.styles.css.fonts);
  const safe = context.safeAreaInsets;
  if (safe) root.style.padding = [safe.top, safe.right, safe.bottom, safe.left].map((v) => `${v + 16}px`).join(' ');
}

app.addEventListener('toolinput', ({ arguments: args }) => {
  if (typeof args?.title === 'string') message = { title: args.title, text: null };
  if (!payload) render();
});
app.addEventListener('toolresult', (result) => {
  const data = result.structuredContent as unknown as ChartPayload | undefined;
  if (result.isError || !data?.chart) {
    const text = (result.content ?? []).flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n');
    payload = null;
    message = { title: 'This chart could not be drawn', text: text || 'The result had no data.' };
  } else {
    payload = data;
    tab = data.chart.type === 'table' ? 'table' : 'chart';
    type = data.chart.type === 'line' ? 'line' : 'bar';
    hidden = new Set();
    selected = null;
    showAll = false;
  }
  render();
});
app.addEventListener('toolcancelled', () => {
  message = { title: 'Stopped', text: 'The query was cancelled.' };
  if (!payload) render();
});
app.addEventListener('hostcontextchanged', (context) => {
  applyContext(context);
  render();
});

new ResizeObserver(() => {
  const next = measureWidth();
  if (next > 0 && next !== width) render();
}).observe(root);

applyDocumentTheme(matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
render();
await app.connect();
applyContext(app.getHostContext() ?? {});
render();
