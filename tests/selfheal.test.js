'use strict';
// Self-healing selector resolver (the moat). resolveSelector tries the literal
// selector first; if it finds nothing, it scores current elements against a
// stored multi-signal descriptor (text/role/aria/tag/classes) and only rebinds
// ABOVE a confidence threshold — a silent rebind onto the WRONG element is worse
// than going stale, so low-confidence => no heal.
const test = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

const boot = new JSDOM('<!doctype html><html><body></body></html>');
global.DOMParser = boot.window.DOMParser;
const DSL = require('../shared/dsl.js');

const docWith = (html) => new JSDOM('<!doctype html><html><body>' + html + '</body></html>').window.document;

test('resolveSelector: literal selector matches (no heal needed)', () => {
  const doc = docWith('<button class="btn-x" role="button">Save</button>');
  const r = DSL.resolveSelector(doc, { selector: '.btn-x' });
  assert.equal(r.healed, false);
  assert.equal(r.els.length, 1);
  assert.equal(r.els[0].textContent, 'Save');
});

test('resolveSelector: literal fails + no anchors -> empty, not healed', () => {
  const doc = docWith('<button class="b">Save</button>');
  const r = DSL.resolveSelector(doc, { selector: '.gone' });
  assert.equal(r.els.length, 0);
  assert.equal(r.healed, false);
});

test('resolveSelector: heals when the class rotated but text+role persist', () => {
  const anchor = { tag: 'button', role: 'button', text: 'save', classes: ['btn-x'] };
  const doc = docWith('<div><button class="x9f2a3" role="button">Save</button></div>');
  const r = DSL.resolveSelector(doc, { selector: '.btn-x', anchors: [anchor] });
  assert.equal(r.healed, true, 'resolved via the anchor descriptor');
  assert.equal(r.els.length, 1);
  assert.equal(r.els[0].textContent, 'Save');
});

test('resolveSelector: refuses to rebind onto a wrong element (confidence gate)', () => {
  const anchor = { tag: 'button', role: 'button', text: 'save changes', aria: 'Save changes', classes: ['btn-primary', 'save'] };
  const doc = docWith('<a href="#">Home</a><p>random text</p>');
  const r = DSL.resolveSelector(doc, { selector: '.btn-primary', anchors: [anchor] });
  assert.equal(r.healed, false, 'no confident match -> do not rebind');
  assert.equal(r.els.length, 0);
});

test('captureAnchor: records tag/id/role/aria/text/classes', () => {
  const doc = docWith('<button id="s" class="a b" role="button" aria-label="Save now">Save now</button>');
  const a = DSL.captureAnchor(doc.querySelector('#s'));
  assert.equal(a.tag, 'button');
  assert.equal(a.id, 's');
  assert.equal(a.role, 'button');
  assert.equal(a.aria, 'Save now');
  assert.equal(a.text, 'save now');
  assert.ok(a.classes.includes('a'));
});

test('capture -> resolve round trip survives a class change', () => {
  const doc1 = docWith('<nav><a class="logo-2024" role="link">Home</a></nav>');
  const a = DSL.captureAnchor(doc1.querySelector('.logo-2024'));
  const doc2 = docWith('<header><a class="logo-2025" role="link">Home</a></header>');
  const r = DSL.resolveSelector(doc2, { selector: '.logo-2024', anchors: [a] });
  assert.equal(r.healed, true);
  assert.equal(r.els[0].textContent, 'Home');
});

test('resolveSelector: never throws on a malformed literal selector', () => {
  const doc = docWith('<button role="button">Go</button>');
  assert.doesNotThrow(() => DSL.resolveSelector(doc, { selector: '<<<bad>>>', anchors: [{ tag: 'button', role: 'button', text: 'go' }] }));
  const r = DSL.resolveSelector(doc, { selector: '<<<bad>>>', anchors: [{ tag: 'button', role: 'button', text: 'go' }] });
  assert.equal(r.healed, true, 'falls back to anchors when the literal selector is invalid');
});

test('validateTransform preserves + bounds an op.anchors descriptor', () => {
  const raw = { ops: [{ op: 'hide', selector: '.btn', anchors: [{ tag: 'BUTTON', role: 'button', text: 'Save', classes: ['a', 'b'], junk: 'x' }] }] };
  const { transform } = DSL.validateTransform(raw);
  assert.equal(transform.ops.length, 1);
  const a = transform.ops[0].anchors;
  assert.ok(Array.isArray(a) && a.length === 1, 'anchors survived validation');
  assert.equal(a[0].tag, 'button', 'tag lowercased');
  assert.equal(a[0].role, 'button');
  assert.equal('junk' in a[0], false, 'unknown fields dropped');
});

test('applyTransform heals a hide op via anchors when the selector rotated', () => {
  const doc = new JSDOM('<!doctype html><html><body><button class="x9" role="button">Save</button></body></html>').window.document;
  const { transform } = DSL.validateTransform({ ops: [{ op: 'hide', selector: '.btn-old', anchors: [{ tag: 'button', role: 'button', text: 'save' }] }] });
  const r = DSL.applyTransform(transform, doc);
  assert.equal(r.applied, 1);
  assert.equal(doc.querySelector('button').style.display, 'none', 'healed element is hidden');
});

test('applyTransform: an op WITHOUT anchors keeps legacy behavior (bad selector fails)', () => {
  const doc = new JSDOM('<!doctype html><html><body><div class="x">a</div></body></html>').window.document;
  const { transform } = DSL.validateTransform({ ops: [{ op: 'hide', selector: '<<<bad>>>' }] });
  const r = DSL.applyTransform(transform, doc);
  assert.equal(r.failed, 1, 'invalid selector without anchors still fails that op (unchanged contract)');
});

test('withAnchors enriches selector ops with anchors captured from the live doc', () => {
  const doc = docWith('<button class="b1" role="button">Save</button><div class="ad">x</div>');
  const t = { ops: [
    { op: 'hide', selector: '.ad' },
    { op: 'setStyle', selector: 'button', style: { color: 'red' } },
    { op: 'injectCSS', css: 'body{margin:0}' },
  ] };
  const out = DSL.withAnchors(t, doc);
  assert.ok(Array.isArray(out.ops[0].anchors) && out.ops[0].anchors[0].tag === 'div');
  assert.equal(out.ops[1].anchors[0].tag, 'button');
  assert.equal(out.ops[1].anchors[0].text, 'save');
  assert.equal('anchors' in out.ops[2], false, 'injectCSS (no selector) gets no anchors');
});

test('withAnchors is a no-op for ops that match nothing or already have anchors', () => {
  const doc = docWith('<p>x</p>');
  const t = { ops: [{ op: 'hide', selector: '.nomatch' }, { op: 'hide', selector: 'p', anchors: [{ tag: 'p' }] }] };
  const out = DSL.withAnchors(t, doc);
  assert.equal('anchors' in out.ops[0], false, 'no match -> no anchors added');
  assert.deepEqual(out.ops[1].anchors, [{ tag: 'p' }], 'existing anchors left untouched');
});
