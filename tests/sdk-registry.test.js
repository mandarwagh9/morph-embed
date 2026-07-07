'use strict';
// The registry is the SDK's gatekeeper: only vendor-registered sources/actions
// exist, manifests strip functions, args are schema-checked, confirm gates hold.
const test = require('node:test');
const assert = require('node:assert');
const { createRegistry } = require('../sdk/src/registry.js');

const SCHEMA = { name: 'string', stage: 'string', amount: 'number', closedAt: 'date' };
const RECORDS = [
  { name: 'A', stage: 'lost', amount: 100, closedAt: '2026-07-01T00:00:00Z' },
  { name: 'B', stage: 'won', amount: 500, closedAt: '2026-07-02T00:00:00Z' },
];
function goodConfig(extra) {
  return Object.assign({
    sources: { deals: { fetch: async () => RECORDS, schema: SCHEMA, description: 'CRM deals' } },
    actions: { createTask: { run: async (args) => ({ made: args }), argsSchema: { note: 'string' }, description: 'Create a task', confirm: true } },
  }, extra || {});
}

test('invalid vendor config throws TypeError at init', () => {
  assert.throws(() => createRegistry({ sources: { deals: { schema: SCHEMA } } }), TypeError); // no fetch
  assert.throws(() => createRegistry({ sources: { deals: { fetch: 1, schema: SCHEMA } } }), TypeError); // fetch not fn
  assert.throws(() => createRegistry({ sources: { deals: { fetch: async () => [], schema: { x: 'blob' } } } }), TypeError); // bad type
  assert.throws(() => createRegistry({ actions: { go: { run: async () => {} } } }), TypeError); // no argsSchema
  assert.throws(() => createRegistry({ sources: { 'bad name!': { fetch: async () => [], schema: SCHEMA } } }), TypeError); // bad name
  assert.doesNotThrow(() => createRegistry(goodConfig()));
  assert.doesNotThrow(() => createRegistry({}));
});

test('manifests are JSON-safe and carry no functions', () => {
  const m = createRegistry(goodConfig()).manifests();
  assert.deepEqual(m.sources.deals, { schema: SCHEMA, description: 'CRM deals' });
  assert.deepEqual(m.actions.createTask, { argsSchema: { note: 'string' }, description: 'Create a task', confirm: true });
  assert.ok(!JSON.stringify(m).includes('function'));
});

test('actions default to confirm:true unless the vendor opts out', () => {
  const reg = createRegistry({ actions: { go: { run: async () => {}, argsSchema: { a: 'string' } } } });
  assert.equal(reg.manifests().actions.go.confirm, true);
  const reg2 = createRegistry({ actions: { go: { run: async () => {}, argsSchema: { a: 'string' }, confirm: false } } });
  assert.equal(reg2.manifests().actions.go.confirm, false);
});

test('validateDataOp: unknown source / bad query shape rejected', () => {
  const reg = createRegistry(goodConfig());
  assert.equal(reg.validateDataOp({ source: 'deals', query: { aggregate: { fn: 'count' } } }).ok, true);
  assert.equal(reg.validateDataOp({ source: 'nope', query: {} }).ok, false);
  assert.equal(reg.validateDataOp({ source: 'deals', query: 'DROP' }).ok, false);
});

test('resolveData runs vendor fetch then the trusted query engine', async () => {
  const reg = createRegistry(goodConfig());
  const rows = await reg.resolveData({ source: 'deals', query: { filter: { stage: 'lost' }, aggregate: { fn: 'sum', field: 'amount' } } });
  assert.deepEqual(rows, [{ label: 'sum amount', value: 100 }]);
});

test('resolveData rejects when the vendor fetch rejects (caller shows placeholder)', async () => {
  const reg = createRegistry({ sources: { deals: { fetch: async () => { throw new Error('api down'); }, schema: SCHEMA } } });
  await assert.rejects(reg.resolveData({ source: 'deals', query: { aggregate: { fn: 'count' } } }), /api down/);
});

test('resolveData tolerates a non-array fetch result (treated as empty)', async () => {
  const reg = createRegistry({ sources: { deals: { fetch: async () => ({ nope: 1 }), schema: SCHEMA } } });
  const rows = await reg.resolveData({ source: 'deals', query: { aggregate: { fn: 'count' } } });
  assert.deepEqual(rows, [{ label: 'count', value: 0 }]);
});

test('invokeAction: schema-checked args, confirm gate, unknown action', async () => {
  const calls = [];
  const reg = createRegistry({ actions: { createTask: {
    run: async (a) => { calls.push(a); return 'ok'; },
    argsSchema: { note: 'string', n: 'number' }, confirm: true,
  } } });
  // confirm accepted -> runs
  assert.equal(await reg.invokeAction('createTask', { note: 'hi' }, async () => true), 'ok');
  assert.deepEqual(calls, [{ note: 'hi' }]);
  // confirm declined -> never runs
  await assert.rejects(reg.invokeAction('createTask', { note: 'x' }, async () => false), /declined/);
  assert.equal(calls.length, 1);
  // extra key -> rejected before run
  await assert.rejects(reg.invokeAction('createTask', { note: 'x', evil: '1' }, async () => true), /unexpected arg/);
  // wrong type -> rejected
  await assert.rejects(reg.invokeAction('createTask', { note: 42 }, async () => true), /type/);
  // unknown action
  await assert.rejects(reg.invokeAction('nuke', {}, async () => true), /unknown action/);
});

test('confirm-gated action with NO confirmFn never runs', async () => {
  const calls = [];
  const reg = createRegistry({ actions: { go: { run: async () => calls.push(1), argsSchema: { a: 'string' }, confirm: true } } });
  await assert.rejects(reg.invokeAction('go', {}, undefined), /declined/);
  assert.equal(calls.length, 0);
});
