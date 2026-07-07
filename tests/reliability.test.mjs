// ESM reliability tests for the pure logic added to ext-core:
//   1. URL-change detection (urlChanged / keyOf) used by the SPA re-apply gate.
//   2. Recipe schemaVersion migration (v1 -> v2), idempotent + persisted.
//   3. pathMatches / recipeAppliesTo per-path scoping.
//
// recipes.js and content.js are browser IIFEs that attach to `window`, not real
// CJS/ESM modules — so we load them into a jsdom window via createRequire, exactly
// like tests/recipes.test.js does. No network / extension runtime needed.
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const RECIPES_PATH = require.resolve('../extension/src/recipes.js');
const CONTENT_PATH = require.resolve('../extension/src/content.js');

// --- harness: load recipes.js into a fresh jsdom window with a mock chrome -----
function loadRecipes(url, seed) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url });
  const store = {};
  if (seed) store['morph:recipes'] = seed;
  global.window = dom.window;
  global.location = dom.window.location;
  global.chrome = {
    runtime: { lastError: null },
    storage: {
      local: {
        get: (key, cb) => cb({ [key]: store[key] }),
        set: (obj, cb) => { Object.assign(store, obj); cb && cb(); },
      },
    },
  };
  delete require.cache[RECIPES_PATH];
  require(RECIPES_PATH);
  return { recipes: dom.window.Morph.recipes, store, dom };
}

// --- harness: load content.js to read its exposed pure nav helpers -------------
// content.js calls M.bar.mount(...) and references window.MorphDSL at load, so we
// stub just enough for it to reach the `M.__nav = { urlChanged, keyOf }` export.
function loadContentNav(url) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url });
  const w = dom.window;
  w.Morph = {
    bar: {
      mount() {}, setBusy() {}, setStatus() {}, showActions() {},
      toggle() {}, isVisible() { return false; },
    },
    recipes: {
      get: async () => null,
      save: async () => {},
      remove: async () => {},
      markStale: async () => {},
      recipeAppliesTo: () => true,
    },
    extractContext: () => '',
  };
  w.MorphDSL = {
    validateTransform: () => ({ ok: false, transform: null, skipped: [] }),
    applyTransform: () => ({ undos: [], applied: 0, failed: 0, errors: [] }),
    undoTransform() {},
  };
  global.window = w;
  global.location = w.location;
  global.document = w.document;
  global.MutationObserver = w.MutationObserver;
  global.chrome = {
    runtime: { id: 'test', lastError: null, onMessage: { addListener() {} } },
    storage: { local: { get: (k, cb) => cb({}), set: (o, cb) => cb && cb() } },
  };
  delete require.cache[CONTENT_PATH];
  require(CONTENT_PATH);
  return w.Morph.__nav;
}

// --- 1. URL-change detection ---------------------------------------------------

test('urlChanged: same URL => false, differing parts => true', () => {
  const nav = loadContentNav('https://app.example.com/inbox?a=1#x');
  assert.ok(nav && typeof nav.urlChanged === 'function', 'content.js exposes __nav.urlChanged');

  const base = { origin: 'https://app.example.com', pathname: '/inbox', search: '?a=1', hash: '#x' };
  const same = { origin: 'https://app.example.com', pathname: '/inbox', search: '?a=1', hash: '#x' };
  assert.equal(nav.urlChanged(base, same), false);

  assert.equal(nav.urlChanged(base, { ...base, hash: '#y' }), true);
  assert.equal(nav.urlChanged(base, { ...base, search: '?a=2' }), true);
  assert.equal(nav.urlChanged(base, { ...base, pathname: '/settings' }), true);
  assert.equal(nav.urlChanged(base, { ...base, origin: 'https://other.example.com' }), true);
});

test('keyOf concatenates origin+pathname+search+hash', () => {
  const nav = loadContentNav('https://x.example.com/');
  const k = nav.keyOf({ origin: 'https://x.example.com', pathname: '/p', search: '?q=1', hash: '#h' });
  assert.equal(k, 'https://x.example.com/p?q=1#h');
});

// --- 2. Recipe migration -------------------------------------------------------

test('getAll migrates a v1 recipe to schemaVersion=2 and persists', async () => {
  const seed = {
    'https://m.example.com': {
      origin: 'https://m.example.com',
      prompt: 'p',
      transform: { ops: [{ op: 'injectCSS', css: 'body{color:red}' }] },
    },
  };
  const { recipes, store } = loadRecipes('https://m.example.com/', seed);
  const all = await recipes.getAll();
  assert.equal(all['https://m.example.com'].schemaVersion, 2);
  assert.equal(all['https://m.example.com'].prompt, 'p');
  assert.equal(store['morph:recipes']['https://m.example.com'].schemaVersion, 2);
});

test('migration is idempotent and does not error on a second pass', async () => {
  const seed = { 'https://i.example.com': { origin: 'https://i.example.com', prompt: 'p', transform: { ops: [] } } };
  const { recipes } = loadRecipes('https://i.example.com/', seed);
  const first = await recipes.getAll();
  const second = await recipes.getAll();
  assert.deepEqual(second, first);
});

// --- 3. pathMatches / recipeAppliesTo -----------------------------------------

test('pathMatches: standalone pure cases', () => {
  const { recipes } = loadRecipes('https://p.example.com/');
  assert.equal(recipes.pathMatches('/inbox/**', '/inbox/x'), true);
  assert.equal(recipes.pathMatches('/inbox/**', '/inbox/a/b/c'), true);
  assert.equal(recipes.pathMatches('/u/*', '/u/alice'), true);
  assert.equal(recipes.pathMatches('/u/*', '/u/alice/posts'), false);
  assert.equal(recipes.pathMatches('', '/whatever'), true);
  assert.equal(recipes.pathMatches('**', '/whatever/deep'), true);
});

test('recipeAppliesTo: origin gating + path scoping', () => {
  const { recipes } = loadRecipes('https://p.example.com/');
  const orig0 = { origin: 'https://p.example.com', transform: { ops: [] } };
  assert.equal(recipes.recipeAppliesTo(orig0, 'https://p.example.com/x'), true);
  assert.equal(recipes.recipeAppliesTo(orig0, 'https://q.example.com/x'), false);

  const scoped = { origin: 'https://p.example.com', paths: ['/inbox/**'], transform: { ops: [] } };
  assert.equal(recipes.recipeAppliesTo(scoped, 'https://p.example.com/inbox/1'), true);
  assert.equal(recipes.recipeAppliesTo(scoped, 'https://p.example.com/settings'), false);
});
