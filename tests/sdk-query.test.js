'use strict';
// The trusted query engine. The model describes a query; THIS code (never the
// model) filters/aggregates the vendor's records. Unknown fields are a hard
// error so a hallucinated field can't silently produce wrong numbers.
const test = require('node:test');
const assert = require('node:assert');
const { parseDuration, runQuery } = require('../sdk/src/query.js');

const SCHEMA = { name: 'string', stage: 'string', amount: 'number', closedAt: 'date' };
const NOW = Date.parse('2026-07-04T00:00:00Z');
const day = (n) => new Date(NOW - n * 86400000).toISOString();
const RECORDS = [
  { name: 'A', stage: 'lost', amount: 100, closedAt: day(3) },
  { name: 'B', stage: 'won', amount: 500, closedAt: day(5) },
  { name: 'C', stage: 'lost', amount: 250, closedAt: day(10) },
  { name: 'D', stage: 'lost', amount: 999, closedAt: day(40) }, // outside 15d
];

test('parseDuration handles m/h/d and rejects junk', () => {
  assert.equal(parseDuration('15d'), 15 * 86400000);
  assert.equal(parseDuration('24h'), 24 * 3600000);
  assert.equal(parseDuration('30m'), 30 * 60000);
  assert.equal(parseDuration('soon'), null);
  assert.equal(parseDuration(15), null);
});

test('sum of lost deals in the last 15 days (the flagship prompt)', () => {
  const rows = runQuery(RECORDS, {
    filter: { stage: 'lost' }, dateField: 'closedAt', since: '15d',
    aggregate: { fn: 'sum', field: 'amount' },
  }, SCHEMA, NOW);
  assert.deepEqual(rows, [{ label: 'sum amount', value: 350 }]);
});

test('groupBy yields one row per group', () => {
  const rows = runQuery(RECORDS, { groupBy: 'stage', aggregate: { fn: 'count' } }, SCHEMA, NOW);
  assert.deepEqual(rows.sort((a, b) => a.label.localeCompare(b.label)),
    [{ label: 'lost', value: 3 }, { label: 'won', value: 1 }]);
});

test('filter accepts arrays (IN) and count needs no field', () => {
  const rows = runQuery(RECORDS, { filter: { stage: ['won', 'lost'] }, aggregate: { fn: 'count' } }, SCHEMA, NOW);
  assert.deepEqual(rows, [{ label: 'count', value: 4 }]);
});

test('avg/min/max aggregate correctly', () => {
  const avg = runQuery(RECORDS, { filter: { stage: 'lost' }, aggregate: { fn: 'avg', field: 'amount' } }, SCHEMA, NOW);
  assert.ok(Math.abs(avg[0].value - (100 + 250 + 999) / 3) < 1e-9);
  const min = runQuery(RECORDS, { aggregate: { fn: 'min', field: 'amount' } }, SCHEMA, NOW);
  assert.equal(min[0].value, 100);
  const max = runQuery(RECORDS, { aggregate: { fn: 'max', field: 'amount' } }, SCHEMA, NOW);
  assert.equal(max[0].value, 999);
});

test('until bound works with absolute ISO dates', () => {
  const rows = runQuery(RECORDS, {
    dateField: 'closedAt', until: day(7), aggregate: { fn: 'count' },
  }, SCHEMA, NOW);
  // only C (10d ago) and D (40d ago) are on/before 7 days ago
  assert.deepEqual(rows, [{ label: 'count', value: 2 }]);
});

test('unknown fields are a hard error everywhere', () => {
  assert.throws(() => runQuery(RECORDS, { filter: { bogus: 1 }, aggregate: { fn: 'count' } }, SCHEMA, NOW), /unknown field: bogus/);
  assert.throws(() => runQuery(RECORDS, { groupBy: 'bogus', aggregate: { fn: 'count' } }, SCHEMA, NOW), /unknown field: bogus/);
  assert.throws(() => runQuery(RECORDS, { aggregate: { fn: 'sum', field: 'bogus' } }, SCHEMA, NOW), /unknown field: bogus/);
  assert.throws(() => runQuery(RECORDS, { dateField: 'bogus', since: '1d', aggregate: { fn: 'count' } }, SCHEMA, NOW), /unknown field: bogus/);
});

test('bad aggregate fn and non-object query are rejected', () => {
  assert.throws(() => runQuery(RECORDS, { aggregate: { fn: 'exec' } }, SCHEMA, NOW), /aggregate/);
  assert.throws(() => runQuery(RECORDS, null, SCHEMA, NOW), /query/);
  assert.throws(() => runQuery(RECORDS, {}, SCHEMA, NOW), /aggregate/); // v1: aggregate required
});

test('malformed record dates are excluded by a date range, not coerced', () => {
  const recs = RECORDS.concat([{ name: 'E', stage: 'lost', amount: 7, closedAt: 'not-a-date' }]);
  const rows = runQuery(recs, {
    filter: { stage: 'lost' }, dateField: 'closedAt', since: '15d',
    aggregate: { fn: 'sum', field: 'amount' },
  }, SCHEMA, NOW);
  assert.deepEqual(rows, [{ label: 'sum amount', value: 350 }]);
});

test('caps: output rows limited to 60', () => {
  const many = Array.from({ length: 200 }, (_, i) => ({ name: 'n' + i, stage: 's' + i, amount: 1, closedAt: day(1) }));
  const rows = runQuery(many, { groupBy: 'stage', aggregate: { fn: 'count' } }, SCHEMA, NOW);
  assert.equal(rows.length, 60);
});
