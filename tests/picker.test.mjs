// Coverage for picker.js pure helpers (selectorFor / describe). Loaded via jsdom
// like context.test.mjs. selectorFor is the user-facing "scope this reshape to the
// element I clicked" selector builder, exported for tests but previously untested.
// The last test is red-first: a digit-leading id (common with framework auto-ids)
// must still yield a UNIQUE selector — the old cssEscape produced an invalid
// "#2id" that threw, falling back to a non-unique path.
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const PICKER_PATH = require.resolve('../extension/src/picker.js');

function load() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://e.com/' });
  global.window = dom.window;
  global.document = dom.window.document;
  delete require.cache[PICKER_PATH];
  const api = require(PICKER_PATH);
  return { doc: dom.window.document, selectorFor: api.selectorFor, describe: api.describe };
}

test('selectorFor: prefers a unique #id (round-trips)', () => {
  const { doc, selectorFor } = load();
  doc.body.innerHTML = '<div id="main"><p>hi</p></div>';
  const el = doc.getElementById('main');
  const sel = selectorFor(el, doc);
  assert.equal(doc.querySelectorAll(sel).length, 1);
  assert.equal(doc.querySelector(sel), el);
});

test('selectorFor: disambiguates same-tag siblings with nth-of-type (round-trips)', () => {
  const { doc, selectorFor } = load();
  doc.body.innerHTML = '<ul><li>a</li><li><span>target</span></li><li>c</li></ul>';
  const el = doc.querySelector('li:nth-of-type(2) span');
  const sel = selectorFor(el, doc);
  assert.equal(doc.querySelectorAll(sel).length, 1, sel);
  assert.equal(doc.querySelector(sel), el);
});

test('selectorFor: returns "" for non-elements', () => {
  const { doc, selectorFor } = load();
  assert.equal(selectorFor(null, doc), '');
  assert.equal(selectorFor(doc.createTextNode('x'), doc), '');
});

test('describe: tag + id + short text', () => {
  const { doc, describe } = load();
  doc.body.innerHTML = '<button id="go">Click me now please some extra text</button>';
  const el = doc.getElementById('go');
  const d = describe(el);
  assert.ok(d.startsWith('button#go'), d);
  assert.ok(d.includes('Click me'), d);
});

test('selectorFor: a digit-leading id still yields a UNIQUE selector (CSS-escaped)', () => {
  const { doc, selectorFor } = load();
  // Two identical 7-deep structures: the tag-path (capped at depth 6) is relative
  // and matches BOTH, so only the id can make the selector unique.
  const deep = (inner) => '<div><div><div><div><div><div><div>' + inner + '</div></div></div></div></div></div></div>';
  doc.body.innerHTML = deep('<a id="2target">HIT</a>') + deep('<a>x</a>');
  const el = doc.getElementById('2target');
  const sel = selectorFor(el, doc);
  assert.equal(doc.querySelectorAll(sel).length, 1, 'selector must be unique, got: ' + sel);
  assert.equal(doc.querySelector(sel), el);
});
