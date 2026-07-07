// Pure-helper tests for the ext-ux module (node --test, ESM to match tools/*.mjs).
// These cover logic that is decoupled from chrome/DOM. To avoid importing the
// browser-coupled UI modules (promptbar.js / popup.js) the small pure functions are
// duplicated here verbatim — they must stay in sync with their source of truth.
import test from 'node:test';
import assert from 'node:assert';

// --- mirror of promptbar.js updateRecentList (dedupe, most-recent-first, capped) ---
function updateRecentList(list, prompt, cap) {
  const max = cap || 6;
  const next = Array.isArray(list) ? list.slice() : [];
  const p = String(prompt == null ? '' : prompt).trim();
  if (!p) return next.slice(0, max);
  const out = [p];
  for (const item of next) {
    if (typeof item !== 'string') continue;
    const t = item.trim();
    if (!t) continue;
    if (t.toLowerCase() === p.toLowerCase()) continue;
    out.push(t);
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}

// --- mirror of popup.js normalizeImported (strict import validation/normalization) ---
function normalizeImported(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [origin, val] of Object.entries(raw)) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
    const o = typeof val.origin === 'string' ? val.origin : origin;
    if (typeof o !== 'string' || !o) continue;
    if (typeof val.prompt !== 'string') continue;
    if (!val.transform || typeof val.transform !== 'object') continue;
    out[o] = {
      origin: o,
      prompt: val.prompt,
      transform: val.transform,
      enabled: val.enabled === false ? false : true,
      stale: val.stale === true,
      createdAt: typeof val.createdAt === 'number' ? val.createdAt : Date.now(),
    };
  }
  return out;
}

test('updateRecentList puts the new prompt first', () => {
  assert.deepStrictEqual(updateRecentList(['a', 'b'], 'c'), ['c', 'a', 'b']);
});

test('updateRecentList dedupes case-insensitively', () => {
  assert.deepStrictEqual(updateRecentList(['Dark mode', 'b'], 'dark mode'), ['dark mode', 'b']);
});

test('updateRecentList caps the list', () => {
  const res = updateRecentList(['1', '2', '3', '4', '5', '6'], 'new', 6);
  assert.strictEqual(res.length, 6);
  assert.strictEqual(res[0], 'new');
  assert.strictEqual(res[5], '5');
});

test('updateRecentList ignores empty/whitespace prompt', () => {
  assert.deepStrictEqual(updateRecentList(['a'], '   '), ['a']);
  assert.deepStrictEqual(updateRecentList(['a'], ''), ['a']);
});

test('updateRecentList trims and skips non-strings in the list', () => {
  assert.deepStrictEqual(updateRecentList([' a ', 5, null, 'b'], 'x'), ['x', 'a', 'b']);
});

test('updateRecentList tolerates a non-array list', () => {
  assert.deepStrictEqual(updateRecentList(undefined, 'a'), ['a']);
  assert.deepStrictEqual(updateRecentList(null, 'a'), ['a']);
});

// --- mirror of promptbar.js updateRecentMap (PER-ORIGIN recents) ---
function updateRecentMap(map, origin, prompt, cap, maxOrigins) {
  const m = map && typeof map === 'object' && !Array.isArray(map) ? Object.assign({}, map) : {};
  const key = origin || '(unknown)';
  const list = updateRecentList(Array.isArray(m[key]) ? m[key] : [], prompt, cap);
  delete m[key];
  if (list.length) m[key] = list;
  const capN = maxOrigins || 60;
  const keys = Object.keys(m);
  if (keys.length > capN) for (const k of keys.slice(0, keys.length - capN)) delete m[k];
  return m;
}

test('updateRecentMap scopes prompts to their origin', () => {
  let m = {};
  m = updateRecentMap(m, 'https://mail.google.com', 'hide the sidebar');
  m = updateRecentMap(m, 'https://news.ycombinator.com', 'dark mode');
  assert.deepStrictEqual(m['https://mail.google.com'], ['hide the sidebar']);
  assert.deepStrictEqual(m['https://news.ycombinator.com'], ['dark mode']);
});

test("updateRecentMap never leaks one origin's prompts into another (the bug)", () => {
  let m = {};
  m = updateRecentMap(m, 'https://mail.google.com', 'a');
  m = updateRecentMap(m, 'https://mail.google.com', 'b');
  m = updateRecentMap(m, 'https://news.ycombinator.com', 'c');
  assert.deepStrictEqual(m['https://news.ycombinator.com'], ['c']);
  assert.ok(!m['https://news.ycombinator.com'].includes('a'));
  assert.ok(!m['https://news.ycombinator.com'].includes('b'));
});

test('updateRecentMap dedupes/caps within an origin', () => {
  let m = {};
  for (const p of ['1', '2', '3', '4', '5', '6', '7']) m = updateRecentMap(m, 'https://x.com', p, 6);
  assert.strictEqual(m['https://x.com'].length, 6);
  assert.strictEqual(m['https://x.com'][0], '7');
});

test('updateRecentMap bounds the number of origins (oldest dropped)', () => {
  let m = {};
  for (let i = 0; i < 5; i++) m = updateRecentMap(m, 'https://s' + i + '.com', 'p', 6, 3);
  assert.strictEqual(Object.keys(m).length, 3);
  assert.ok(m['https://s4.com']);
  assert.ok(!m['https://s0.com']);
});

test('updateRecentMap tolerates the legacy global-array value', () => {
  const m = updateRecentMap(['old', 'global'], 'https://x.com', 'new');
  assert.deepStrictEqual(m['https://x.com'], ['new']);
  assert.ok(!Array.isArray(m));
});

test('normalizeImported keeps a valid map and applies defaults', () => {
  const out = normalizeImported({
    'https://a.com': { origin: 'https://a.com', prompt: 'dark', transform: { ops: [] } },
  });
  assert.strictEqual(Object.keys(out).length, 1);
  const r = out['https://a.com'];
  assert.strictEqual(r.origin, 'https://a.com');
  assert.strictEqual(r.prompt, 'dark');
  assert.deepStrictEqual(r.transform, { ops: [] });
  assert.strictEqual(r.enabled, true);
  assert.strictEqual(r.stale, false);
  assert.strictEqual(typeof r.createdAt, 'number');
});

test('normalizeImported preserves enabled:false and stale:true', () => {
  const out = normalizeImported({
    'https://a.com': { prompt: 'x', transform: {}, enabled: false, stale: true },
  });
  assert.strictEqual(out['https://a.com'].enabled, false);
  assert.strictEqual(out['https://a.com'].stale, true);
  // origin falls back to the map key when absent
  assert.strictEqual(out['https://a.com'].origin, 'https://a.com');
});

test('normalizeImported drops malformed entries', () => {
  const out = normalizeImported({
    good: { origin: 'https://g.com', prompt: 'p', transform: {} },
    noPrompt: { origin: 'https://x.com', transform: {} },
    noTransform: { origin: 'https://y.com', prompt: 'p' },
    badTransform: { origin: 'https://z.com', prompt: 'p', transform: 'nope' },
    notObject: 42,
    nullVal: null,
    arrVal: [1, 2],
  });
  assert.deepStrictEqual(Object.keys(out), ['https://g.com']);
});

test('normalizeImported rejects non-object / array input', () => {
  assert.deepStrictEqual(normalizeImported(null), {});
  assert.deepStrictEqual(normalizeImported([1, 2, 3]), {});
  assert.deepStrictEqual(normalizeImported('str'), {});
});
