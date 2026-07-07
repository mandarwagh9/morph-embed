'use strict';
// Action binding: the model may NAME a vendor-registered action on an
// addElement button. The model cannot invoke anything — only a real user
// click on trusted-code-attached listeners calls opts.onAction, and without
// opts.onAction (the extension) the binding is inert data.
const test = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

const boot = new JSDOM('<!doctype html><html><body></body></html>');
global.DOMParser = boot.window.DOMParser;
const DSL = require('../shared/dsl.js');

const root = () => new JSDOM('<!doctype html><html><body><main id="root"></main></body></html>').window.document;
function op(extra) {
  return Object.assign({
    op: 'addElement', target: '#root', position: 'append',
    html: '<div><button>Follow up</button></div>',
    action: 'createTask', args: { dealId: 'd1' },
  }, extra || {});
}

test('action binding survives validation as bounded inert data', () => {
  const { transform } = DSL.validateTransform({ ops: [op({ args: { dealId: 'd1', n: 2, evil: () => {}, deep: { a: 1 } } })] });
  const o = transform.ops[0];
  assert.equal(o.action, 'createTask');
  assert.deepEqual(o.args, { dealId: 'd1', n: 2 }); // functions/objects stripped
});

test('non-string action is dropped from the op (op itself still applies)', () => {
  const { transform } = DSL.validateTransform({ ops: [op({ action: { hack: 1 } })] });
  assert.equal(transform.ops[0].action, undefined);
  assert.equal(transform.ops[0].args, undefined);
  const doc = root();
  const h = DSL.applyTransform(transform, doc, {});
  assert.equal(h.applied, 1);
});

test('overlong action name and args are capped', () => {
  const { transform } = DSL.validateTransform({ ops: [op({
    action: 'a'.repeat(500),
    args: { note: 'x'.repeat(9000) },
  })] });
  assert.equal(transform.ops[0].action.length, 80);
  assert.equal(transform.ops[0].args.note.length, 500);
});

test('click on the button calls onAction(name, args); no click -> no call', () => {
  const doc = root();
  const calls = [];
  const { transform } = DSL.validateTransform({ ops: [op()] });
  DSL.applyTransform(transform, doc, { onAction: (name, args) => calls.push({ name, args }) });
  assert.equal(calls.length, 0, 'apply alone must not invoke');
  const btn = doc.querySelector('[data-morph-added] button');
  assert.ok(btn, 'button rendered');
  btn.dispatchEvent(new (doc.defaultView.Event)('click', { bubbles: true }));
  assert.deepEqual(calls, [{ name: 'createTask', args: { dealId: 'd1' } }]);
});

test('without opts.onAction the binding is inert (extension path)', () => {
  const doc = root();
  const { transform } = DSL.validateTransform({ ops: [op()] });
  const h = DSL.applyTransform(transform, doc, {});
  assert.equal(h.applied, 1);
  const btn = doc.querySelector('[data-morph-added] button');
  btn.dispatchEvent(new (doc.defaultView.Event)('click', { bubbles: true })); // must not throw
});

test('undo removes the wrapper and its listeners', () => {
  const doc = root();
  const { transform } = DSL.validateTransform({ ops: [op()] });
  const h = DSL.applyTransform(transform, doc, { onAction: () => {} });
  DSL.undoTransform(h);
  assert.equal(doc.querySelectorAll('[data-morph-added]').length, 0);
});
