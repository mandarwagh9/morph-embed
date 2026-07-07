'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

// Provide a DOMParser for the pure sanitizer before loading the module.
const bootstrap = new JSDOM('<!doctype html><html><body></body></html>');
global.DOMParser = bootstrap.window.DOMParser;

const DSL = require('../shared/dsl.js');

function freshDoc(html) {
  const dom = new JSDOM('<!doctype html><html><head></head><body>' + (html || '') + '</body></html>');
  return dom.window.document;
}

// ---------------------------------------------------------------- validation

test('validateTransform: drops unknown ops, keeps valid ones', () => {
  const res = DSL.validateTransform({
    ops: [
      { op: 'hide', selector: '.ad' },
      { op: 'frobnicate', selector: '.x' },
      { op: 'injectCSS', css: 'body{color:red}' },
    ],
  });
  assert.equal(res.ok, true);
  assert.equal(res.transform.ops.length, 2);
  assert.equal(res.skipped.length, 1);
  assert.equal(res.skipped[0].op, 'frobnicate');
});

test('validateTransform: rejects non-object and missing ops array', () => {
  assert.equal(DSL.validateTransform(null).ok, false);
  assert.equal(DSL.validateTransform({}).ok, false);
  assert.equal(DSL.validateTransform({ ops: 'nope' }).ok, false);
});

test('validateTransform: op missing required field is skipped', () => {
  const res = DSL.validateTransform({ ops: [{ op: 'setText', selector: '.a' }] }); // no text
  assert.equal(res.ok, false);
  assert.equal(res.skipped.length, 1);
});

test('validateTransform: move/addElement require a valid position', () => {
  const res = DSL.validateTransform({
    ops: [{ op: 'move', selector: '.a', target: '.b', position: 'sideways' }],
  });
  assert.equal(res.transform.ops.length, 0);
  assert.equal(res.skipped[0].reason, 'invalid position');
});

// ------------------------------------------------------------- sanitization

test('sanitizeHtml: strips <script> and event handlers', () => {
  const out = DSL.sanitizeHtml('<div onclick="steal()">hi<script>evil()</script></div>');
  assert.ok(!/script/i.test(out), 'script tag removed');
  assert.ok(!/onclick/i.test(out), 'onclick removed');
  assert.ok(/hi/.test(out), 'safe text kept');
});

test('sanitizeHtml: removes javascript: urls and disallowed tags', () => {
  const out = DSL.sanitizeHtml('<a href="javascript:alert(1)">x</a><iframe src="http://e.vil"></iframe>');
  assert.ok(!/javascript:/i.test(out), 'js url removed');
  assert.ok(!/iframe/i.test(out), 'iframe removed');
});

test('sanitizeHtml: unwraps disallowed tag but keeps safe inner content', () => {
  const out = DSL.sanitizeHtml('<form><p>keep me</p></form>');
  assert.ok(!/form/i.test(out), 'form removed');
  assert.ok(/keep me/.test(out), 'inner content preserved');
});

test('neutralizeCss: strips @import and expression()', () => {
  const out = DSL.neutralizeCss('@import url(http://evil); a{width:expression(alert(1))}');
  assert.ok(!/@import/i.test(out));
  assert.ok(!/expression\(/i.test(out));
});

test('validateTransform: addElement html is sanitized in place', () => {
  const res = DSL.validateTransform({
    ops: [{ op: 'addElement', html: '<b>ok</b><script>bad()</script>', target: 'body', position: 'append' }],
  });
  assert.equal(res.transform.ops.length, 1);
  assert.ok(!/script/i.test(res.transform.ops[0].html));
  assert.ok(/<b>ok<\/b>/.test(res.transform.ops[0].html));
});

// ------------------------------------------------------------- application

test('applyTransform: hide then undo restores display', () => {
  const doc = freshDoc('<div class="ad">ad</div><p>keep</p>');
  const { transform } = DSL.validateTransform({ ops: [{ op: 'hide', selector: '.ad' }] });
  const handle = DSL.applyTransform(transform, doc);
  assert.equal(doc.querySelector('.ad').style.display, 'none');
  DSL.undoTransform(handle);
  assert.notEqual(doc.querySelector('.ad').style.display, 'none');
});

test('applyTransform: injectCSS adds a scoped style node, undo removes it', () => {
  const doc = freshDoc('<p>x</p>');
  const { transform } = DSL.validateTransform({ ops: [{ op: 'injectCSS', css: 'body{background:#000}' }] });
  const handle = DSL.applyTransform(transform, doc);
  assert.equal(doc.querySelectorAll('style[data-morph-style]').length, 1);
  DSL.undoTransform(handle);
  assert.equal(doc.querySelectorAll('style[data-morph-style]').length, 0);
});

test('applyTransform: remove then undo reinserts the node in place', () => {
  const doc = freshDoc('<ul><li class="a">1</li><li class="b">2</li></ul>');
  const { transform } = DSL.validateTransform({ ops: [{ op: 'remove', selector: '.a' }] });
  const handle = DSL.applyTransform(transform, doc);
  assert.equal(doc.querySelector('.a'), null);
  DSL.undoTransform(handle);
  const items = doc.querySelectorAll('li');
  assert.equal(items.length, 2);
  assert.equal(items[0].className, 'a'); // restored to original position
});

test('applyTransform: addElement inserts sanitized node, undo removes it', () => {
  const doc = freshDoc('<main></main>');
  const { transform } = DSL.validateTransform({
    ops: [{ op: 'addElement', html: '<div class="note">hello</div>', target: 'main', position: 'append' }],
  });
  const handle = DSL.applyTransform(transform, doc);
  assert.ok(doc.querySelector('.note'));
  assert.equal(doc.querySelector('.note').textContent, 'hello');
  DSL.undoTransform(handle);
  assert.equal(doc.querySelector('.note'), null);
});

test('applyTransform: bad selector fails that op only, others still apply', () => {
  const doc = freshDoc('<div class="x">x</div>');
  const { transform } = DSL.validateTransform({
    ops: [
      { op: 'hide', selector: '<<<invalid>>>' },
      { op: 'hide', selector: '.x' },
    ],
  });
  const handle = DSL.applyTransform(transform, doc);
  assert.equal(handle.failed, 1);
  assert.equal(handle.applied, 1);
  assert.equal(doc.querySelector('.x').style.display, 'none');
});

test('applyTransform: move relocates element and undo returns it', () => {
  const doc = freshDoc('<div id="src"><span class="m">x</span></div><div id="dst"></div>');
  const { transform } = DSL.validateTransform({
    ops: [{ op: 'move', selector: '.m', target: '#dst', position: 'append' }],
  });
  const handle = DSL.applyTransform(transform, doc);
  assert.ok(doc.querySelector('#dst .m'), 'moved into dst');
  DSL.undoTransform(handle);
  assert.ok(doc.querySelector('#src .m'), 'moved back to src');
});

// ------------------------------------------------------- edge cases (added)

test('validateTransform: op with non-string required field is skipped', () => {
  const res = DSL.validateTransform({ ops: [{ op: 'setText', selector: '.a', text: 123 }] });
  assert.equal(res.transform.ops.length, 0);
  assert.equal(res.skipped.length, 1);
  assert.match(res.skipped[0].reason, /text/);
});

test('validateTransform: null op in array is skipped, valid kept', () => {
  const res = DSL.validateTransform({ ops: [null, { op: 'hide', selector: '.a' }, undefined] });
  assert.equal(res.transform.ops.length, 1);
  assert.equal(res.skipped.length, 2);
});

test('validateTransform: mix of valid and invalid ops', () => {
  const res = DSL.validateTransform({
    ops: [
      { op: 'hide', selector: '.a' },
      { op: 'setAttr', selector: 'a', name: 'onclick', value: 'x' }, // dropped (on*)
      { op: 'injectCSS', css: 'body{color:red}' },
      { op: 'move', selector: '.a', target: '.b', position: 'nope' }, // dropped
    ],
  });
  assert.equal(res.transform.ops.length, 2);
  assert.equal(res.skipped.length, 2);
});

test('validateTransform: explanation is truncated to 500 chars', () => {
  const res = DSL.validateTransform({ explanation: 'z'.repeat(2000), ops: [{ op: 'hide', selector: '.a' }] });
  assert.equal(res.transform.explanation.length, 500);
});

test('validateTransform: setText is truncated to 5000 chars', () => {
  const res = DSL.validateTransform({ ops: [{ op: 'setText', selector: '.a', text: 'y'.repeat(9000) }] });
  assert.equal(res.transform.ops[0].text.length, 5000);
});

test('validateTransform: setAttr unsafe URL value is blanked, name kept', () => {
  const res = DSL.validateTransform({ ops: [{ op: 'setAttr', selector: 'a', name: 'href', value: 'javascript:alert(1)' }] });
  assert.equal(res.transform.ops.length, 1);
  assert.equal(res.transform.ops[0].name, 'href');
  assert.equal(res.transform.ops[0].value, '');
});

test('validateTransform: setAttr safe value passes through unchanged', () => {
  const res = DSL.validateTransform({ ops: [{ op: 'setAttr', selector: 'a', name: 'title', value: 'hello' }] });
  assert.equal(res.transform.ops[0].value, 'hello');
});

test('sanitizeHtml: SVG subtree dropped, benign sibling kept (regression)', () => {
  const out = DSL.sanitizeHtml('<svg><script>alert(1)</script></svg><p>keep</p>');
  assert.ok(!/alert/i.test(out));
  assert.ok(!/<svg/i.test(out));
  assert.ok(/keep/.test(out));
});

test('sanitizeHtml: template content does not leak script (regression)', () => {
  const out = DSL.sanitizeHtml('<template><script>bad()</script></template><b>ok</b>');
  assert.ok(!/bad\(\)/.test(out));
  assert.ok(/ok/.test(out));
});

test('neutralizeCss: comment-split expression is neutralized (regression)', () => {
  const out = DSL.neutralizeCss('a{width:expr/**/ession(alert(1))}');
  const stripped = out.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/expression\s*\(/i.test(stripped));
});
