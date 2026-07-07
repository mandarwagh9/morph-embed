// The client side of the capture pipe: content.js emits a privacy-safe
// morph:event (kept on save / undone on undo) which background.js relays to
// /api/event. We capture the handlers content.js registers via bar.mount and
// spy on chrome.runtime.sendMessage — same jsdom harness as reliability.test.mjs.
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const CONTENT_PATH = require.resolve('../extension/src/content.js');

function load(url = 'https://github.com/octocat') {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url });
  const w = dom.window;
  let handlers = {};
  const sent = [];
  w.Morph = {
    bar: {
      mount(h) { handlers = h || {}; }, setBusy() {}, setStatus() {}, showActions() {},
      toggle() {}, isVisible() { return false; }, hideConnector() {}, setConnector() {},
      setSuggestions() {}, clearStatus() {},
    },
    recipes: { get: async () => null, save: async () => {}, remove: async () => {}, markStale: async () => {}, recipeAppliesTo: () => true },
    extractContext: () => '',
  };
  w.MorphDSL = {
    validateTransform: () => ({ ok: false, transform: null, skipped: [] }),
    applyTransform: () => ({ undos: [], applied: 0, failed: 0, errors: [] }),
    undoTransform() {}, reconcile: () => ({ reapplied: 0, undos: [] }),
  };
  global.window = w; global.location = w.location; global.document = w.document;
  global.MutationObserver = w.MutationObserver;
  global.chrome = {
    runtime: { id: 'test', lastError: null, onMessage: { addListener() {} }, sendMessage: (msg) => { sent.push(msg); } },
    storage: { local: { get: (k, cb) => cb({}), set: (o, cb) => cb && cb() } },
  };
  delete require.cache[CONTENT_PATH];
  require(CONTENT_PATH);
  return { getHandlers: () => handlers, sent };
}

test('onUndo emits a morph:event undone (privacy-safe: no DOM/context)', async () => {
  const { getHandlers, sent } = load();
  const handlers = getHandlers();
  assert.equal(typeof handlers.onUndo, 'function', 'content.js registered onUndo');
  await handlers.onUndo();
  const evt = sent.find((m) => m && m.type === 'morph:event');
  assert.ok(evt, 'an event message was emitted');
  assert.equal(evt.kind, 'undone');
  // never ships page content — only kind + url + (optional) prompt for bucketing
  assert.equal('context' in evt, false);
  assert.equal('dom' in evt, false);
});
