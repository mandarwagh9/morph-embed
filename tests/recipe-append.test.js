'use strict';
// Recipes must accumulate ATOMICALLY. content.js used to do get->merge->save in
// the page, which is a read-modify-write race: rapid successive reshapes read the
// recipe before the previous save landed, so only the LAST op persisted and the
// page "went back to normal" on refresh. recipes.appendTransform must serialize.
const test = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://example.com/' });
global.window = dom.window;
global.location = dom.window.location;
global.DOMParser = dom.window.DOMParser;

// Async chrome.storage stub (real async timing, so races are exercised).
let store = {};
global.chrome = { runtime: {}, storage: { local: {
  get: (k, cb) => setTimeout(() => cb({ [k]: store[k] }), 4),
  set: (o, cb) => setTimeout(() => { Object.assign(store, o); cb && cb(); }, 4),
} } };

// In the browser, dsl.js assigns self.MorphDSL (== window.MorphDSL); recipes.js
// and content.js both read window.MorphDSL. Mirror that here.
const DSL = require('../shared/dsl.js');
global.window.MorphDSL = DSL;
require('../extension/src/recipes.js'); // attaches window.Morph.recipes
const R = global.window.Morph.recipes;
const ORIGIN = 'https://example.com';

const tf = (sel) => DSL.validateTransform({ ops: [{ op: 'remove', selector: sel }] }).transform;

test('appendTransform: sequential appends accumulate all ops', async () => {
  store = {};
  await R.appendTransform(ORIGIN, tf('img'), { prompt: 'remove images' });
  await R.appendTransform(ORIGIN, tf('p'), { prompt: 'remove text' });
  const rec = await R.get(ORIGIN);
  assert.equal(rec.transform.ops.length, 2);
  assert.deepEqual(rec.transform.ops.map((o) => o.selector), ['img', 'p']);
  assert.match(rec.prompt, /remove images.*remove text/);
});

test('appendTransform: CONCURRENT appends do not lose ops (the refresh bug)', async () => {
  store = {};
  // fire all at once, like rapid "Morph it" clicks with a fast backend
  await Promise.all([
    R.appendTransform(ORIGIN, tf('img'), { prompt: 'a' }),
    R.appendTransform(ORIGIN, tf('p'), { prompt: 'b' }),
    R.appendTransform(ORIGIN, tf('h1'), { prompt: 'c' }),
    R.appendTransform(ORIGIN, tf('span'), { prompt: 'd' }),
  ]);
  const rec = await R.get(ORIGIN);
  assert.equal(rec.transform.ops.length, 4, 'all four reshapes must persist');
  assert.deepEqual(
    rec.transform.ops.map((o) => o.selector).sort(),
    ['h1', 'img', 'p', 'span']
  );
});

test('appendTransform: first append on a fresh origin saves an enabled recipe', async () => {
  store = {};
  await R.appendTransform(ORIGIN, tf('img'), { prompt: 'remove images' });
  const rec = await R.get(ORIGIN);
  assert.equal(rec.enabled, true);
  assert.equal(rec.origin, ORIGIN);
  assert.equal(rec.transform.ops.length, 1);
});
