// Embed entry: init validation, the transform loop (manifests out, DSL back,
// registry-gated data resolution, apply), persist/reapply, undo. Everything is
// dependency-injected so this exercises the real pipeline with a stubbed
// backend and a fake bar.
import test from 'node:test';
import assert from 'node:assert';
import { JSDOM } from 'jsdom';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const boot = new JSDOM('<!doctype html><html><body></body></html>');
global.DOMParser = boot.window.DOMParser;
const DSL = require('../shared/dsl.js');
const { createRegistry } = require('../sdk/src/registry.js');
const { createStore } = require('../sdk/src/storage.js');
const { createEmbed } = require('../sdk/src/embed.js');

const RECORDS = [
  { name: 'A', stage: 'lost', amount: 100, closedAt: '2026-07-01T00:00:00Z' },
  { name: 'B', stage: 'lost', amount: 250, closedAt: '2026-07-02T00:00:00Z' },
];
const SCHEMA = { name: 'string', stage: 'string', amount: 'number', closedAt: 'date' };

function page() {
  return new JSDOM('<!doctype html><html><body><main id="app"><table id="deals"></table></main></body></html>',
    { url: 'https://crm.example/deals' });
}
function fakeBar() {
  const log = [];
  return {
    log,
    mount: (h) => log.push(['mount', Object.keys(h).sort()]),
    show: () => {}, hide: () => {}, toggle: () => {},
    setBusy: (b) => log.push(['busy', b]),
    setStatus: (t, k) => log.push(['status', k || '', String(t)]),
    clearStatus: () => {},
    showActions: (b) => log.push(['actions', b]),
    clearInput: () => {},
  };
}
function deps(dom, transformFromBackend, backing = {}) {
  const win = dom.window;
  const registry = createRegistry({
    sources: { deals: { fetch: async () => RECORDS, schema: SCHEMA, description: 'CRM deals' } },
    actions: { createTask: { run: async () => 'done', argsSchema: { note: 'string' }, confirm: false } },
  });
  const store = createStore({
    get: async (k) => backing[k],
    set: async (k, v) => { backing[k] = v; },
    remove: async (k) => { delete backing[k]; },
  });
  const fetched = [];
  let currentTransform = transformFromBackend; // mutable via setTransform below
  const fetchFn = async (url, opts) => {
    fetched.push({ url, opts: JSON.parse(opts.body), headers: opts.headers });
    return { ok: true, json: async () => ({ ok: true, transform: currentTransform }) };
  };
  const bar = fakeBar();
  return {
    fetched, bar, backing,
    setTransform: (t) => { currentTransform = t; },
    d: {
      config: { key: 'pk_test', backend: 'https://api.example' },
      win, DSL, registry, store, bar,
      extractContext: () => 'main#app\n  table#deals',
      fetchFn,
    },
  };
}
const WIDGET = {
  explanation: 'Added the widget',
  ops: [{
    op: 'renderData', target: '#app', position: 'prepend', chart: 'stat',
    source: 'deals', query: { filter: { stage: 'lost' }, aggregate: { fn: 'sum', field: 'amount' } }, title: 'Lost',
  }],
};

test('init validates config: missing key throws', () => {
  const dom = page();
  const { d } = deps(dom, WIDGET);
  d.config = {};
  assert.throws(() => createEmbed(d).init(), TypeError);
});

test('submit: manifests + key sent; widget rendered from REAL rows; recipe saved', async () => {
  const dom = page();
  const { d, fetched, bar, backing } = deps(dom, WIDGET);
  const embed = createEmbed(d);
  embed.init();
  await embed.onSubmit('box showing losses last 15 days');
  assert.equal(fetched.length, 1);
  assert.equal(fetched[0].url, 'https://api.example/api/transform');
  assert.equal(fetched[0].headers['X-Morph-Key'], 'pk_test');
  assert.ok(fetched[0].opts.manifests.sources.deals, 'manifests sent');
  assert.ok(!JSON.stringify(fetched[0].opts).includes('"amount":100'), 'no record data sent to backend');
  const svg = dom.window.document.querySelector('svg[data-morph-chart="stat"]');
  assert.ok(svg, 'widget rendered');
  assert.ok(svg.textContent.includes('350'), 'real sum of lost deals');
  assert.equal(Object.keys(backing).length, 1, 'recipe persisted');
  assert.ok(bar.log.some(([a, b]) => a === 'actions' && b === true));
});

test('unknown source op is dropped, rest of transform still applies', async () => {
  const dom = page();
  const evil = {
    explanation: '',
    ops: [
      { op: 'renderData', target: '#app', position: 'prepend', chart: 'stat', source: 'secrets', query: { aggregate: { fn: 'count' } } },
      { op: 'hide', selector: '#deals' },
    ],
  };
  const { d } = deps(dom, evil);
  const embed = createEmbed(d);
  embed.init();
  await embed.onSubmit('x');
  assert.equal(dom.window.document.querySelectorAll('svg').length, 0, 'unknown source dropped');
  assert.equal(dom.window.document.querySelector('#deals').style.display, 'none', 'other ops applied');
});

test('action button click routes through the registry invoker', async () => {
  const dom = page();
  const withButton = {
    explanation: '',
    ops: [{
      op: 'addElement', target: '#app', position: 'append',
      html: '<div><button>Follow up</button></div>', action: 'createTask', args: { note: 'call A' },
    }],
  };
  const { d, bar } = deps(dom, withButton);
  const embed = createEmbed(d);
  embed.init();
  await embed.onSubmit('add a follow-up button');
  const btn = dom.window.document.querySelector('[data-morph-added] button');
  assert.ok(btn, 'button rendered');
  btn.dispatchEvent(new dom.window.Event('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 0)); // invokeAction is async
  assert.ok(bar.log.some(([a, k]) => a === 'status' && k === 'ok'), 'action success surfaced');
});

test('applySaved re-renders a saved widget with fresh data', async () => {
  const dom = page();
  const backing = {};
  const first = deps(dom, WIDGET, backing);
  const e1 = createEmbed(first.d);
  e1.init();
  await e1.onSubmit('losses widget');

  const dom2 = page();
  const second = deps(dom2, WIDGET, backing);
  const e2 = createEmbed(second.d);
  e2.init();
  await e2.applySaved();
  assert.ok(dom2.window.document.querySelector('svg[data-morph-chart="stat"]'), 'saved widget reapplied on fresh page');
});

test('undo reverts and forgets the recipe', async () => {
  const dom = page();
  const { d, backing } = deps(dom, WIDGET);
  const embed = createEmbed(d);
  embed.init();
  await embed.onSubmit('x');
  await embed.onUndo();
  assert.equal(dom.window.document.querySelectorAll('svg').length, 0);
  assert.equal(Object.keys(backing).length, 0);
});

test('backend failure surfaces as an error status, page untouched', async () => {
  const dom = page();
  const { d, bar } = deps(dom, WIDGET);
  d.fetchFn = async () => { throw new Error('net down'); };
  const embed = createEmbed(d);
  embed.init();
  await embed.onSubmit('x');
  assert.ok(bar.log.some(([a, k]) => a === 'status' && k === 'err'));
  assert.equal(dom.window.document.querySelectorAll('svg').length, 0);
});

test('non-2xx backend response surfaces as an error status', async () => {
  const dom = page();
  const { d, bar } = deps(dom, WIDGET);
  d.fetchFn = async () => ({ ok: false, status: 401, json: async () => ({ ok: false, error: 'invalid key' }) });
  const embed = createEmbed(d);
  embed.init();
  await embed.onSubmit('x');
  assert.ok(bar.log.some(([a, k]) => a === 'status' && k === 'err'));
});

test('successive prompts accumulate (recipe unions ops)', async () => {
  const dom = page();
  const backing = {};
  const hideOp = { explanation: '', ops: [{ op: 'hide', selector: '#deals' }] };
  const first = deps(dom, hideOp, backing);
  const e = createEmbed(first.d);
  e.init();
  await e.onSubmit('hide the table');
  // second submit returns the widget; both should persist in the recipe
  first.setTransform(WIDGET);
  await e.onSubmit('add losses widget');
  // schema v2: the recipe is a list of edits; the composed view unions ops
  const store = createStore({ get: async (k) => backing[k], set: async () => {}, remove: async () => {} });
  const saved = await store.loadRecipe('/deals');
  assert.equal(saved.transform.ops.length, 2, 'both ops persisted');
  assert.ok(saved.prompt.includes('hide the table') && saved.prompt.includes('add losses widget'));
  assert.equal(saved.edits.length, 2, 'each prompt is its own edit entry');
});
