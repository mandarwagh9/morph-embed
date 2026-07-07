'use strict';
// Verifies app detection from hostnames (the trigger for "Connect <app>").
const test = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

function load() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://example.com/' });
  const store = {};
  global.window = dom.window;
  global.location = dom.window.location;
  global.chrome = {
    runtime: { lastError: null },
    storage: { local: {
      get: (k, cb) => cb({ [k]: store[k] }),
      set: (o, cb) => { Object.assign(store, o); cb && cb(); },
    } },
  };
  delete require.cache[require.resolve('../extension/src/connectors.js')];
  require('../extension/src/connectors.js');
  return dom.window.Morph.connectors;
}

test('detect maps known hosts to apps', () => {
  const C = load();
  assert.equal(C.detect('mail.google.com').id, 'gmail');
  assert.equal(C.detect('github.com').id, 'github');
  assert.equal(C.detect('www.github.com').id, 'github');
  assert.equal(C.detect('x.com').id, 'x');
  assert.equal(C.detect('twitter.com').id, 'x');
  assert.equal(C.detect('www.linkedin.com').id, 'linkedin');
  assert.equal(C.detect('calendar.google.com').id, 'gcal');
});

test('detect returns null for unknown / unrelated hosts', () => {
  const C = load();
  assert.equal(C.detect('example.com'), null);
  assert.equal(C.detect('news.ycombinator.com'), null);
  assert.equal(C.detect(''), null);
  // does not loosely match google.com just because an app is on a google subdomain
  assert.equal(C.detect('google.com'), null);
});

test('github is a public-data app; gmail routes through Composio', () => {
  const C = load();
  assert.equal(C.byId('github').publicData, true);
  // Composio apps carry no provider scopes/keys in the client (auth is server-side).
  const gmail = C.byId('gmail');
  assert.ok(gmail && gmail.name === 'Gmail');
  assert.equal(gmail.publicData, undefined);
  assert.equal(gmail.scopes, undefined);
});

test('connected state persists via storage', async () => {
  const C = load();
  assert.equal(await C.isConnected('gmail'), false);
  await C.setConnected('gmail', true);
  assert.equal(await C.isConnected('gmail'), true);
  assert.deepEqual(await C.listConnected(), ['gmail']);
  await C.setConnected('gmail', false);
  assert.equal(await C.isConnected('gmail'), false);
});

test('githubDataset builds typed records + a renderData dataKey hint, sorted by stars', () => {
  const C = load();
  const repos = [
    { name: 'a', stargazers_count: 5, forks_count: 1 },
    { name: 'b', stargazers_count: 30, forks_count: 4 },
    { name: 'c', stargazers_count: 10, forks_count: 0 },
  ];
  const r = C.githubDataset(repos, 'octocat');
  assert.equal(r.key, 'github');
  assert.deepEqual(r.dataset.fields, ['name', 'stars', 'forks']);
  assert.equal(r.dataset.records.length, 3);
  assert.equal(r.dataset.records[0].name, 'b', 'sorted by stars desc');
  assert.equal(r.dataset.records[0].stars, 30);
  assert.equal(typeof r.dataset.records[0].stars, 'number', 'stars is a real number');
  assert.ok(r.text.includes('dataKey:"github"'), 'text tells the model the dataKey');
  assert.ok(r.text.includes('total stars: 45'));
});

test('githubDataset returns null for empty / bad input', () => {
  const C = load();
  assert.equal(C.githubDataset([], 'x'), null);
  assert.equal(C.githubDataset(null, 'x'), null);
});

test('suggestionsFor: a GitHub profile suggests only the chart (model-only)', () => {
  const C = load();
  const s = C.suggestionsFor('github.com', '/octocat');
  assert.equal(s[0], 'Graph my repo stars', 'a model-powered chart, surfaced as a chip');
  assert.ok(!s.includes('Dark mode'), 'generic restyle is typed into the bar, not offered as a chip');
});

test('suggestionsFor: GitHub non-profile / reserved paths -> none', () => {
  const C = load();
  assert.deepEqual(C.suggestionsFor('github.com', '/settings'), []);
  assert.deepEqual(C.suggestionsFor('github.com', '/octocat/somerepo'), []);
});

test('suggestionsFor: generic sites -> none (no chips; the user just types into the bar)', () => {
  const C = load();
  assert.deepEqual(C.suggestionsFor('example.com', '/'), []);
});
