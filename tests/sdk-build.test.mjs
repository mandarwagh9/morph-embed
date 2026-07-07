// The SDK bundle: one file, no chrome APIs required, boots on a plain page.
import test from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { buildSdk } from '../tools/build-sdk.mjs';

test('bundle builds and boots in a plain page (no chrome APIs)', async () => {
  const { bundlePath, esmPath } = await buildSdk();
  const code = readFileSync(bundlePath, 'utf8');

  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>',
    { url: 'https://vendor.example/', runScripts: 'outside-only' });
  dom.window.eval(code);

  assert.equal(typeof dom.window.Morph.init, 'function', 'window.Morph.init exists');
  assert.equal(typeof dom.window.MorphDSL.validateTransform, 'function', 'engine bundled');
  assert.equal(typeof dom.window.Morph.bar.mount, 'function', 'prompt bar bundled');
  assert.equal(typeof dom.window.Morph.extractContext, 'function', 'context extractor bundled');
  assert.equal(typeof dom.window.MorphQuery.runQuery, 'function', 'query engine bundled');

  // init on a cooperative page must not throw (and mounts the bar host)
  dom.window.Morph.init({ key: 'pk_x', sources: {}, actions: {} });
  assert.ok(dom.window.document.getElementById('morph-host-root'), 'bar host mounted');
  assert.equal(typeof dom.window.Morph.open, 'function', 'programmatic opener exposed');

  // ESM build exists and re-exports init
  const esm = readFileSync(esmPath, 'utf8');
  assert.ok(/export function init/.test(esm), 'esm exports init');
});

test('bundle is stamped with the sdk package version', async () => {
  const { bundlePath } = await buildSdk();
  const code = readFileSync(bundlePath, 'utf8');
  const pkg = JSON.parse(readFileSync(new URL('../sdk/package.json', import.meta.url), 'utf8'));
  assert.ok(code.startsWith('/*! Morph Embed SDK v' + pkg.version), 'banner with version');
});
