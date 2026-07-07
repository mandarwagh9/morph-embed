// Storage schema v2: a recipe is a LIST OF EDITS (id, prompt, ts, enabled,
// transform) instead of one merged blob — this is what makes per-edit undo,
// history, and toggling possible in the SDK UI. v1 recipes migrate in place.
'use strict';
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createStore, composeEdits, SCHEMA_VERSION } = require('../sdk/src/storage.js');
const DSL = require('../shared/dsl.js');

function memAdapter() {
  const m = new Map();
  return {
    get: (k) => m.get(k),
    set: (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))); },
    remove: (k) => { m.delete(k); },
    _raw: m,
  };
}

const T1 = { version: 1, ops: [{ op: 'injectCSS', css: 'body{background:#111}' }] };
const T2 = { version: 1, ops: [{ op: 'hide', selector: '.ad' }] };

describe('schema v2 edits', () => {
  let adapter, store;
  beforeEach(() => { adapter = memAdapter(); store = createStore(adapter); });

  test('SCHEMA_VERSION is 2', () => {
    assert.equal(SCHEMA_VERSION, 2);
  });

  test('appendEdit creates discrete entries with id/prompt/ts/enabled', async () => {
    await store.appendEdit('/', T1, { prompt: 'make it dark' });
    await store.appendEdit('/', T2, { prompt: 'hide the ads' });
    const edits = await store.listEdits('/');
    assert.equal(edits.length, 2);
    assert.equal(edits[0].prompt, 'make it dark');
    assert.equal(edits[1].prompt, 'hide the ads');
    assert.ok(edits[0].id && edits[1].id && edits[0].id !== edits[1].id);
    assert.equal(edits[0].enabled, true);
    assert.ok(typeof edits[0].ts === 'number');
    assert.deepEqual(edits[0].transform, T1);
  });

  test('setEditEnabled toggles one edit; removeEdit deletes one edit', async () => {
    await store.appendEdit('/', T1, { prompt: 'dark' });
    const e2 = await store.appendEdit('/', T2, { prompt: 'ads' });
    assert.equal(await store.setEditEnabled('/', e2.id, false), true);
    let edits = await store.listEdits('/');
    assert.equal(edits[1].enabled, false);
    assert.equal(edits[0].enabled, true);

    assert.equal(await store.removeEdit('/', edits[0].id), true);
    edits = await store.listEdits('/');
    assert.equal(edits.length, 1);
    assert.equal(edits[0].prompt, 'ads');

    assert.equal(await store.removeEdit('/', 'nope'), false);
    assert.equal(await store.setEditEnabled('/', 'nope', true), false);
  });

  test('composeEdits merges only enabled edits, in order, deduped', () => {
    const edits = [
      { id: 'a', enabled: true, transform: T1 },
      { id: 'b', enabled: false, transform: T2 },
      { id: 'c', enabled: true, transform: T1 }, // duplicate ops -> deduped
    ];
    const merged = composeEdits(edits, DSL.mergeTransforms);
    assert.equal(merged.ops.length, 1);
    assert.deepEqual(merged.ops[0], T1.ops[0]);
    assert.equal(composeEdits([], DSL.mergeTransforms), null);
    assert.equal(composeEdits([{ id: 'x', enabled: false, transform: T1 }], DSL.mergeTransforms), null);
  });

  test('loadRecipe still returns a composed transform for the apply path', async () => {
    await store.appendEdit('/', T1, { prompt: 'dark' });
    await store.appendEdit('/', T2, { prompt: 'ads' });
    const r = await store.loadRecipe('/');
    assert.equal(r.schemaVersion, 2);
    assert.equal(r.edits.length, 2);
    assert.equal(r.transform.ops.length, 2); // composed for back-compat consumers
  });

  test('v1 recipes migrate to a single "earlier changes" edit on first touch', async () => {
    // Seed a v1 recipe exactly as storage v1 wrote it.
    adapter._raw.set('morph:sdk:recipe:/', {
      path: '/', prompt: 'old edit', transform: T1, enabled: true, schemaVersion: 1, createdAt: 111,
    });
    const edits = await store.listEdits('/');
    assert.equal(edits.length, 1);
    assert.equal(edits[0].prompt, 'old edit');
    assert.deepEqual(edits[0].transform, T1);
    // and appending after migration keeps both
    await store.appendEdit('/', T2, { prompt: 'new edit' });
    const after = await store.listEdits('/');
    assert.equal(after.length, 2);
  });

  test('edit count is capped (oldest dropped) so recipes cannot grow unbounded', async () => {
    for (let i = 0; i < 25; i++) {
      await store.appendEdit('/', { version: 1, ops: [{ op: 'hide', selector: '.x' + i }] }, { prompt: 'p' + i });
    }
    const edits = await store.listEdits('/');
    assert.equal(edits.length, 20);
    assert.equal(edits[0].prompt, 'p5'); // oldest 5 dropped
  });

  test('adapter failures never throw', async () => {
    const broken = { get() { throw new Error('x'); }, set() { throw new Error('x'); }, remove() { throw new Error('x'); } };
    const s = createStore(broken);
    assert.deepEqual(await s.listEdits('/'), []);
    assert.equal(await s.appendEdit('/', T1, { prompt: 'p' }), null);
    assert.equal(await s.setEditEnabled('/', 'i', true), false);
    assert.equal(await s.removeEdit('/', 'i'), false);
  });
});
