// SDK UI layer: launcher (discoverability), edits panel (control/history),
// undo toast (forgiveness). Grounded in the sprint research: launcher never
// auto-opens (Baymard), pulse fires once and honors prefers-reduced-motion
// (NN/g animation), toast is act-then-undo not confirm-first (NN/g undo).
import test from 'node:test';
import assert from 'node:assert';
import { JSDOM } from 'jsdom';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createUI } = require('../sdk/src/ui.js');

function page() {
  const dom = new JSDOM('<!doctype html><html><body><main>host page</main></body></html>', { url: 'https://crm.example/deals' });
  return dom.window;
}

function make(win, opts = {}) {
  const flags = {};
  return createUI(Object.assign({
    win,
    getFlag: (k) => flags[k],
    setFlag: (k, v) => { flags[k] = v; },
    reducedMotion: false,
  }, opts));
}

function shadow(win) {
  const host = win.document.getElementById('morph-sdk-ui');
  return host && host.shadowRoot;
}

test('mount renders a launcher button with an accessible label; nothing auto-opens', () => {
  const win = page();
  const ui = make(win);
  ui.mount({ onPrimary: () => {}, onPanel: () => {} });
  const root = shadow(win);
  const btn = root.querySelector('.morph-fab');
  assert.ok(btn, 'launcher exists');
  assert.equal(btn.getAttribute('role') || btn.tagName.toLowerCase(), 'button');
  assert.ok(btn.getAttribute('aria-label'));
  assert.equal(root.querySelector('.morph-panel.open'), null, 'panel closed on mount');
  assert.equal(root.querySelector('.morph-toast.show'), null, 'no toast on mount');
});

test('launcher click with zero edits goes straight to the primary action', () => {
  const win = page();
  const ui = make(win);
  let primary = 0;
  ui.mount({ onPrimary: () => { primary++; }, onPanel: () => {} });
  ui.setCount(0);
  shadow(win).querySelector('.morph-fab').dispatchEvent(new win.Event('click', { bubbles: true }));
  assert.equal(primary, 1);
});

test('launcher click with edits opens the mini-menu (2 options, Hick-capped)', () => {
  const win = page();
  const ui = make(win);
  let primary = 0, panel = 0;
  ui.mount({ onPrimary: () => { primary++; }, onPanel: () => { panel++; } });
  ui.setCount(2);
  const root = shadow(win);
  root.querySelector('.morph-fab').dispatchEvent(new win.Event('click', { bubbles: true }));
  const items = root.querySelectorAll('.morph-menu.open .morph-menu-item');
  assert.equal(items.length, 2);
  items[0].dispatchEvent(new win.Event('click', { bubbles: true })); // "Make a change"
  assert.equal(primary, 1);
  root.querySelector('.morph-fab').dispatchEvent(new win.Event('click', { bubbles: true }));
  root.querySelectorAll('.morph-menu.open .morph-menu-item')[1].dispatchEvent(new win.Event('click', { bubbles: true }));
  assert.equal(panel, 1);
});

test('badge shows the active edit count and hides at zero', () => {
  const win = page();
  const ui = make(win);
  ui.mount({ onPrimary: () => {}, onPanel: () => {} });
  const root = shadow(win);
  ui.setCount(3);
  assert.equal(root.querySelector('.morph-badge').textContent, '3');
  assert.ok(root.querySelector('.morph-badge').classList.contains('show'));
  ui.setCount(0);
  assert.equal(root.querySelector('.morph-badge').classList.contains('show'), false);
});

test('first-run pulse fires once (flag persisted) and never under reduced motion', () => {
  const win = page();
  const flags = {};
  const ui = createUI({ win, getFlag: (k) => flags[k], setFlag: (k, v) => { flags[k] = v; }, reducedMotion: false });
  ui.mount({ onPrimary: () => {}, onPanel: () => {} });
  assert.ok(shadow(win).querySelector('.morph-fab').classList.contains('pulse'), 'pulses on first run');
  // second mount in a fresh page with the SAME flags -> no pulse
  const win2 = page();
  const ui2 = createUI({ win: win2, getFlag: (k) => flags[k], setFlag: (k, v) => { flags[k] = v; }, reducedMotion: false });
  ui2.mount({ onPrimary: () => {}, onPanel: () => {} });
  assert.equal(shadow(win2).querySelector('.morph-fab').classList.contains('pulse'), false, 'no second pulse');
  // reduced motion -> never pulses even on first run
  const win3 = page();
  const ui3 = createUI({ win: win3, getFlag: () => undefined, setFlag: () => {}, reducedMotion: true });
  ui3.mount({ onPrimary: () => {}, onPanel: () => {} });
  assert.equal(shadow(win3).querySelector('.morph-fab').classList.contains('pulse'), false, 'reduced motion');
});

test('toast shows text + action, fires callback, and auto-hides after ttl', async () => {
  const win = page();
  const ui = make(win);
  ui.mount({ onPrimary: () => {}, onPanel: () => {} });
  const root = shadow(win);
  let undone = 0;
  ui.showToast({ text: 'Page updated', actionLabel: 'Undo', onAction: () => { undone++; }, ttlMs: 30 });
  assert.ok(root.querySelector('.morph-toast').classList.contains('show'));
  assert.ok(root.querySelector('.morph-toast .morph-toast-text').textContent.includes('Page updated'));
  root.querySelector('.morph-toast .morph-toast-action').dispatchEvent(new win.Event('click', { bubbles: true }));
  assert.equal(undone, 1);
  assert.equal(root.querySelector('.morph-toast').classList.contains('show'), false, 'hides after action');
  ui.showToast({ text: 'again', ttlMs: 20 });
  assert.ok(root.querySelector('.morph-toast').classList.contains('show'));
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(root.querySelector('.morph-toast').classList.contains('show'), false, 'auto-hides after ttl');
});

test('panel renders edits with toggle + delete + reset and fires handlers', () => {
  const win = page();
  const ui = make(win);
  const calls = [];
  ui.mount({ onPrimary: () => {}, onPanel: () => {} });
  ui.renderPanel([
    { id: 'e1', prompt: 'make it dark', ts: 1751900000000, enabled: true },
    { id: 'e2', prompt: 'hide the ads', ts: 1751900001000, enabled: false },
  ], {
    onToggle: (id, en) => calls.push(['toggle', id, en]),
    onDelete: (id) => calls.push(['delete', id]),
    onReset: () => calls.push(['reset']),
    onClose: () => calls.push(['close']),
  });
  ui.showPanel();
  const root = shadow(win);
  assert.ok(root.querySelector('.morph-panel').classList.contains('open'));
  const rows = root.querySelectorAll('.morph-edit-row');
  assert.equal(rows.length, 2);
  assert.ok(rows[0].textContent.includes('make it dark'));
  const toggle = rows[1].querySelector('.morph-edit-toggle');
  assert.equal(toggle.getAttribute('aria-checked'), 'false', 'disabled edit shows off');
  toggle.dispatchEvent(new win.Event('click', { bubbles: true }));
  rows[0].querySelector('.morph-edit-delete').dispatchEvent(new win.Event('click', { bubbles: true }));
  root.querySelector('.morph-panel-reset').dispatchEvent(new win.Event('click', { bubbles: true }));
  assert.deepEqual(calls[0], ['toggle', 'e2', true]);
  assert.deepEqual(calls[1], ['delete', 'e1']);
  assert.deepEqual(calls[2], ['reset']);
  ui.hidePanel();
  assert.equal(root.querySelector('.morph-panel').classList.contains('open'), false);
});

test('empty panel is a teaching surface, not a blank box', () => {
  const win = page();
  const ui = make(win);
  ui.mount({ onPrimary: () => {}, onPanel: () => {} });
  ui.renderPanel([], { onToggle: () => {}, onDelete: () => {}, onReset: () => {}, onClose: () => {} });
  ui.showPanel();
  const empty = shadow(win).querySelector('.morph-panel-empty');
  assert.ok(empty, 'empty state exists');
  assert.ok(empty.textContent.length > 20, 'says something useful');
});

test('Escape closes the panel; launcher position config is honored', () => {
  const win = page();
  const ui = make(win, { position: 'bottom-left' });
  ui.mount({ onPrimary: () => {}, onPanel: () => {} });
  ui.renderPanel([], { onToggle: () => {}, onDelete: () => {}, onReset: () => {}, onClose: () => {} });
  ui.showPanel();
  const root = shadow(win);
  assert.ok(root.querySelector('.morph-ui-root').classList.contains('pos-bottom-left'));
  win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(root.querySelector('.morph-panel').classList.contains('open'), false);
});

test('position:false mounts nothing (vendor opted out of the launcher)', () => {
  const win = page();
  const ui = make(win, { position: false });
  ui.mount({ onPrimary: () => {}, onPanel: () => {} });
  assert.equal(win.document.getElementById('morph-sdk-ui'), null);
  // API stays callable as no-ops
  ui.setCount(3);
  ui.showToast({ text: 'x', ttlMs: 10 });
});
