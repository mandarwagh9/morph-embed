'use strict';
// reconcile(): idempotent re-assertion of a transform so reshapes survive SPA
// re-renders. Re-applies each op ONLY to matching nodes that don't yet carry its
// marker (i.e. freshly-rendered ones), and re-adds a removed injectCSS <style>.
// Safe to call repeatedly; returns { reapplied, undos } where reapplied counts
// ops that touched >=1 new node (0 == stable, nothing to do — drives the hard cap).
const test = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

const boot = new JSDOM('<!doctype html><html><body></body></html>');
global.DOMParser = boot.window.DOMParser;
const DSL = require('../shared/dsl.js');

const docWith = (html) =>
  new JSDOM('<!doctype html><html><head></head><body>' + html + '</body></html>').window.document;
const tf = (ops) => DSL.validateTransform({ ops }).transform;

test('reconcile applies an element op and marks the nodes', () => {
  const doc = docWith('<div class="ad">a</div><div class="ad">b</div><p>keep</p>');
  const r = DSL.reconcile(tf([{ op: 'hide', selector: '.ad' }]), doc, { groupId: 'g' });
  assert.equal(r.reapplied, 1, 'one op re-asserted');
  doc.querySelectorAll('.ad').forEach((el) => assert.equal(el.style.display, 'none'));
});

test('reconcile is stable (reapplied 0) when nothing changed', () => {
  const doc = docWith('<div class="ad">a</div>');
  const transform = tf([{ op: 'hide', selector: '.ad' }]);
  DSL.reconcile(transform, doc, { groupId: 'g' });
  const r2 = DSL.reconcile(transform, doc, { groupId: 'g' });
  assert.equal(r2.reapplied, 0, 'all matches already marked');
});

test('reconcile re-asserts on a newly-added node only', () => {
  const doc = docWith('<div class="ad">a</div>');
  const transform = tf([{ op: 'hide', selector: '.ad' }]);
  DSL.reconcile(transform, doc, { groupId: 'g' });
  const fresh = doc.createElement('div'); fresh.className = 'ad'; doc.body.appendChild(fresh);
  const r = DSL.reconcile(transform, doc, { groupId: 'g' });
  assert.equal(r.reapplied, 1, 'a fresh matching node triggered a re-assert');
  assert.equal(fresh.style.display, 'none', 'the new node is now hidden');
});

test('reconcile re-adds a removed injectCSS style (self-heal), then is stable', () => {
  const doc = docWith('<p>x</p>');
  const transform = tf([{ op: 'injectCSS', css: 'p{color:red}' }]);
  DSL.reconcile(transform, doc, { groupId: 'g' });
  assert.equal(doc.querySelectorAll('style').length, 1, 'style injected');
  doc.querySelector('style').remove();                 // page wiped our style
  const r = DSL.reconcile(transform, doc, { groupId: 'g' });
  assert.equal(r.reapplied, 1, 're-added');
  assert.equal(doc.querySelectorAll('style').length, 1);
  const r2 = DSL.reconcile(transform, doc, { groupId: 'g' });
  assert.equal(r2.reapplied, 0, 'stable when present');
});

test('reconcile re-asserts setStyle on a newly-added node', () => {
  const doc = docWith('<div class="card">a</div>');
  const transform = tf([{ op: 'setStyle', selector: '.card', style: { background: '#000' } }]);
  DSL.reconcile(transform, doc, { groupId: 'g' });
  const orig = doc.querySelector('.card');
  const fresh = doc.createElement('div'); fresh.className = 'card'; doc.body.appendChild(fresh);
  DSL.reconcile(transform, doc, { groupId: 'g' });
  // jsdom normalizes colors (#000 -> rgb(0,0,0)); assert the fresh node got the
  // same non-empty value the original did, proving the re-assert took effect.
  assert.ok(fresh.style.getPropertyValue('background'), 'fresh node got a background');
  assert.equal(fresh.style.getPropertyValue('background'), orig.style.getPropertyValue('background'));
});

test('reconcile undos reverse effects and clear markers (so a later reconcile re-asserts)', () => {
  const doc = docWith('<div class="ad">a</div>');
  const transform = tf([{ op: 'hide', selector: '.ad' }]);
  const r = DSL.reconcile(transform, doc, { groupId: 'g' });
  for (let i = r.undos.length - 1; i >= 0; i--) r.undos[i]();
  assert.notEqual(doc.querySelector('.ad').style.display, 'none', 'display restored');
  const r2 = DSL.reconcile(transform, doc, { groupId: 'g' });
  assert.equal(r2.reapplied, 1, 're-asserts after undo cleared the marker');
});

test('reconcile never throws on a bad selector — that op is just skipped', () => {
  const doc = docWith('<div class="ad">a</div>');
  const transform = tf([{ op: 'hide', selector: '<<<bad>>>' }, { op: 'hide', selector: '.ad' }]);
  const r = DSL.reconcile(transform, doc, { groupId: 'g' });
  assert.equal(r.reapplied, 1, 'the valid op still applied');
  assert.equal(doc.querySelector('.ad').style.display, 'none');
});
