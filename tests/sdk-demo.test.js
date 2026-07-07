'use strict';
// Demo CRM seed: deterministic (the public demo must be reproducible), typed
// per the schema the demo registers, and accepted by the real registry.
const test = require('node:test');
const assert = require('node:assert');
const { DEALS, SCHEMA, BASE_DATE } = require('../sdk/demo-crm/seed.js');
const { createRegistry } = require('../sdk/src/registry.js');
const { runQuery } = require('../sdk/src/query.js');

test('seed: 30 deals, all fields typed per schema, dates parseable', () => {
  assert.equal(DEALS.length, 30);
  for (const d of DEALS) {
    assert.equal(typeof d.name, 'string');
    assert.ok(['won', 'lost', 'open'].includes(d.stage), d.stage);
    assert.equal(typeof d.amount, 'number');
    assert.equal(typeof d.owner, 'string');
    assert.ok(Number.isFinite(Date.parse(d.closedAt)), d.closedAt);
  }
});

test('seed is deterministic across loads', () => {
  delete require.cache[require.resolve('../sdk/demo-crm/seed.js')];
  const again = require('../sdk/demo-crm/seed.js');
  assert.deepEqual(again.DEALS, DEALS);
});

test('the flagship query returns a non-zero loss over the seeded 15 days', () => {
  // Anchor "now" to the seed's fixed base date so this never rots.
  const rows = runQuery(DEALS, {
    filter: { stage: 'lost' }, dateField: 'closedAt', since: '15d',
    aggregate: { fn: 'sum', field: 'amount' },
  }, SCHEMA, Date.parse(BASE_DATE));
  assert.equal(rows.length, 1);
  assert.ok(rows[0].value > 0, 'demo must have lost deals in the last 15 days');
});

test('the registry accepts the demo config shape', () => {
  assert.doesNotThrow(() => createRegistry({
    sources: { deals: { fetch: async () => DEALS, schema: SCHEMA, description: 'All CRM deals (stage: won|lost|open)' } },
    actions: { createTask: { run: async () => 'created', argsSchema: { note: 'string' }, description: 'Add a task to the Tasks panel', confirm: true } },
  }));
});

test('demo page boots: table renders, Morph bar mounts, no throw', async () => {
  const { JSDOM } = require('jsdom');
  const { readFileSync } = require('node:fs');
  const { buildSdk } = await import('../tools/build-sdk.mjs');
  const { bundlePath } = await buildSdk();

  const html = readFileSync('sdk/demo-crm/index.html', 'utf8')
    .replace(/<script[^>]*><\/script>/g, ''); // scripts eval'd manually below
  const dom = new JSDOM(html, { url: 'https://demo.example/sdk/demo-crm/', runScripts: 'outside-only' });
  dom.window.eval(readFileSync('sdk/demo-crm/seed.js', 'utf8'));
  dom.window.eval(readFileSync(bundlePath, 'utf8'));
  dom.window.eval(readFileSync('sdk/demo-crm/app.js', 'utf8'));

  assert.equal(dom.window.document.querySelectorAll('#deals tbody tr').length, 30, 'all deals rendered');
  assert.ok(dom.window.document.getElementById('morph-host-root'), 'Morph bar mounted');
  assert.equal(typeof dom.window.MorphDemoApp.addTask, 'function');
  dom.window.MorphDemoApp.addTask('test task');
  assert.equal(dom.window.document.querySelectorAll('#taskList li').length, 1);
});
