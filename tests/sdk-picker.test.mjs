// SDK element-picker wiring. Root cause of "item selector ain't working":
// the bar always rendered the ⌖ button, but the SDK bundle had no picker,
// mounted the bar without onPick, and never sent `target` to the backend.
// These tests pin the full flow, mirroring the extension's content.js.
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

const HIDE = { explanation: 'Hid it.', ops: [{ op: 'hide', selector: '#deals' }] };

function page() {
  return new JSDOM('<!doctype html><html><body><main id="app"><table id="deals"><tr><td>x</td></tr></table></main></body></html>',
    { url: 'https://crm.example/deals' });
}

function fakeBar() {
  const log = [];
  let mounted = null;
  return {
    log,
    get mounted() { return mounted; },
    mount: (h) => { mounted = h; },
    show: () => {}, hide: () => {}, toggle: () => {},
    setBusy: () => {}, setStatus: (t, k) => log.push(['status', k || '', String(t)]),
    clearStatus: () => {}, showActions: () => {}, clearInput: () => {},
    setTarget: (t) => log.push(['setTarget', t.label]),
    clearTarget: () => log.push(['clearTarget']),
    aimActive: (on) => log.push(['aim', on]),
    focusInput: () => log.push(['focus']),
  };
}

function fakePicker(win) {
  const log = [];
  let cbs = null;
  return {
    log,
    start: (onPick, onCancel) => { cbs = { onPick, onCancel }; log.push(['start']); },
    stop: () => log.push(['stop']),
    selectorFor: () => '#deals',
    describe: () => 'table#deals <b>',
    // test helpers
    pick: () => cbs.onPick(win.document.querySelector('#deals')),
    cancel: () => cbs.onCancel(),
  };
}

function harness(dom) {
  const backing = {};
  const registry = createRegistry({});
  const store = createStore({ get: async (k) => backing[k], set: async (k, v) => { backing[k] = v; }, remove: async (k) => { delete backing[k]; } });
  const fetched = [];
  const fetchFn = async (url, opts) => {
    fetched.push(JSON.parse(opts.body));
    return { ok: true, json: async () => ({ ok: true, transform: HIDE }) };
  };
  const bar = fakeBar();
  const picker = fakePicker(dom.window);
  const embed = createEmbed({
    config: { key: 'pk_test', backend: 'https://api.example' },
    win: dom.window, DSL, registry, store, bar, picker,
    extractContext: () => 'ctx', fetchFn,
  });
  embed.init();
  return { embed, bar, picker, fetched };
}

test('init with a picker mounts the bar with onPick and onHide handlers', () => {
  const h = harness(page());
  assert.equal(typeof h.bar.mounted.onPick, 'function');
  assert.equal(typeof h.bar.mounted.onHide, 'function');
});

test('without a picker dep no onPick handler is passed (bar hides the ⌖)', () => {
  const dom = page();
  const bar = fakeBar();
  const embed = createEmbed({
    config: { key: 'pk_test' }, win: dom.window, DSL,
    registry: createRegistry({}), store: createStore({ get: async () => undefined, set: async () => {}, remove: async () => {} }),
    bar, extractContext: () => '', fetchFn: async () => ({ ok: true, json: async () => ({}) }),
  });
  embed.init();
  assert.equal(bar.mounted.onPick, undefined);
});

test('pick flow: start -> select -> target chip with ESCAPED label + focus', () => {
  const h = harness(page());
  h.bar.mounted.onPick();
  assert.deepEqual(h.picker.log[0], ['start']);
  h.picker.pick();
  assert.ok(h.bar.log.some(([k, v]) => k === 'setTarget' && v.includes('table#deals')), 'chip set');
  assert.ok(h.bar.log.some(([k]) => k === 'focus'), 'input focused');
  const statuses = h.bar.log.filter(([k]) => k === 'status').map(([, , t]) => t);
  assert.ok(statuses.some((t) => t.includes('&lt;b&gt;')), 'label HTML-escaped in status: ' + JSON.stringify(statuses));
});

test('submit with an active target sends body.target {selector, html}', async () => {
  const h = harness(page());
  h.bar.mounted.onPick();
  h.picker.pick();
  await h.embed.onSubmit('make it blue');
  assert.equal(h.fetched.length, 1);
  assert.equal(h.fetched[0].target.selector, '#deals');
  assert.ok(String(h.fetched[0].target.html).includes('<table'), 'outerHTML sent');
  assert.ok(h.fetched[0].target.html.length <= 4000, 'html bounded');
});

test('target persists across submits until cleared (iterative correction)', async () => {
  const h = harness(page());
  h.bar.mounted.onPick();
  h.picker.pick();
  await h.embed.onSubmit('make it blue');
  await h.embed.onSubmit('bigger');
  assert.equal(h.fetched.length, 2);
  assert.ok(h.fetched[1].target, 'second submit still targeted');
});

test('closing the bar stops picking and clears the target', async () => {
  const h = harness(page());
  h.bar.mounted.onPick();
  h.picker.pick();
  h.bar.mounted.onHide();
  assert.ok(h.picker.log.some(([k]) => k === 'stop'), 'picker stopped');
  assert.ok(h.bar.log.some(([k]) => k === 'clearTarget'), 'chip cleared');
  await h.embed.onSubmit('x');
  assert.equal(h.fetched[0].target, undefined, 'no stale target sent');
});

test('cancelling a pick resets the aim state', () => {
  const h = harness(page());
  h.bar.mounted.onPick();
  h.picker.cancel();
  assert.ok(h.bar.log.some(([k, v]) => k === 'aim' && v === false));
});

test('no submit without target sends no target field', async () => {
  const h = harness(page());
  await h.embed.onSubmit('plain change');
  assert.equal(h.fetched[0].target, undefined);
});
