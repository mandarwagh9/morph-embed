// SDK signal plumbing: fps ride the edit records; embed fires kept/undone/
// reapplied events to /api/embed/event. Same DI harness as sdk-embed.test.mjs.
import test from 'node:test';
import assert from 'node:assert';
import { JSDOM } from 'jsdom';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const { createStore } = require('../sdk/src/storage.js');

const boot = new JSDOM('<!doctype html><html><body></body></html>');
global.DOMParser = boot.window.DOMParser;
const DSL = require('../shared/dsl.js');
const { createRegistry } = require('../sdk/src/registry.js');
const { createEmbed } = require('../sdk/src/embed.js');

test('appendEdit persists validated fps (12-hex only, capped at 8)', async () => {
  const backing = {};
  // Serializing backing (repo convention, see sdk-storage-v2.test.js memAdapter):
  // without the JSON round-trip, deepEqual below would pass by reference alone.
  const adapter = {
    get: async (k) => backing[k],
    set: async (k, v) => { backing[k] = JSON.parse(JSON.stringify(v)); },
    remove: async (k) => { delete backing[k]; },
  };
  const store = createStore(adapter);
  const good = Array.from({ length: 10 }, (_, i) => String(i).repeat(12));
  const edit = await store.appendEdit('/p', { ops: [{ op: 'hide', target: 'x' }] },
    { prompt: 'dark', fps: ['abcdefabcdef', 'NOPE', 42, ...good] });
  assert.ok(Array.isArray(edit.fps));
  assert.equal(edit.fps.length, 8);
  assert.equal(edit.fps[0], 'abcdefabcdef');
  const edits = await store.listEdits('/p');
  assert.deepEqual(edits[0].fps, edit.fps);
  // Fresh store over the same backing: fps must survive the persisted
  // round-trip through BOTH read paths (listEdits and loadRecipe).
  const store2 = createStore(adapter);
  const edits2 = await store2.listEdits('/p');
  assert.deepEqual(edits2[0].fps, edit.fps);
  const recipe = await store2.loadRecipe('/p');
  assert.deepEqual(recipe.edits[0].fps, edit.fps);
});

test('appendEdit without fps stays shaped as before (no fps key)', async () => {
  const backing = {};
  const store = createStore({
    get: async (k) => backing[k], set: async (k, v) => { backing[k] = v; }, remove: async () => {},
  });
  const edit = await store.appendEdit('/p', { ops: [] }, { prompt: 'x' });
  assert.equal('fps' in edit, false);
});

const FPS = ['abcdefabcdef', '123456789abc'];
const RESHAPE = { explanation: 'Made it dark', ops: [{ op: 'setStyle', selector: 'body', style: { background: '#111' } }] };

function harness(backing = {}) {
  const dom = new JSDOM('<!doctype html><html><body><main id="app"></main></body></html>',
    { url: 'https://crm.example/deals' });
  const calls = [];
  const fetchFn = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body), headers: opts.headers, keepalive: opts.keepalive === true });
    if (url.endsWith('/api/embed/event')) return { ok: true, json: async () => ({ ok: true }) };
    return { ok: true, json: async () => ({ ok: true, transform: RESHAPE, signal: { fps: FPS } }) };
  };
  const store = require('../sdk/src/storage.js').createStore({
    get: async (k) => backing[k], set: async (k, v) => { backing[k] = v; }, remove: async (k) => { delete backing[k]; },
  });
  const embed = createEmbed({
    config: { key: 'pk_test', backend: 'https://api.example' },
    win: dom.window, DSL,
    registry: createRegistry({}),
    store,
    bar: { mount: () => {}, setBusy: () => {}, setStatus: () => {}, showActions: () => {}, clearInput: () => {} },
    extractContext: () => 'main#app',
    fetchFn,
  });
  embed.init();
  const eventCalls = () => calls.filter((c) => c.url.endsWith('/api/embed/event'));
  return { embed, calls, eventCalls, backing, store };
}

test('kept event fires after a successful submit, with the response fps', async () => {
  const { embed, eventCalls } = harness();
  await embed.onSubmit('make it dark');
  const evs = eventCalls();
  assert.equal(evs.length, 1);
  assert.equal(evs[0].body.kind, 'kept');
  assert.deepEqual(evs[0].body.fps, FPS);
  assert.equal(evs[0].headers['X-Morph-Key'], 'pk_test');
  assert.equal(evs[0].keepalive, true);
});

test('removeEdit fires undone with that edit fps; resetPage covers all edits', async () => {
  const { embed, eventCalls, store } = harness();
  await embed.onSubmit('make it dark');
  const edits = await store.listEdits('/deals');
  await embed.removeEdit(edits[0].id);
  const undone = eventCalls().filter((c) => c.body.kind === 'undone');
  assert.equal(undone.length, 1);
  assert.deepEqual(undone[0].body.fps, FPS);
  // resetPage: seed TWO edits (both carrying FPS — the store is empty again
  // after removeEdit above), then reset. Exactly one more undone event fires,
  // carrying the deduped union of ALL edits' fps (= FPS, since both share it).
  await embed.onSubmit('make it dark');
  await embed.onSubmit('make it dark again');
  assert.equal((await store.listEdits('/deals')).length, 2);
  await embed.resetPage();
  const undoneAfterReset = eventCalls().filter((c) => c.body.kind === 'undone');
  assert.equal(undoneAfterReset.length, 2);
  assert.deepEqual(undoneAfterReset[1].body.fps, FPS);
  assert.equal((await store.listEdits('/deals')).length, 0); // reset really cleared the page
});

test('applySaved fires one reapplied event with the enabled edits fps union', async () => {
  const backing = {};
  const first = harness(backing);
  await first.embed.onSubmit('make it dark');   // persists an edit carrying FPS
  const second = harness(backing);               // fresh page load, same store
  await second.embed.applySaved();
  const re = second.eventCalls().filter((c) => c.body.kind === 'reapplied');
  assert.equal(re.length, 1);
  assert.deepEqual(re[0].body.fps, FPS);
});

test('event failures are swallowed (fail-open): submit still succeeds and saves', async () => {
  const backing = {};
  const dom = new JSDOM('<!doctype html><html><body><main id="app"></main></body></html>',
    { url: 'https://crm.example/deals' });
  const store = require('../sdk/src/storage.js').createStore({
    get: async (k) => backing[k], set: async (k, v) => { backing[k] = v; }, remove: async (k) => { delete backing[k]; },
  });
  const embed = createEmbed({
    config: { key: 'pk_test', backend: 'https://api.example' },
    win: dom.window, DSL, registry: createRegistry({}), store,
    bar: { mount: () => {}, setBusy: () => {}, setStatus: () => {}, showActions: () => {}, clearInput: () => {} },
    extractContext: () => 'main#app',
    fetchFn: async (url) => {
      if (url.endsWith('/api/embed/event')) throw new Error('network down'); // ONLY events explode
      return { ok: true, json: async () => ({ ok: true, transform: RESHAPE, signal: { fps: FPS } }) };
    },
  });
  embed.init();
  await assert.doesNotReject(() => embed.onSubmit('make it dark'));
  assert.equal((await store.listEdits('/deals')).length, 1); // the edit still saved
});
