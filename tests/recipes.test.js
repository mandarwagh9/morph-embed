'use strict';
// Verifies the recipe persistence path (save -> get by origin -> list -> remove),
// which is what makes a change survive navigation across a site. Mocks chrome.storage.
const test = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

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
  delete require.cache[require.resolve('../extension/src/recipes.js')];
  require('../extension/src/recipes.js');
  return { recipes: dom.window.Morph.recipes, store };
}

// Back-compat shim: most existing tests want just the recipes API.
function loadRecipesApi(url, seed) { return loadRecipes(url, seed).recipes; }

test('recipe saved on /news is found on /newest (same origin)', async () => {
  const recipes = loadRecipesApi('https://news.ycombinator.com/news');
  const origin = recipes.originOf();
  assert.equal(origin, 'https://news.ycombinator.com');

  await recipes.save({
    origin,
    prompt: 'add dark mode',
    transform: { explanation: 'dark', ops: [{ op: 'injectCSS', css: 'body{background:#111}' }] },
  });

  // simulate navigation to /newest — same origin, different path
  global.location = new JSDOM('', { url: 'https://news.ycombinator.com/newest' }).window.location;
  const got = await recipes.get('https://news.ycombinator.com');
  assert.ok(got, 'recipe found after navigation');
  assert.equal(got.prompt, 'add dark mode');
  assert.equal(got.enabled, true);
  assert.equal(got.transform.ops[0].op, 'injectCSS');
});

test('remove deletes the recipe; list reflects it', async () => {
  const recipes = loadRecipesApi('https://example.com/');
  await recipes.save({ origin: 'https://example.com', prompt: 'p', transform: { ops: [] } });
  assert.equal((await recipes.list()).length, 1);
  await recipes.remove('https://example.com');
  assert.equal((await recipes.list()).length, 0);
  assert.equal(await recipes.get('https://example.com'), null);
});

test('setEnabled and markStale flip flags', async () => {
  const recipes = loadRecipesApi('https://example.com/');
  await recipes.save({ origin: 'https://example.com', prompt: 'p', transform: { ops: [] } });
  await recipes.setEnabled('https://example.com', false);
  assert.equal((await recipes.get('https://example.com')).enabled, false);
  await recipes.markStale('https://example.com', true);
  assert.equal((await recipes.get('https://example.com')).stale, true);
});

// --- schemaVersion + migration + per-path scoping (backward compat) ---------

test('legacy recipe without schemaVersion is migrated to v2 on get, fields intact', async () => {
  const legacy = {
    'https://legacy.example.com': {
      origin: 'https://legacy.example.com',
      prompt: 'old',
      enabled: true,
      stale: false,
      createdAt: 123,
      transform: { ops: [{ op: 'injectCSS', css: 'body{color:red}' }] },
    },
  };
  const { recipes, store } = loadRecipes('https://legacy.example.com/', legacy);
  const got = await recipes.get('https://legacy.example.com');
  assert.equal(got.schemaVersion, recipes.SCHEMA_VERSION);
  assert.equal(got.schemaVersion, 2);
  assert.equal(got.prompt, 'old');
  assert.equal(got.enabled, true);
  assert.equal(got.transform.ops[0].op, 'injectCSS');
  // lazy write-back persisted the migrated map
  assert.equal(store['morph:recipes']['https://legacy.example.com'].schemaVersion, 2);
});

test('migration is idempotent: second getAll does not change anything', async () => {
  const legacy = {
    'https://idem.example.com': { origin: 'https://idem.example.com', prompt: 'p', transform: { ops: [] } },
  };
  const { recipes } = loadRecipes('https://idem.example.com/', legacy);
  const first = await recipes.getAll();
  const second = await recipes.getAll();
  assert.deepEqual(second, first);
  assert.equal(second['https://idem.example.com'].schemaVersion, 2);
});

test('save() stamps schemaVersion=SCHEMA_VERSION', async () => {
  const recipes = loadRecipesApi('https://stamp.example.com/');
  const saved = await recipes.save({ origin: 'https://stamp.example.com', prompt: 'p', transform: { ops: [] } });
  assert.equal(saved.schemaVersion, recipes.SCHEMA_VERSION);
});

test('recipeAppliesTo: origin-only recipe applies to any path of same origin', async () => {
  const recipes = loadRecipesApi('https://app.example.com/');
  const recipe = { origin: 'https://app.example.com', transform: { ops: [] } };
  assert.equal(recipes.recipeAppliesTo(recipe, 'https://app.example.com/anything/here'), true);
  assert.equal(recipes.recipeAppliesTo(recipe, 'https://other.example.com/'), false);
});

test('recipeAppliesTo: paths-scoped recipe matches /inbox/** but not /settings', async () => {
  const recipes = loadRecipesApi('https://app.example.com/');
  const recipe = { origin: 'https://app.example.com', paths: ['/inbox/**'], transform: { ops: [] } };
  assert.equal(recipes.recipeAppliesTo(recipe, 'https://app.example.com/inbox/x'), true);
  assert.equal(recipes.recipeAppliesTo(recipe, 'https://app.example.com/settings'), false);
});

test('pathMatches: single-segment *, multi-segment **, and whole-origin default', async () => {
  const recipes = loadRecipesApi('https://app.example.com/');
  // single-segment '*' does not cross '/'
  assert.equal(recipes.pathMatches('/u/*', '/u/alice'), true);
  assert.equal(recipes.pathMatches('/u/*', '/u/alice/posts'), false);
  // '**' crosses segments
  assert.equal(recipes.pathMatches('/u/**', '/u/alice/posts'), true);
  // default / whole-origin
  assert.equal(recipes.pathMatches('', '/anything'), true);
  assert.equal(recipes.pathMatches('**', '/anything/deep'), true);
  assert.equal(recipes.pathMatches('/*', '/anything'), true);
});

test('appendTransform: dedupes identical prompt segments (label matches deduped ops)', async () => {
  const recipes = loadRecipesApi('https://x.com/');
  const t = { ops: [{ op: 'injectCSS', css: 'body{background:#111}' }] };
  let r = await recipes.appendTransform('https://x.com', t, { prompt: 'dark mode' });
  assert.equal(r.prompt, 'dark mode');
  // re-applying the SAME prompt must NOT produce "dark mode + dark mode"
  r = await recipes.appendTransform('https://x.com', t, { prompt: 'Dark Mode' }); // case-insensitive
  assert.equal(r.prompt, 'dark mode');
  // a genuinely new prompt is appended
  r = await recipes.appendTransform('https://x.com', t, { prompt: 'bigger text' });
  assert.equal(r.prompt, 'dark mode + bigger text');
  // re-applying an earlier prompt does not re-add it
  r = await recipes.appendTransform('https://x.com', t, { prompt: 'dark mode' });
  assert.equal(r.prompt, 'dark mode + bigger text');
});
