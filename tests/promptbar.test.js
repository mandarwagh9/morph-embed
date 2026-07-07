'use strict';
// Regression guard: keystrokes typed in the Morph bar must NOT leak to the host
// page (which would trigger site keyboard shortcuts, e.g. GitHub's search box).
const test = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

function setup() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
  global.window = dom.window;
  global.document = dom.window.document;
  global.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  const store = {};
  global.chrome = {
    storage: { local: {
      get: (k, cb) => cb({ [k]: store[k] }),
      set: (o, cb) => { Object.assign(store, o); cb && cb(); },
    } },
  };
  delete require.cache[require.resolve('../extension/src/promptbar.js')];
  require('../extension/src/promptbar.js'); // IIFE attaches window.Morph.bar
  return dom.window;
}

test('keydown in the bar input does not propagate to document', () => {
  const window = setup();
  window.Morph.bar.mount({ onSubmit() {}, onUndo() {} });

  const host = window.document.getElementById('morph-host-root');
  assert.ok(host && host.shadowRoot, 'bar host + shadow root exist');
  const input = host.shadowRoot.querySelector('input.q');
  assert.ok(input, 'input present');

  let reachedDocument = 0;
  window.document.addEventListener('keydown', () => { reachedDocument++; });
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 's', bubbles: true, composed: true }));
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: '/', bubbles: true, composed: true }));

  assert.equal(reachedDocument, 0, 'keystrokes are contained inside the bar');
});

test('control: an unguarded element keydown DOES reach document', () => {
  const window = setup();
  const btn = window.document.createElement('button');
  window.document.body.appendChild(btn);
  let reached = 0;
  window.document.addEventListener('keydown', () => { reached++; });
  btn.dispatchEvent(new window.KeyboardEvent('keydown', { key: 's', bubbles: true, composed: true }));
  assert.equal(reached, 1, 'unguarded element propagates to document');
});

test('setSuggestions replaces the example chips with the given prompts', () => {
  const window = setup();
  window.Morph.bar.mount({ onSubmit() {}, onUndo() {} });
  window.Morph.bar.setSuggestions(['Graph my repo stars', 'Dark mode']);
  const host = window.document.getElementById('morph-host-root');
  const chips = Array.from(host.shadowRoot.querySelectorAll('.chips.examples .chip')).map((c) => c.textContent);
  assert.deepEqual(chips, ['Graph my repo stars', 'Dark mode']);
});

test('setSuggestions([]) hides the examples row (no duplicate clutter)', () => {
  const window = setup();
  window.Morph.bar.mount({ onSubmit() {}, onUndo() {} });
  window.Morph.bar.setSuggestions([]);
  const host = window.document.getElementById('morph-host-root');
  assert.equal(host.shadowRoot.querySelector('.chips.examples').hidden, true);
  assert.equal(host.shadowRoot.querySelectorAll('.chips.examples .chip').length, 0);
});

test('setSuggestions chips submit through the same path (text only, no markup)', () => {
  const window = setup();
  let submitted = null;
  window.Morph.bar.mount({ onSubmit(q) { submitted = q; }, onUndo() {} });
  window.Morph.bar.setSuggestions(['Graph my repo stars']);
  const host = window.document.getElementById('morph-host-root');
  const chip = host.shadowRoot.querySelector('.chips.examples .chip');
  chip.click();
  assert.equal(submitted, 'Graph my repo stars', 'clicking a suggestion submits its text');
});

test('closing the bar (hide / ×) invokes onHide so the target can be cleared', () => {
  const window = setup();
  let hidden = 0;
  window.Morph.bar.mount({ onSubmit() {}, onUndo() {}, onPick() {}, onHide() { hidden++; } });
  window.Morph.bar.show();
  const host = window.document.getElementById('morph-host-root');
  host.shadowRoot.querySelector('.x').click(); // the close cross
  assert.equal(hidden, 1, 'onHide fired when the bar closed');
});

test('the aim (⌖) button invokes the onPick handler', () => {
  const window = setup();
  let picked = 0;
  window.Morph.bar.mount({ onSubmit() {}, onUndo() {}, onPick() { picked++; } });
  const host = window.document.getElementById('morph-host-root');
  host.shadowRoot.querySelector('.aim').click();
  assert.equal(picked, 1, 'aim button triggers pick mode');
});

test('setTarget shows the targeting indicator (label via textContent); × calls onClear', () => {
  const window = setup();
  let cleared = 0;
  window.Morph.bar.mount({ onSubmit() {}, onUndo() {}, onPick() {} });
  window.Morph.bar.setTarget({ label: 'div.card “Hello”', onClear: () => { cleared++; } });
  const host = window.document.getElementById('morph-host-root');
  const target = host.shadowRoot.querySelector('.target');
  assert.ok(target.classList.contains('show'), 'indicator is shown');
  assert.ok(target.textContent.includes('div.card'), 'shows the element label');
  assert.ok(host.shadowRoot.querySelector('.aim').classList.contains('on'), 'aim button reflects active target');
  host.shadowRoot.querySelector('.target .tx').click();
  assert.equal(cleared, 1, 'clear button fires onClear');
  assert.equal(target.classList.contains('show'), false, 'indicator hidden after clear');
});
