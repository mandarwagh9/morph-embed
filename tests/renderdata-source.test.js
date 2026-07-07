'use strict';
// renderData source form: the model names a registered source + a query
// DESCRIPTION; trusted code resolves rows out-of-band and attaches them as
// opts.data[source] = [{label, value}]. Same security contract as legacy
// renderData: no model string ever becomes markup, values coerce via Number().
const test = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

const boot = new JSDOM('<!doctype html><html><body></body></html>');
global.DOMParser = boot.window.DOMParser;
const DSL = require('../shared/dsl.js');

const root = () => new JSDOM('<!doctype html><html><body><main id="root"></main></body></html>').window.document;
function srcOp(extra) {
  return Object.assign({
    op: 'renderData', target: '#root', position: 'append', chart: 'stat',
    source: 'deals', query: { filter: { stage: 'lost' }, aggregate: { fn: 'sum', field: 'amount' } },
    title: 'Lost (15d)',
  }, extra || {});
}

test('source form validates without dataKey/x/y', () => {
  const { ok, transform } = DSL.validateTransform({ ops: [srcOp()] });
  assert.ok(ok);
  assert.equal(transform.ops[0].source, 'deals');
  assert.deepEqual(Object.keys(transform.ops[0]).sort(),
    ['chart', 'op', 'position', 'query', 'source', 'target', 'title'].sort());
});

test('legacy dataKey form still validates (regression)', () => {
  const { ok, transform } = DSL.validateTransform({ ops: [{ op: 'renderData', target: '#root', position: 'append', chart: 'bar', dataKey: 'gh', x: 'name', y: 'stars' }] });
  assert.ok(ok);
  assert.equal(transform.ops[0].dataKey, 'gh');
  assert.equal(transform.ops[0].x, 'name');
  assert.equal(transform.ops[0].y, 'stars');
});

test('source form without query object is skipped; junk query keys are stripped', () => {
  const bad = DSL.validateTransform({ ops: [srcOp({ query: 'DROP TABLE' })] });
  assert.equal(bad.transform.ops.length, 0);
  const { transform } = DSL.validateTransform({ ops: [srcOp({ query: { aggregate: { fn: 'sum', field: 'amount' }, protox: 1, exec: 'x' } })] });
  assert.deepEqual(Object.keys(transform.ops[0].query), ['aggregate']);
});

test('missing dataKey AND missing source is skipped', () => {
  const r = DSL.validateTransform({ ops: [{ op: 'renderData', target: '#root', position: 'append', chart: 'bar' }] });
  assert.equal(r.transform.ops.length, 0);
});

test('stat chart renders the first row as inert text', () => {
  const doc = root();
  const { transform } = DSL.validateTransform({ ops: [srcOp()] });
  const rows = [{ label: '<img src=x onerror=alert(1)>', value: 350 }];
  const h = DSL.applyTransform(transform, doc, { data: { deals: rows } });
  assert.equal(h.applied, 1);
  const svg = doc.querySelector('svg[data-morph-chart="stat"]');
  assert.ok(svg, 'stat svg rendered');
  assert.ok(svg.textContent.includes('350'));
  assert.equal(doc.querySelectorAll('img, script').length, 0, 'labels are text, never markup');
});

test('bar chart works with source rows; values coerce through Number()', () => {
  const doc = root();
  const { transform } = DSL.validateTransform({ ops: [srcOp({ chart: 'bar' })] });
  DSL.applyTransform(transform, doc, { data: { deals: [
    { label: 'won', value: '5' }, { label: 'lost', value: '<script>' },
  ] } });
  assert.equal(doc.querySelectorAll('rect').length, 2);
  assert.equal(doc.querySelectorAll('script').length, 0);
});

test('stat formats big values compactly (k/M)', () => {
  const doc = root();
  const { transform } = DSL.validateTransform({ ops: [srcOp()] });
  DSL.applyTransform(transform, doc, { data: { deals: [{ label: 'x', value: 1250000 }] } });
  assert.ok(doc.querySelector('svg').textContent.includes('1.3M'));
});

test('source form with no attached rows fails that op only', () => {
  const doc = root();
  const { transform } = DSL.validateTransform({ ops: [srcOp()] });
  const h = DSL.applyTransform(transform, doc, { data: {} });
  assert.equal(h.applied, 0);
  assert.equal(h.failed, 1);
});

test('legacy stat: works with dataKey records too', () => {
  const doc = root();
  const { transform } = DSL.validateTransform({ ops: [{ op: 'renderData', target: '#root', position: 'append', chart: 'stat', dataKey: 'gh', x: 'name', y: 'stars', title: 'Stars' }] });
  DSL.applyTransform(transform, doc, { data: { gh: { records: [{ name: 'repo', stars: 42 }] } } });
  const svg = doc.querySelector('svg[data-morph-chart="stat"]');
  assert.ok(svg);
  assert.ok(svg.textContent.includes('42'));
});
