// Characterization + perf tests for context.js — the DOM->model snapshot serializer.
// Loaded into a jsdom window the same way reconcile-controller.test.mjs loads content.js
// (the IIFE attaches window.Morph.extractContext). The characterization tests lock the
// current output contract; the last test locks the isVisible micro-opt: an inline
// display:none / visibility:hidden node must short-circuit BEFORE getComputedStyle
// (a reflow) is called for it.
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const CONTEXT_PATH = require.resolve('../extension/src/context.js');

function load(bodyHtml = '') {
  const dom = new JSDOM('<!doctype html><html><body>' + bodyHtml + '</body></html>', { url: 'https://e.com/' });
  const w = dom.window;
  global.window = w;
  global.document = w.document;
  delete require.cache[CONTEXT_PATH];
  require(CONTEXT_PATH);
  return w;
}

test('extractContext: skips script/style and keeps real content', () => {
  const w = load('<script>var x=1</script><style>.a{}</style><p>hello world</p>');
  const out = w.Morph.extractContext(w.document.body);
  assert.ok(out.includes('hello world'), out);
  assert.ok(!out.includes('var x=1'));
  assert.ok(!out.includes('.a{}'));
});

test('extractContext: excludes hidden (hidden attr + inline display:none)', () => {
  const w = load('<div hidden><p>secretA</p></div><div style="display:none"><p>secretB</p></div><p>visibleC</p>');
  const out = w.Morph.extractContext(w.document.body);
  assert.ok(out.includes('visibleC'), out);
  assert.ok(!out.includes('secretA'));
  assert.ok(!out.includes('secretB'));
});

test('extractContext: selectorHint emits tag#id and tag.cls (max 3 classes)', () => {
  const w = load('<div id="main">A</div><div class="a b c d e">B</div>');
  const out = w.Morph.extractContext(w.document.body);
  assert.ok(out.includes('div#main'), out);
  assert.ok(out.includes('div.a.b.c'), out);
  assert.ok(!out.includes('div.a.b.c.d'));
});

test('extractContext: invalid id is not emitted as a selector', () => {
  const w = load('<div id="3bad">X</div>');
  const out = w.Morph.extractContext(w.document.body);
  assert.ok(!out.includes('#3bad'), out);
});

test('extractContext: ownText is collapsed and truncated with an ellipsis', () => {
  const long = 'x'.repeat(120);
  const w = load('<p>' + long + '</p>');
  const out = w.Morph.extractContext(w.document.body);
  assert.ok(out.includes('…'), out);
  assert.ok(!out.includes(long)); // never the full untruncated string
});

test('extractContext: caps children and notes the remainder', () => {
  let kids = '';
  for (let i = 0; i < 20; i++) kids += '<i></i>';
  const w = load('<div>' + kids + '</div>');
  const out = w.Morph.extractContext(w.document.body);
  assert.ok(out.includes('…(+6 more siblings)'), out); // 20 - MAX_CHILDREN(14) = 6
});

test('extractContext: renders role and aria-label', () => {
  const w = load('<div role="button" aria-label="Close dialog">x</div>');
  const out = w.Morph.extractContext(w.document.body);
  assert.ok(out.includes('[role=button]'), out);
  assert.ok(out.includes('[aria-label="Close dialog"]'), out);
});

test('isVisible micro-opt: getComputedStyle is NOT called for inline-hidden nodes', () => {
  const w = load('<div id="vis"><p>v</p></div><div id="gone" style="display:none"><p>g</p></div>');
  const gone = w.document.getElementById('gone');
  const seen = [];
  const orig = w.getComputedStyle.bind(w);
  w.getComputedStyle = (el, ...rest) => { seen.push(el); return orig(el, ...rest); };
  const out = w.Morph.extractContext(w.document.body);
  assert.ok(!out.includes('"g"'), 'inline-hidden content stays excluded'); // correctness preserved
  assert.ok(!seen.includes(gone), 'getComputedStyle must be short-circuited for inline display:none');
});
