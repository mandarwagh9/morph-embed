// The Mac bug: Option+M types 'µ', so matching on e.key never fires on macOS.
// matchesTrigger matches the PHYSICAL key (e.code) with exact modifier state.
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { matchesTrigger, isTypingTarget } = require('../sdk/src/embed.js');

function ev(overrides) {
  return Object.assign({ key: 'm', code: 'KeyM', altKey: false, ctrlKey: false, shiftKey: false, metaKey: false, isComposing: false }, overrides);
}

test('alt+m fires on Windows/Linux (key = "m")', () => {
  assert.equal(matchesTrigger(ev({ altKey: true, key: 'm', code: 'KeyM' }), 'alt+m'), true);
});

test('alt+m fires on macOS where Option+M types "µ"', () => {
  assert.equal(matchesTrigger(ev({ altKey: true, key: 'µ', code: 'KeyM' }), 'alt+m'), true);
});

test('does not fire without the modifier, or with extra modifiers (AltGr = ctrl+alt)', () => {
  assert.equal(matchesTrigger(ev({ altKey: false }), 'alt+m'), false);
  assert.equal(matchesTrigger(ev({ altKey: true, ctrlKey: true }), 'alt+m'), false); // AltGr typing
  assert.equal(matchesTrigger(ev({ altKey: true, metaKey: true }), 'alt+m'), false);
});

test('does not fire for a different physical key', () => {
  assert.equal(matchesTrigger(ev({ altKey: true, key: 'n', code: 'KeyN' }), 'alt+m'), false);
});

test('never fires mid-IME-composition (isComposing OR legacy keyCode 229)', () => {
  assert.equal(matchesTrigger(ev({ altKey: true, isComposing: true }), 'alt+m'), false);
  assert.equal(matchesTrigger(ev({ altKey: true, keyCode: 229 }), 'alt+m'), false);
});

test('isTypingTarget guards inputs/textareas/selects/contenteditable via composedPath', () => {
  const input = { tagName: 'INPUT' };
  const div = { tagName: 'DIV', isContentEditable: false };
  const editable = { tagName: 'DIV', isContentEditable: true };
  assert.equal(isTypingTarget({ target: input }), true);
  assert.equal(isTypingTarget({ target: { tagName: 'TEXTAREA' } }), true);
  assert.equal(isTypingTarget({ target: { tagName: 'SELECT' } }), true);
  assert.equal(isTypingTarget({ target: editable }), true);
  assert.equal(isTypingTarget({ target: div }), false);
  // shadow-DOM retargeting: composedPath()[0] (the real input) wins over target (the host)
  assert.equal(isTypingTarget({ target: div, composedPath: () => [input, div] }), true);
  assert.equal(isTypingTarget(null), false);
});

test('other modifier spellings: ctrl+shift+k, cmd+k', () => {
  assert.equal(matchesTrigger(ev({ ctrlKey: true, shiftKey: true, key: 'K', code: 'KeyK' }), 'ctrl+shift+k'), true);
  assert.equal(matchesTrigger(ev({ metaKey: true, key: 'k', code: 'KeyK' }), 'cmd+k'), true);
  assert.equal(matchesTrigger(ev({ metaKey: true, key: 'k', code: 'KeyK' }), 'meta+k'), true);
});

test('falls back to e.key when e.code is missing (old browsers/synthetic events)', () => {
  assert.equal(matchesTrigger(ev({ altKey: true, key: 'm', code: undefined }), 'alt+m'), true);
});

test('digits and garbage triggers', () => {
  assert.equal(matchesTrigger(ev({ altKey: true, key: '1', code: 'Digit1' }), 'alt+1'), true);
  assert.equal(matchesTrigger(ev({}), ''), false);
  assert.equal(matchesTrigger(null, 'alt+m'), false);
  assert.equal(matchesTrigger(ev({}), null), false);
});
