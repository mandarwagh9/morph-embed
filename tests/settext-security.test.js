'use strict';
// Regression guard: setText must not become an unsanitized injection channel.
// applyOp's setText writes el.textContent = op.text. If the selector resolves to
// a live <style>, that text IS the stylesheet -> arbitrary CSS injection that
// bypasses neutralizeCss (the boundary injectCSS is forced through). Same class
// of reparse/active-content trap for <script>/<title>/<textarea>. setText into
// any of those tags must be refused; normal elements must still update.
const test = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

const boot = new JSDOM('<!doctype html><html><body></body></html>');
global.DOMParser = boot.window.DOMParser;
const DSL = require('../shared/dsl.js');

test('setText into a live <style> does not inject CSS', () => {
  const doc = new JSDOM(
    '<!doctype html><html><head><style id="s">body{color:black}</style></head><body></body></html>'
  ).window.document;
  const payload = '@import url(https://evil.example/x.css); body{display:none}';
  const { transform } = DSL.validateTransform({ ops: [{ op: 'setText', selector: '#s', text: payload }] });
  DSL.applyTransform(transform, doc);
  const styleText = doc.getElementById('s').textContent;
  assert.ok(!styleText.includes('@import'), 'attacker CSS must not land in <style>');
  assert.equal(styleText, 'body{color:black}', 'original stylesheet must be untouched');
});

test('setText into script / title / textarea is refused', () => {
  const cases = [
    { tag: 'script', where: 'body' },
    { tag: 'title', where: 'head' },
    { tag: 'textarea', where: 'body' },
  ];
  for (const { tag, where } of cases) {
    const inner = `<${tag} id="t">orig</${tag}>`;
    const html = where === 'head'
      ? `<!doctype html><html><head>${inner}</head><body></body></html>`
      : `<!doctype html><html><head></head><body>${inner}</body></html>`;
    const doc = new JSDOM(html).window.document;
    const { transform } = DSL.validateTransform({ ops: [{ op: 'setText', selector: '#t', text: 'INJECTED' }] });
    DSL.applyTransform(transform, doc);
    assert.equal(doc.getElementById('t').textContent, 'orig', `${tag} text must be untouched`);
  }
});

test('setText into a normal element still works', () => {
  const doc = new JSDOM('<!doctype html><html><body><p id="t">old</p></body></html>').window.document;
  const { transform } = DSL.validateTransform({ ops: [{ op: 'setText', selector: '#t', text: 'new' }] });
  DSL.applyTransform(transform, doc);
  assert.equal(doc.getElementById('t').textContent, 'new', 'normal setText must still apply');
});
