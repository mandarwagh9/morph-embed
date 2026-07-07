'use strict';
// Regression guard for the setAttr attribute-name whitelist (closes the
// addElement-vs-setAttr asymmetry: srcdoc/formaction/action/javascript-url were
// applicable via setAttr even though sanitizeHtml strips them).
const test = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

const boot = new JSDOM('<!doctype html><html><body></body></html>');
global.DOMParser = boot.window.DOMParser;
const DSL = require('../shared/dsl.js');

function ops(raw) { return DSL.validateTransform({ ops: raw }); }

test('setAttr: dangerous attribute names are dropped', () => {
  for (const name of ['srcdoc', 'formaction', 'action', 'background', 'poster', 'xlink:href', 'onclick']) {
    const res = ops([{ op: 'setAttr', selector: 'div', name, value: 'x' }]);
    assert.equal(res.transform.ops.length, 0, `${name} should be dropped`);
    assert.equal(res.skipped.length, 1, `${name} should be reported skipped`);
  }
});

test('setAttr: allowed attributes pass through', () => {
  for (const name of ['class', 'id', 'title', 'role', 'alt']) {
    const res = ops([{ op: 'setAttr', selector: 'div', name, value: 'ok' }]);
    assert.equal(res.transform.ops.length, 1, `${name} should be allowed`);
  }
});

test('setAttr: style value is CSS-sanitized', () => {
  const res = ops([{ op: 'setAttr', selector: 'div', name: 'style', value: 'background:url(javascript:alert(1));width:10px' }]);
  assert.equal(res.transform.ops.length, 1);
  assert.ok(!/javascript:/i.test(res.transform.ops[0].value), 'javascript: neutralized in style value');
});

test('setAttr: unsafe href/src value is blanked', () => {
  const res = ops([{ op: 'setAttr', selector: 'a', name: 'href', value: 'javascript:alert(1)' }]);
  assert.equal(res.transform.ops.length, 1);
  assert.equal(res.transform.ops[0].value, '', 'unsafe href blanked');
});

test('setAttr: applying a sanitized style does not introduce javascript:', () => {
  const doc = new JSDOM('<!doctype html><html><body><div id="t">x</div></body></html>').window.document;
  const { transform } = ops([{ op: 'setAttr', selector: '#t', name: 'style', value: 'background:url(javascript:alert(1))' }]);
  DSL.applyTransform(transform, doc);
  assert.ok(!/javascript:/i.test(doc.getElementById('t').getAttribute('style') || ''));
});
