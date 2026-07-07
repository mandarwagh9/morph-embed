// Embed UX orchestration: staged progress narration, act-then-undo toast,
// per-edit remove/toggle, reset, and launcher badge counts. Same DI harness
// as sdk-embed.test.mjs plus a fake ui.
import test from 'node:test';
import assert from 'node:assert';
import { JSDOM } from 'jsdom';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const boot = new JSDOM('<!doctype html><html><body></body></html>');
global.DOMParser = boot.window.DOMParser;
const DSL = require('../shared/dsl.js');
const { createRegistry } = require('../sdk/src/registry.js');
const { createStore, composeEdits } = require('../sdk/src/storage.js');
const { createEmbed } = require('../sdk/src/embed.js');

const RECORDS = [{ name: 'A', stage: 'lost', amount: 100, closedAt: '2026-07-01T00:00:00Z' }];
const SCHEMA = { name: 'string', stage: 'string', amount: 'number', closedAt: 'date' };

const HIDE = { explanation: 'Hid the table.', ops: [{ op: 'hide', selector: '#deals' }] };
const WIDGET = {
  explanation: 'Added the widget.',
  ops: [{
    op: 'renderData', target: '#app', position: 'prepend', chart: 'stat',
    source: 'deals', query: { filter: { stage: 'lost' }, aggregate: { fn: 'sum', field: 'amount' } }, title: 'Lost',
  }],
};

function page() {
  return new JSDOM('<!doctype html><html><body><main id="app"><table id="deals"></table></main></body></html>',
    { url: 'https://crm.example/deals' });
}
function fakeBar() {
  const log = [];
  return {
    log,
    mount: () => {}, show: () => {}, hide: () => {}, toggle: () => {},
    setBusy: () => {}, setStatus: (t, k) => log.push(['status', k || '', String(t)]),
    clearStatus: () => {}, showActions: () => {}, clearInput: () => {},
  };
}
function fakeUi() {
  const log = [];
  let lastToast = null;
  let lastPanel = null;
  return {
    log,
    get lastToast() { return lastToast; },
    get lastPanel() { return lastPanel; },
    mount: () => {},
    setCount: (n) => log.push(['count', n]),
    showToast: (t) => { lastToast = t; log.push(['toast', t.text, t.actionLabel || '']); },
    renderPanel: (edits, h) => { lastPanel = { edits, h }; log.push(['panel', edits.length]); },
    showPanel: () => log.push(['showPanel']),
    hidePanel: () => {},
  };
}
function harness(dom, firstTransform, opts = {}) {
  const backing = {};
  const registry = createRegistry({ sources: { deals: { fetch: async () => RECORDS, schema: SCHEMA, description: 'deals' } } });
  const store = createStore({ get: async (k) => backing[k], set: async (k, v) => { backing[k] = v; }, remove: async (k) => { delete backing[k]; } });
  let current = firstTransform;
  const fetchFn = async () => {
    if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
    return { ok: true, json: async () => ({ ok: true, transform: current }) };
  };
  const bar = fakeBar();
  const ui = fakeUi();
  const embed = createEmbed({
    config: { key: 'pk_test', backend: 'https://api.example' },
    win: dom.window, DSL, registry, store, bar, ui,
    compose: composeEdits,
    stageDelays: opts.stageDelays,
    extractContext: () => 'main#app', fetchFn,
  });
  embed.init();
  return { embed, bar, ui, store, backing, setTransform: (t) => { current = t; } };
}

test('successful submit shows an undo toast; the undo removes ONLY that edit', async () => {
  const dom = page();
  const h = harness(dom, HIDE);
  await h.embed.onSubmit('hide the table');
  h.setTransform(WIDGET);
  await h.embed.onSubmit('add the widget');

  assert.ok(dom.window.document.querySelector('svg[data-morph-chart="stat"]'), 'widget applied');
  assert.ok(h.ui.lastToast, 'toast shown');
  assert.equal(h.ui.lastToast.actionLabel, 'Undo');
  assert.ok(String(h.ui.lastToast.text).includes('Added the widget'));

  await h.ui.lastToast.onAction(); // user clicks Undo on the toast
  const edits = await h.store.listEdits('/deals');
  assert.equal(edits.length, 1, 'only the second edit was removed');
  assert.equal(edits[0].prompt, 'hide the table');
  assert.equal(dom.window.document.querySelectorAll('svg').length, 0, 'widget gone');
  assert.equal(dom.window.document.querySelector('#deals').style.display, 'none', 'first edit still applied');
});

test('staged progress narrates the wait (visibility of system status)', async () => {
  const dom = page();
  const h = harness(dom, HIDE, { delayMs: 60, stageDelays: [10, 30] });
  await h.embed.onSubmit('x');
  const statuses = h.bar.log.filter(([k]) => k === 'status').map(([, , t]) => t);
  assert.ok(statuses.some((t) => /reading/i.test(t)), 'stage 1 announced: ' + JSON.stringify(statuses));
  assert.ok(statuses.some((t) => /designing/i.test(t)), 'stage 2 announced');
  assert.ok(statuses.some((t) => /still working/i.test(t)), 'stage 3 announced');
});

test('stage timers stop once the response lands (no stale narration)', async () => {
  const dom = page();
  const h = harness(dom, HIDE, { delayMs: 5, stageDelays: [50, 80] });
  await h.embed.onSubmit('x');
  await new Promise((r) => setTimeout(r, 120));
  const statuses = h.bar.log.filter(([k]) => k === 'status').map(([, , t]) => t);
  assert.equal(statuses.some((t) => /designing|still working/i.test(t)), false, 'late stages never fired');
});

test('toggleEdit(false) recomposes without the edit; toggleEdit(true) restores it', async () => {
  const dom = page();
  const h = harness(dom, HIDE);
  await h.embed.onSubmit('hide the table');
  const [edit] = await h.store.listEdits('/deals');
  assert.equal(dom.window.document.querySelector('#deals').style.display, 'none');

  await h.embed.toggleEdit(edit.id, false);
  assert.notEqual(dom.window.document.querySelector('#deals').style.display, 'none', 'edit visually off');
  assert.equal((await h.store.listEdits('/deals'))[0].enabled, false, 'persisted off');

  await h.embed.toggleEdit(edit.id, true);
  assert.equal(dom.window.document.querySelector('#deals').style.display, 'none', 'edit back on');
});

test('resetPage clears the recipe and restores the page; badge goes to 0', async () => {
  const dom = page();
  const h = harness(dom, WIDGET);
  await h.embed.onSubmit('widget');
  await h.embed.resetPage();
  assert.equal(dom.window.document.querySelectorAll('svg').length, 0);
  assert.deepEqual(await h.store.listEdits('/deals'), []);
  const counts = h.ui.log.filter(([k]) => k === 'count').map(([, n]) => n);
  assert.equal(counts[counts.length - 1], 0);
});

test('badge tracks the enabled-edit count across submit and applySaved', async () => {
  const dom = page();
  const h = harness(dom, HIDE);
  await h.embed.onSubmit('one');
  h.setTransform(WIDGET);
  await h.embed.onSubmit('two');
  let counts = h.ui.log.filter(([k]) => k === 'count').map(([, n]) => n);
  assert.equal(counts[counts.length - 1], 2);

  // fresh page load: applySaved refreshes the badge too
  const dom2 = page();
  const h2 = harness(dom2, HIDE);
  h2.backing['morph:sdk:recipe:/deals'] = h.backing['morph:sdk:recipe:/deals'];
  await h2.embed.applySaved();
  counts = h2.ui.log.filter(([k]) => k === 'count').map(([, n]) => n);
  assert.equal(counts[counts.length - 1], 2);
});

test('openPanel renders the current edits with working handlers', async () => {
  const dom = page();
  const h = harness(dom, HIDE);
  await h.embed.onSubmit('hide the table');
  await h.embed.openPanel();
  assert.ok(h.ui.lastPanel, 'panel rendered');
  assert.equal(h.ui.lastPanel.edits.length, 1);
  assert.equal(h.ui.lastPanel.edits[0].prompt, 'hide the table');
  // the delete handler routes through removeEdit and re-renders
  await h.ui.lastPanel.h.onDelete(h.ui.lastPanel.edits[0].id);
  assert.deepEqual(await h.store.listEdits('/deals'), []);
  assert.notEqual(dom.window.document.querySelector('#deals').style.display, 'none', 'page restored');
});
