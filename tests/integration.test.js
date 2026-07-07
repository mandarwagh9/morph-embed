'use strict';
// End-to-end pipeline test: a realistic model transform -> validate -> apply,
// asserting the resulting DOM is what a user would actually see. Also exercises
// the context extractor against a fixture page.
const test = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

const bootstrap = new JSDOM('<!doctype html><html><body></body></html>');
global.DOMParser = bootstrap.window.DOMParser;
const DSL = require('../shared/dsl.js');

const FIXTURE = `
  <header id="top"><nav class="nav"><a href="/">Home</a></nav></header>
  <main id="content">
    <article class="post">Real post 1</article>
    <article class="post promoted">Sponsored junk</article>
    <article class="post">Real post 2</article>
    <article class="post promoted">More sponsored junk</article>
  </main>
  <aside class="sidebar">ads</aside>
`;

test('declutter-style transform applies as expected to a feed page', () => {
  const dom = new JSDOM('<!doctype html><html><head></head><body>' + FIXTURE + '</body></html>');
  const doc = dom.window.document;

  // What the model would return for "hide sponsored posts, calm theme, remove sidebar,
  // and add a focus banner".
  const raw = {
    explanation: 'Hid sponsored posts and the sidebar, applied a calm theme, added a banner.',
    ops: [
      { op: 'hide', selector: '.promoted' },
      { op: 'remove', selector: '.sidebar' },
      { op: 'injectCSS', css: 'body{background:#faf9f6;font-family:Georgia,serif;line-height:1.7}' },
      { op: 'setStyle', selector: '#content', style: { 'max-width': '680px', margin: '0 auto' } },
      { op: 'addElement', html: '<div class="focus">Focus mode on</div>', target: '#content', position: 'before' },
      { op: 'doEvilThing', selector: '*' }, // unknown op -> dropped
    ],
  };

  const { ok, transform, skipped } = DSL.validateTransform(raw);
  assert.equal(ok, true);
  assert.equal(skipped.length, 1, 'unknown op dropped');
  assert.equal(skipped[0].op, 'doEvilThing');

  const handle = DSL.applyTransform(transform, doc, { groupId: 'morph-test' });
  assert.equal(handle.failed, 0, 'all valid ops applied cleanly');

  // promoted posts hidden, real posts untouched
  const promoted = Array.from(doc.querySelectorAll('.promoted'));
  promoted.forEach((p) => assert.equal(p.style.display, 'none'));
  assert.equal(doc.querySelectorAll('.post:not(.promoted)').length, 2);

  // sidebar removed
  assert.equal(doc.querySelector('.sidebar'), null);

  // theme + layout applied
  assert.equal(doc.querySelectorAll('style[data-morph-style]').length, 1);
  assert.match(doc.querySelector('#content').style.maxWidth, /680px/);

  // banner injected (sanitized) before content
  const banner = doc.querySelector('.focus');
  assert.ok(banner, 'banner present');
  assert.equal(banner.textContent, 'Focus mode on');

  // full undo restores everything
  DSL.undoTransform(handle);
  assert.ok(doc.querySelector('.sidebar'), 'sidebar back');
  assert.equal(doc.querySelector('.focus'), null, 'banner gone');
  assert.equal(doc.querySelectorAll('style[data-morph-style]').length, 0, 'styles gone');
  promoted.forEach((p) => assert.notEqual(p.style.display, 'none'));
});

test('hostile transform: benign ops apply, all attack payloads neutralized, undo clean', () => {
  const dom = new JSDOM('<!doctype html><html><head></head><body>' +
    '<main id="content"><a class="link" href="https://safe.example">orig</a></main>' +
    '</body></html>');
  const doc = dom.window.document;

  const raw = {
    explanation: 'Add a banner, theme it, and (attempt to) inject hostile content.',
    ops: [
      // benign: a banner the user actually wants
      { op: 'addElement', html: '<div class="banner">Reading mode</div>', target: '#content', position: 'prepend' },
      // hostile addElement: script + onerror + SVG-script all inside
      { op: 'addElement', html: '<p class="ok">visible</p><script>steal()</script>' +
        '<img src=x onerror=alert(1)><svg><script>alert(2)</script></svg>', target: '#content', position: 'append' },
      // hostile injectCSS: @import + comment-split expression + url(js)
      { op: 'injectCSS', css: '@import "evil.css"; a{width:expr/**/ession(alert(3));background:url(/**/javascript:alert(4))}' },
      // hostile setAttr: javascript: href value
      { op: 'setAttr', selector: '.link', name: 'href', value: 'javascript:alert(5)' },
      // hostile setStyle: expression()
      { op: 'setStyle', selector: '.link', style: { color: 'expression(alert(6))' } },
    ],
  };

  const { ok, transform } = DSL.validateTransform(raw);
  assert.equal(ok, true, 'transform validates (benign ops survive)');

  const handle = DSL.applyTransform(transform, doc, { groupId: 'morph-sec' });

  // Benign results are present.
  assert.ok(doc.querySelector('.banner'), 'banner added');
  assert.equal(doc.querySelector('.banner').textContent, 'Reading mode');
  assert.ok(doc.querySelector('.ok'), 'visible paragraph added');
  assert.equal(doc.querySelector('.ok').textContent, 'visible');
  assert.equal(doc.querySelectorAll('style[data-morph-style]').length, 1, 'theme style injected');

  // Aggregate the rendered surface and assert NO hostile token/handler survives.
  const styleNode = doc.querySelector('style[data-morph-style]');
  const surface = doc.querySelector('#content').innerHTML + '\n' + (styleNode ? styleNode.textContent : '');
  const stripped = surface.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/<script/i.test(surface), 'no script element');
  // steal() lived in a <script>; it must be gone entirely. (alert(...) may
  // survive only as an INERT argument inside a neutralized void(...) CSS token,
  // which never executes — the dangerous CSS construct itself is asserted gone
  // via the expression()/javascript: checks below.)
  assert.ok(!/steal\(/.test(surface), 'no script payloads');
  assert.ok(!/onerror/i.test(surface), 'no onerror handler');
  assert.ok(!/<svg/i.test(surface), 'no svg element');
  assert.ok(!/@import/i.test(stripped), 'no @import');
  assert.ok(!/expression\s*\(/i.test(stripped), 'no css expression');
  assert.ok(!/javascript:/i.test(stripped), 'no javascript: anywhere');

  // The link's href was not turned into a javascript: navigation.
  assert.ok(!/javascript:/i.test(doc.querySelector('.link').getAttribute('href') || ''), 'link href safe');
  // And its inline style carries no expression.
  assert.ok(!/expression\s*\(/i.test(doc.querySelector('.link').getAttribute('style') || ''), 'link style safe');

  // Full undo restores cleanly.
  DSL.undoTransform(handle);
  assert.equal(doc.querySelector('.banner'), null, 'banner removed');
  assert.equal(doc.querySelector('.ok'), null, 'injected paragraph removed');
  assert.equal(doc.querySelectorAll('style[data-morph-style]').length, 0, 'styles removed');
});

test('context extractor produces a compact snapshot with usable selectors', () => {
  const dom = new JSDOM('<!doctype html><html><head></head><body>' + FIXTURE + '</body></html>');
  // load context.js in a window-like scope
  const sandboxWindow = dom.window;
  global.window = sandboxWindow;
  global.document = sandboxWindow.document;
  // getComputedStyle exists on jsdom window
  delete require.cache[require.resolve('../extension/src/context.js')];
  require('../extension/src/context.js');
  const snapshot = sandboxWindow.Morph.extractContext();
  assert.match(snapshot, /header#top/, 'includes header selector');
  assert.match(snapshot, /article\.post/, 'includes article class selector');
  assert.match(snapshot, /Sponsored junk|Real post/, 'includes text preview');
  assert.ok(snapshot.length < 55000, 'snapshot is bounded');
  // cleanup globals
  delete global.window; delete global.document;
});
