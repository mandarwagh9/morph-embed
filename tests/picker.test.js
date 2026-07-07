'use strict';
// The picker's pure logic: a stable-ish unique selector for a clicked element,
// and a short human label. Loaded as a browser IIFE into jsdom (like connectors).
const test = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

function load(html) {
  const dom = new JSDOM('<!doctype html><html><body>' + (html || '') + '</body></html>', { url: 'https://example.com/' });
  global.window = dom.window;
  delete require.cache[require.resolve('../extension/src/picker.js')];
  require('../extension/src/picker.js');
  return { picker: dom.window.Morph.picker, doc: dom.window.document };
}

test('selectorFor: a unique id resolves to #id', () => {
  const { picker, doc } = load('<main id="root"><p id="hello">hi</p></main>');
  assert.equal(picker.selectorFor(doc.getElementById('hello'), doc), '#hello');
});

test('selectorFor: no id -> a >-path with nth-of-type disambiguation, anchored at an id', () => {
  const { picker, doc } = load('<main id="root"><ul><li>a</li><li class="t">b</li><li>c</li></ul></main>');
  const li = doc.querySelectorAll('li')[1];
  const sel = picker.selectorFor(li, doc);
  // resolves back to exactly the clicked element
  assert.equal(doc.querySelectorAll(sel).length, 1);
  assert.equal(doc.querySelector(sel), li);
  assert.ok(sel.includes('#root'), 'path is anchored at the nearest unique id');
  assert.ok(sel.includes('nth-of-type(2)'), 'disambiguates among same-tag siblings');
});

test('selectorFor: an id that appears twice is not used alone (falls through to a path)', () => {
  const { picker, doc } = load('<div id="dup"><span>a</span></div><div id="dup"><span class="x">b</span></div>');
  const span = doc.querySelector('.x');
  const sel = picker.selectorFor(span, doc);
  assert.equal(doc.querySelectorAll(sel).length, 1, 'still resolves uniquely despite the duplicate id');
  assert.equal(doc.querySelector(sel), span);
});

test('describe: gives a short readable label', () => {
  const { picker, doc } = load('<button id="save" class="btn primary">Save changes now please</button>');
  const label = picker.describe(doc.getElementById('save'));
  assert.ok(label.startsWith('button#save'));
  assert.ok(label.includes('Save changes now'));
});

test('selectorFor: returns empty string for a non-element', () => {
  const { picker } = load('');
  assert.equal(picker.selectorFor(null), '');
});
