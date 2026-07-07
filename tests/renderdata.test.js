'use strict';
// The trusted chart op. Security contract: the model supplies ONLY a spec
// (chart type + field mappings + which dataset), NEVER the numbers. Real records
// are attached out-of-band (opts.data) and rendered by trusted code via
// createElementNS — numeric attrs coerced through Number(), all labels via
// textContent. No model-supplied string may ever become markup.
const test = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

const boot = new JSDOM('<!doctype html><html><body></body></html>');
global.DOMParser = boot.window.DOMParser;
const DSL = require('../shared/dsl.js');

const root = () => new JSDOM('<!doctype html><html><body><main id="root"></main></body></html>').window.document;
const DATA = {
  gh: { fields: ['name', 'stars'], records: [
    { name: 'repo-a', stars: 10 },
    { name: 'repo-b', stars: 30 },
    { name: 'repo-c', stars: 5 },
  ] },
};
function spec(extra) {
  return Object.assign({ op: 'renderData', target: '#root', position: 'append', chart: 'bar', dataKey: 'gh', x: 'name', y: 'stars' }, extra || {});
}

test('renderData bar chart renders one bar per attached record', () => {
  const doc = root();
  const { transform } = DSL.validateTransform({ ops: [spec({ title: 'Stars' })] });
  assert.equal(transform.ops.length, 1, 'op should validate');
  DSL.applyTransform(transform, doc, { data: DATA });
  assert.equal(doc.querySelectorAll('svg').length, 1, 'one svg');
  assert.equal(doc.querySelectorAll('rect').length, 3, 'one bar per record');
});

test('renderData op carries only field mappings, never the record numbers', () => {
  const { transform } = DSL.validateTransform({ ops: [spec()] });
  const keys = Object.keys(transform.ops[0]).sort();
  assert.deepEqual(keys, ['chart', 'dataKey', 'op', 'position', 'target', 'title', 'x', 'y'].sort());
  // no record values leaked into the op
  const s = JSON.stringify(transform.ops[0]);
  assert.ok(!s.includes('10') && !s.includes('30'), 'op must not contain record numbers');
});

test('renderData: model-supplied title/labels are inert text, never elements', () => {
  const doc = root();
  const evil = { gh: { records: [{ name: '<img src=x onerror=alert(1)>', stars: 5 }] } };
  const { transform } = DSL.validateTransform({ ops: [spec({ title: '<script>alert(1)</script>' })] });
  DSL.applyTransform(transform, doc, { data: evil });
  assert.equal(doc.querySelectorAll('script, img').length, 0, 'no injected elements');
});

test('renderData coerces non-numeric values to finite numbers, no injection', () => {
  const doc = root();
  const evil = { gh: { records: [
    { name: 'a', stars: '10' },        // numeric string -> 10
    { name: 'b', stars: '<script>' },  // junk -> 0
    { name: 'c', stars: 20 },
  ] } };
  const { transform } = DSL.validateTransform({ ops: [spec()] });
  DSL.applyTransform(transform, doc, { data: evil });
  assert.equal(doc.querySelectorAll('script').length, 0);
  assert.equal(doc.querySelectorAll('rect').length, 3);
  for (const r of doc.querySelectorAll('rect')) {
    const h = Number(r.getAttribute('height'));
    assert.ok(Number.isFinite(h) && h >= 0, 'bar height must be a finite >= 0 number');
  }
});

test('renderData validation drops bad chart type / position / missing fields', () => {
  const bad = [
    spec({ chart: 'pie' }),
    spec({ position: 'nope' }),
    { op: 'renderData', target: '#root', position: 'append', chart: 'bar', dataKey: 'gh', x: 'name' }, // missing y
  ];
  for (const op of bad) {
    const res = DSL.validateTransform({ ops: [op] });
    assert.equal(res.transform.ops.length, 0, JSON.stringify(op));
  }
});

test('undo removes the rendered chart', () => {
  const doc = root();
  const { transform } = DSL.validateTransform({ ops: [spec()] });
  const handle = DSL.applyTransform(transform, doc, { data: DATA });
  assert.equal(doc.querySelectorAll('svg').length, 1);
  DSL.undoTransform(handle);
  assert.equal(doc.querySelectorAll('svg').length, 0, 'chart removed on undo');
});

test('renderData with no matching dataset fails that op only', () => {
  const doc = new JSDOM('<!doctype html><html><body><main id="root"><p id="p">hi</p></main></body></html>').window.document;
  const { transform } = DSL.validateTransform({ ops: [
    spec({ dataKey: 'missing' }),
    { op: 'setStyle', selector: '#p', style: { color: 'red' } },
  ] });
  const res = DSL.applyTransform(transform, doc, { data: DATA });
  assert.equal(doc.querySelectorAll('svg').length, 0, 'no chart');
  assert.equal(res.failed, 1, 'the chart op failed');
  assert.equal(res.applied, 1, 'the other op still applied');
});

test('renderData line chart renders a polyline', () => {
  const doc = root();
  const { transform } = DSL.validateTransform({ ops: [spec({ chart: 'line' })] });
  DSL.applyTransform(transform, doc, { data: DATA });
  assert.equal(doc.querySelectorAll('polyline').length, 1, 'line chart uses a polyline');
});
