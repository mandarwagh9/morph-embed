// The SDK feeds the model's free-text `explanation` (and action/fetch error
// messages) into bar.setStatus, whose sink is innerHTML (a documented
// trusted-HTML contract). The extension escapes these; the SDK must too, or a
// hostile backend / prompt-injected transform lands script in the vendor page
// — breaking the whole "no code execution" boundary. These assert the dynamic
// strings reaching setStatus are HTML-escaped.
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

const XSS = '<img src=x onerror=alert(1)>';

function page() {
  return new JSDOM('<!doctype html><html><body><main id="app"><table id="deals"></table></main></body></html>',
    { url: 'https://crm.example/deals' });
}
function fakeBar() {
  const statuses = [];
  return {
    statuses,
    mount: () => {}, show: () => {}, hide: () => {}, toggle: () => {},
    setBusy: () => {}, setStatus: (t) => statuses.push(String(t)),
    clearStatus: () => {}, showActions: () => {}, clearInput: () => {},
    setTarget: () => {}, clearTarget: () => {}, aimActive: () => {}, focusInput: () => {},
  };
}
function harness(dom, transform) {
  const registry = createRegistry({});
  const store = createStore({ get: async () => undefined, set: async () => {}, remove: async () => {} });
  const fetchFn = async () => ({ ok: true, json: async () => ({ ok: true, transform }) });
  const bar = fakeBar();
  const embed = createEmbed({
    config: { key: 'pk_test', backend: 'https://api.example' },
    win: dom.window, DSL, registry, store, bar,
    extractContext: () => 'ctx', fetchFn,
  });
  embed.init();
  return { embed, bar };
}

test('malicious model explanation is HTML-escaped before setStatus (innerHTML sink)', async () => {
  const dom = page();
  const h = harness(dom, { explanation: XSS, ops: [{ op: 'hide', selector: '#deals' }] });
  await h.embed.onSubmit('hide it');
  const success = h.bar.statuses.find((s) => s.includes('Saved for this page'));
  assert.ok(success, 'success status present: ' + JSON.stringify(h.bar.statuses));
  assert.ok(!/<img/i.test(success), 'raw <img> must not reach innerHTML: ' + success);
  assert.ok(success.includes('&lt;img'), 'explanation is escaped: ' + success);
});

test('network error message is HTML-escaped before setStatus', async () => {
  const dom = page();
  const registry = createRegistry({});
  const store = createStore({ get: async () => undefined, set: async () => {}, remove: async () => {} });
  const bar = fakeBar();
  const embed = createEmbed({
    config: { key: 'pk_test', backend: 'https://api.example' },
    win: dom.window, DSL, registry, store, bar,
    extractContext: () => 'ctx',
    fetchFn: async () => { throw new Error('<script>evil()</script>'); },
  });
  embed.init();
  await embed.onSubmit('x');
  const err = bar.statuses.find((s) => s.includes('Could not reach'));
  assert.ok(err, 'error status present');
  assert.ok(!/<script/i.test(err), 'raw <script> must not reach innerHTML: ' + err);
});

