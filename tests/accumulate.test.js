'use strict';
// Stacking reshapes: a 2nd prompt must LAYER ON TOP of the 1st, not replace it.
// (Bug: "remove images" then "remove text" brought the images back.) The recipe
// must persist the UNION of ops, and a single undo must reverse everything.
const test = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

const boot = new JSDOM('<!doctype html><html><body></body></html>');
global.DOMParser = boot.window.DOMParser;
const DSL = require('../shared/dsl.js');

const docWith = (html) =>
  new JSDOM('<!doctype html><html><head></head><body>' + html + '</body></html>').window.document;

test('mergeTransforms: unions the ops of two transforms (stack, not replace)', () => {
  const a = { ops: [{ op: 'hide', selector: 'img' }] };
  const b = { ops: [{ op: 'hide', selector: 'p' }] };
  const m = DSL.mergeTransforms(a, b);
  assert.equal(m.ops.length, 2);
  assert.deepEqual(m.ops.map((o) => o.selector), ['img', 'p']);
});

test('mergeTransforms: tolerates missing/empty existing', () => {
  const b = { ops: [{ op: 'hide', selector: 'p' }] };
  assert.deepEqual(DSL.mergeTransforms(null, b).ops, b.ops);
  assert.deepEqual(DSL.mergeTransforms({}, b).ops, b.ops);
  assert.deepEqual(DSL.mergeTransforms({ ops: [] }, b).ops, b.ops);
});

test('mergeTransforms: tolerates missing incoming (keeps existing ops)', () => {
  const a = { ops: [{ op: 'hide', selector: 'img' }] };
  assert.deepEqual(DSL.mergeTransforms(a, null).ops, a.ops);
  assert.deepEqual(DSL.mergeTransforms(a, {}).ops, a.ops);
});

test('mergeTransforms: carries the latest explanation, never mutates inputs', () => {
  const a = { ops: [{ op: 'hide', selector: 'img' }], explanation: 'first' };
  const b = { ops: [{ op: 'hide', selector: 'p' }], explanation: 'second' };
  const m = DSL.mergeTransforms(a, b);
  assert.equal(m.explanation, 'second');
  assert.equal(a.ops.length, 1, 'existing not mutated');
  assert.equal(b.ops.length, 1, 'incoming not mutated');
});

test('stacked apply + single undo reverses BOTH reshapes', () => {
  const doc = docWith('<img src="x"><p>text</p>');
  // 1st reshape: hide images — keep its handle live (do NOT undo it)
  const h1 = DSL.applyTransform(DSL.validateTransform({ ops: [{ op: 'hide', selector: 'img' }] }).transform, doc);
  // 2nd reshape applied ON TOP
  const h2 = DSL.applyTransform(DSL.validateTransform({ ops: [{ op: 'hide', selector: 'p' }] }).transform, doc);
  // BOTH are hidden now (the user's expectation that was broken)
  assert.equal(doc.querySelector('img').style.display, 'none', 'image still hidden after 2nd reshape');
  assert.equal(doc.querySelector('p').style.display, 'none', 'text hidden by 2nd reshape');
  // content.js folds the 2nd handle's undos into the 1st so one undo reverses all
  for (const u of h2.undos) h1.undos.push(u);
  DSL.undoTransform(h1);
  assert.notEqual(doc.querySelector('img').style.display, 'none', 'image restored by undo');
  assert.notEqual(doc.querySelector('p').style.display, 'none', 'text restored by undo');
});
