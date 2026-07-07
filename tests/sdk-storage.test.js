'use strict';
// SDK recipe store: localStorage by default, vendor adapter optional, storage
// failures never throw, appendTransform merges ops + dedupes the prompt label.
const test = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');
const { createStore } = require('../sdk/src/storage.js');

const boot = new JSDOM('<!doctype html><html><body></body></html>');
global.DOMParser = boot.window.DOMParser;
const DSL = require('../shared/dsl.js');

function withWindow(fn) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://crm.example/deals' });
  global.window = dom.window; // storage.js default adapter probes window.localStorage
  return Promise.resolve(fn()).finally(() => { delete global.window; });
}

test('default adapter round-trips a recipe through localStorage', () => withWindow(async () => {
  const store = createStore();
  assert.equal(await store.loadRecipe('/deals'), null);
  await store.saveRecipe('/deals', { prompt: 'dark', transform: { ops: [] } });
  const r = await store.loadRecipe('/deals');
  assert.equal(r.prompt, 'dark');
  assert.equal(r.path, '/deals');
  assert.equal(r.enabled, true);
  await store.removeRecipe('/deals');
  assert.equal(await store.loadRecipe('/deals'), null);
}));

test('corrupt stored JSON is treated as no recipe', () => withWindow(async () => {
  global.window.localStorage.setItem('morph:sdk:recipe:/x', '{oops');
  const store = createStore();
  assert.equal(await store.loadRecipe('/x'), null);
}));

test('custom adapter is used verbatim (vendor cross-device storage)', async () => {
  const backing = {};
  const store = createStore({
    get: async (k) => backing[k],
    set: async (k, v) => { backing[k] = v; },
    remove: async (k) => { delete backing[k]; },
  });
  await store.saveRecipe('/x', { prompt: 'p', transform: { ops: [] } });
  assert.ok(Object.keys(backing)[0].includes('/x'));
  const r = await store.loadRecipe('/x');
  assert.equal(r.prompt, 'p');
});

test('appendTransform merges ops and dedupes the prompt label', async () => {
  const backing = {};
  const store = createStore({ get: async (k) => backing[k], set: async (k, v) => { backing[k] = v; }, remove: async () => {} });
  const t1 = DSL.validateTransform({ ops: [{ op: 'hide', selector: '.ads' }] }).transform;
  const t2 = DSL.validateTransform({ ops: [{ op: 'injectCSS', css: 'body{background:#111}' }] }).transform;
  await store.appendTransform('/x', t1, { prompt: 'declutter' }, DSL.mergeTransforms);
  await store.appendTransform('/x', t2, { prompt: 'dark mode' }, DSL.mergeTransforms);
  await store.appendTransform('/x', t2, { prompt: 'dark mode' }, DSL.mergeTransforms); // repeat
  const r = await store.loadRecipe('/x');
  assert.equal(r.transform.ops.length, 2);
  assert.equal(r.prompt, 'declutter + dark mode');
});

test('appendTransform without a mergeFn still stores the latest transform', async () => {
  const backing = {};
  const store = createStore({ get: async (k) => backing[k], set: async (k, v) => { backing[k] = v; }, remove: async () => {} });
  const t1 = DSL.validateTransform({ ops: [{ op: 'hide', selector: '.a' }] }).transform;
  await store.appendTransform('/x', t1, { prompt: 'p' });
  const r = await store.loadRecipe('/x');
  assert.equal(r.transform.ops.length, 1);
});

test('storage failures never throw', async () => {
  const store = createStore({
    get: () => { throw new Error('boom'); },
    set: () => { throw new Error('boom'); },
    remove: () => { throw new Error('boom'); },
  });
  assert.equal(await store.loadRecipe('/x'), null);
  await store.saveRecipe('/x', { prompt: 'p', transform: { ops: [] } }); // no throw
  await store.appendTransform('/x', { ops: [] }, { prompt: 'p' });       // no throw
  await store.removeRecipe('/x');                                       // no throw
});

test('no window and no adapter -> a no-op store (never throws)', async () => {
  const store = createStore();
  assert.equal(await store.loadRecipe('/x'), null);
  await store.saveRecipe('/x', { prompt: 'p', transform: { ops: [] } });
  assert.equal(await store.loadRecipe('/x'), null);
});
