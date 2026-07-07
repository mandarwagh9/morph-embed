// Coverage for connectors.js pure helpers (detect / suggestionsFor / githubDataset),
// loaded into a jsdom window like context/early tests. These feed the model context
// and the trusted renderData chart, but were untested. The last test is red-first:
// the reported "total stars" must count ALL repos, not just the charted top 60.
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const CONN_PATH = require.resolve('../extension/src/connectors.js');

function load() {
  const dom = new JSDOM('<!doctype html>', { url: 'https://e.com/' });
  global.window = dom.window;
  global.document = dom.window.document;
  delete require.cache[CONN_PATH];
  require(CONN_PATH);
  return dom.window.Morph.connectors;
}

test('detect: maps known hosts to apps, unknown -> null', () => {
  const c = load();
  assert.equal(c.detect('mail.google.com').id, 'gmail');
  assert.equal(c.detect('www.youtube.com').id, 'youtube');
  assert.equal(c.detect('x.com').id, 'x');
  assert.equal(c.detect('twitter.com').id, 'x');
  assert.equal(c.detect('github.com').id, 'github');
  assert.equal(c.detect('sub.notion.so').id, 'notion');
  assert.equal(c.detect('example.com'), null);
  assert.equal(c.detect(''), null);
});

test('detect: does not false-positive on lookalike / suffix hosts', () => {
  const c = load();
  assert.equal(c.detect('fix.com'), null);                  // not x.com (x preceded by a letter)
  assert.equal(c.detect('notgithub.com'), null);            // not github.com
  assert.equal(c.detect('mail.google.com.evil.com'), null); // suffix-anchored, no match
});

test('suggestionsFor: github profile root -> chip; reserved / non-root / non-github -> none', () => {
  const c = load();
  assert.deepEqual(c.suggestionsFor('github.com', '/octocat'), ['Graph my repo stars']);
  assert.deepEqual(c.suggestionsFor('github.com', '/octocat/'), ['Graph my repo stars']);
  assert.deepEqual(c.suggestionsFor('github.com', '/octocat/repo'), []); // not a profile root
  assert.deepEqual(c.suggestionsFor('github.com', '/settings'), []);     // reserved
  assert.deepEqual(c.suggestionsFor('mail.google.com', '/x'), []);       // non-github
});

test('suggestionsFor: skips GitHub reserved/system paths (not profiles)', () => {
  const c = load();
  for (const p of ['/explore', '/features', '/pricing', '/sponsors', '/topics', '/new', '/issues', '/dashboard']) {
    assert.deepEqual(c.suggestionsFor('github.com', p), [], 'should not suggest on ' + p);
  }
  // a real-looking username still gets the chip
  assert.deepEqual(c.suggestionsFor('github.com', '/torvalds'), ['Graph my repo stars']);
});

test('githubDataset: typed, star-sorted, forks default 0', () => {
  const c = load();
  const repos = [
    { name: 'a', stargazers_count: 3, forks_count: 1 },
    { name: 'b', stargazers_count: 10, forks_count: 2 },
    { name: 'c', stargazers_count: 7 }, // missing forks_count
  ];
  const ds = c.githubDataset(repos, 'me');
  assert.equal(ds.key, 'github');
  assert.deepEqual(ds.dataset.fields, ['name', 'stars', 'forks']);
  assert.equal(ds.dataset.records[0].name, 'b'); // highest stars first
  assert.equal(ds.dataset.records[0].stars, 10);
  assert.equal(typeof ds.dataset.records[0].stars, 'number');
  assert.equal(ds.dataset.records[1].name, 'c');
  assert.equal(ds.dataset.records[1].forks, 0); // missing forks_count -> 0
});

test('githubDataset: empty / non-array -> null', () => {
  const c = load();
  assert.equal(c.githubDataset([], 'me'), null);
  assert.equal(c.githubDataset(null, 'me'), null);
});

test('githubDataset: total stars counts ALL repos, not just the charted top 60', () => {
  const c = load();
  const repos = [];
  for (let i = 0; i < 65; i++) repos.push({ name: 'r' + i, stargazers_count: 1, forks_count: 0 });
  const ds = c.githubDataset(repos, 'me');
  assert.equal(ds.dataset.records.length, 60); // chart is still capped at 60
  assert.ok(/total stars: 65\b/.test(ds.text), 'total must be honest, got: ' + ds.text);
});
