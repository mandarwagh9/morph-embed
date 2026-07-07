'use strict';
// The real revert-on-refresh cause (found via multi-agent hunt): on dynamic pages
// the recipe saves & re-reads fine, but re-applying fails because (1) `remove` is
// not reconcilable, so content a site re-renders/hydrates never gets re-removed,
// and (2) an element op matching ZERO nodes is mis-counted as "applied", producing
// a phantom sentinel that blocks recovery.
const test = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

const boot = new JSDOM('<!doctype html><html><body></body></html>');
global.DOMParser = boot.window.DOMParser;
const DSL = require('../shared/dsl.js');

const docWith = (h) =>
  new JSDOM('<!doctype html><html><head></head><body>' + h + '</body></html>').window.document;
const tf = (ops) => DSL.validateTransform({ ops }).transform;

test('reconcile RE-REMOVES content a page re-adds (the revert-on-refresh bug)', () => {
  const doc = docWith('<img src=a><p>hi</p>');
  const t = tf([{ op: 'remove', selector: 'img' }]);
  DSL.applyTransform(t, doc);
  assert.equal(doc.querySelectorAll('img').length, 0, 'removed on initial apply');
  // the site re-renders / hydrates / lazy-loads, re-adding the image
  doc.body.insertAdjacentHTML('afterbegin', '<img src=b>');
  assert.equal(doc.querySelectorAll('img').length, 1, 'page re-added it');
  const r = DSL.reconcile(t, doc);
  assert.equal(r.reapplied, 1, 'reconcile must re-assert the remove');
  assert.equal(doc.querySelectorAll('img').length, 0, 're-removed by reconcile');
});

test('reconcile remove: nothing to re-remove -> touched 0 (stable, no churn)', () => {
  const doc = docWith('<p>hi</p>');
  const t = tf([{ op: 'remove', selector: 'img' }]);
  const r = DSL.reconcile(t, doc);
  assert.equal(r.reapplied, 0);
});

test('reconcile-removed content is reversible via the folded undo', () => {
  const doc = docWith('<p>hi</p>');
  const t = tf([{ op: 'remove', selector: 'span' }]);
  doc.body.insertAdjacentHTML('beforeend', '<span>late</span>');
  const r = DSL.reconcile(t, doc);
  assert.equal(doc.querySelectorAll('span').length, 0, 're-removed');
  r.undos.forEach((u) => u());
  assert.equal(doc.querySelectorAll('span').length, 1, 'undo re-inserts it');
});

test('applyTransform: an element op matching ZERO nodes is NOT counted as applied', () => {
  const doc = docWith('<p>only text, no images</p>');
  const h = DSL.applyTransform(tf([{ op: 'remove', selector: 'img' }]), doc);
  assert.equal(h.applied, 0, '0 matches -> 0 applied (was phantom-counted as 1)');
  assert.equal(h.failed, 0, 'a miss is not a failure');
});

test('applyTransform: a matching element op still counts AND still undoes', () => {
  const doc = docWith('<img src=a><p>hi</p>');
  const h = DSL.applyTransform(tf([{ op: 'hide', selector: 'p' }]), doc);
  assert.equal(h.applied, 1);
  assert.equal(doc.querySelector('p').style.display, 'none');
  DSL.undoTransform(h);
  assert.notEqual(doc.querySelector('p').style.display, 'none');
});

test('applyTransform: injectCSS still counts even though it matches no selector', () => {
  const doc = docWith('<p>hi</p>');
  const h = DSL.applyTransform(tf([{ op: 'injectCSS', css: 'body{color:red}' }]), doc);
  assert.equal(h.applied, 1, 'injectCSS always does something');
});
