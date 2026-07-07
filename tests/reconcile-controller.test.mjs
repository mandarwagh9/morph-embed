// The hard-cap controller that drives reconcile from the MutationObserver. Pure
// (the reconcile fn is injected), so it's unit-testable without a live page.
// Caps after N consecutive stable (zero-reapplied) ticks OR M total attempts, so
// a constantly-mutating page cannot spin the CPU — the regression the audit warned
// about. Loaded out of content.js the same way reliability.test.mjs reads __nav.
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const CONTENT_PATH = require.resolve('../extension/src/content.js');

function loadContent(url = 'https://e.com/') {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url });
  const w = dom.window;
  w.Morph = {
    bar: { mount() {}, setBusy() {}, setStatus() {}, showActions() {}, toggle() {}, isVisible() { return false; } },
    recipes: { get: async () => null, save: async () => {}, remove: async () => {}, markStale: async () => {}, recipeAppliesTo: () => true },
    extractContext: () => '',
  };
  w.MorphDSL = {
    validateTransform: () => ({ ok: false, transform: null, skipped: [] }),
    applyTransform: () => ({ undos: [], applied: 0, failed: 0, errors: [] }),
    undoTransform() {},
    reconcile: () => ({ reapplied: 0, undos: [] }),
  };
  global.window = w; global.location = w.location; global.document = w.document;
  global.MutationObserver = w.MutationObserver;
  global.chrome = {
    runtime: { id: 'test', lastError: null, onMessage: { addListener() {} } },
    storage: { local: { get: (k, cb) => cb({}), set: (o, cb) => cb && cb() } },
  };
  delete require.cache[CONTENT_PATH];
  require(CONTENT_PATH);
  return w.Morph;
}

test('caps after stableStop stable ticks ONCE it has re-asserted; no run once capped', () => {
  const M = loadContent();
  let calls = 0;
  // first tick re-asserts (everApplied), then 3 stable ticks cap.
  const seq = [2, 0, 0, 0];
  let i = 0;
  const c = M.__reconcile.createController({ run: () => { calls++; return i < seq.length ? seq[i++] : 0; }, stableStop: 3, maxAttempts: 99 });
  assert.equal(c.tick().capped, false); // reapplied 2 -> everApplied, stable 0
  assert.equal(c.tick().capped, false); // stable 1
  assert.equal(c.tick().capped, false); // stable 2
  assert.equal(c.tick().capped, true, 'capped after 3 stable ticks following an apply'); // stable 3
  const before = calls;
  assert.equal(c.tick().ran, false, 'does not run once capped');
  assert.equal(calls, before, 'run not invoked after cap');
});

test('does NOT cap via stableStop before it EVER re-asserts (SPA content not rendered yet)', () => {
  // This is the revert-on-refresh fix: at document_idle a client-rendered page has
  // no matching nodes, so reconcile re-asserts nothing. The controller must NOT
  // give up after 3 idle ticks — the content may render seconds later.
  const M = loadContent();
  const c = M.__reconcile.createController({ run: () => 0, stableStop: 3, maxAttempts: 99 });
  for (let k = 0; k < 10; k++) c.tick();
  assert.equal(c.isCapped(), false, 'keeps trying until content renders (or maxAttempts)');
});

test('markApplied() seeds everApplied so stableStop can cap (from the initial apply)', () => {
  const M = loadContent();
  const c = M.__reconcile.createController({ run: () => 0, stableStop: 3, maxAttempts: 99 });
  c.markApplied();
  c.tick(); c.tick();
  assert.equal(c.tick().capped, true, 'after a seeded apply, 3 stable ticks cap');
});

test('a positive reapplied resets the stable counter', () => {
  const M = loadContent();
  const seq = [0, 0, 5, 0, 0]; // never 3 consecutive zeros
  let i = 0;
  const c = M.__reconcile.createController({ run: () => (i < seq.length ? seq[i++] : 0), stableStop: 3, maxAttempts: 99 });
  for (let k = 0; k < 5; k++) c.tick();
  assert.equal(c.isCapped(), false, 'a non-zero tick resets the run of zeros');
});

test('caps after maxAttempts even while still reapplying', () => {
  const M = loadContent();
  const c = M.__reconcile.createController({ run: () => 1, stableStop: 3, maxAttempts: 5 });
  for (let i = 0; i < 5; i++) c.tick();
  assert.equal(c.isCapped(), true, 'absolute attempt ceiling reached');
});

test('reset() un-caps and zeroes counters', () => {
  const M = loadContent();
  const c = M.__reconcile.createController({ run: () => 0, stableStop: 2, maxAttempts: 99 });
  c.markApplied();
  c.tick(); c.tick();
  assert.equal(c.isCapped(), true);
  c.reset();
  assert.equal(c.isCapped(), false);
  assert.equal(c.state().attempts, 0);
  assert.equal(c.state().stable, 0);
  assert.equal(c.state().capped, false);
});

test('a throwing run is treated as a zero tick, never crashes', () => {
  const M = loadContent();
  const c = M.__reconcile.createController({ run: () => { throw new Error('boom'); }, stableStop: 2, maxAttempts: 99 });
  c.markApplied();
  assert.doesNotThrow(() => { c.tick(); c.tick(); });
  assert.equal(c.isCapped(), true, 'throw counts as a stable (zero-work) tick');
});
