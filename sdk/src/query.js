/*
 * Morph SDK — trusted query engine.
 * The model emits a query DESCRIPTION; this module (trusted code) executes it
 * over records the vendor's own fetch returned, entirely client-side. Unknown
 * fields are hard errors: a hallucinated field must never yield silent zeros.
 * UMD: Node module in tests, browser global `MorphQuery` in the SDK bundle.
 */
(function (global, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.MorphQuery = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MAX_RECORDS = 10000;
  const MAX_ROWS = 60;
  const AGG_FNS = new Set(['sum', 'count', 'avg', 'min', 'max']);

  function parseDuration(s) {
    if (typeof s !== 'string') return null;
    const m = /^(\d{1,5})([mhd])$/.exec(s.trim());
    if (!m) return null;
    const n = Number(m[1]);
    return m[2] === 'm' ? n * 60000 : m[2] === 'h' ? n * 3600000 : n * 86400000;
  }

  function need(field, schema, what) {
    if (typeof field !== 'string' || !Object.prototype.hasOwnProperty.call(schema, field)) {
      throw new Error('unknown field: ' + field + (what ? ' (' + what + ')' : ''));
    }
  }

  function toTime(v) { const t = Date.parse(v); return Number.isFinite(t) ? t : null; }

  // A bound is either a relative duration ('15d': since = now - d, until = now + d)
  // or an absolute date string.
  function bound(query, key, nowMs) {
    const v = query[key];
    if (v == null) return null;
    const dur = parseDuration(v);
    if (dur != null) return key === 'since' ? nowMs - dur : nowMs + dur;
    return toTime(v);
  }

  function runQuery(records, query, schema, nowMs) {
    if (!Array.isArray(records)) throw new Error('records must be an array');
    if (!query || typeof query !== 'object') throw new Error('query must be an object');
    if (!schema || typeof schema !== 'object') throw new Error('schema must be an object');
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    let rows = records.slice(0, MAX_RECORDS);

    if (query.filter != null) {
      if (typeof query.filter !== 'object' || Array.isArray(query.filter)) throw new Error('filter must be an object');
      for (const f of Object.keys(query.filter)) {
        need(f, schema, 'filter');
        const want = query.filter[f];
        const set = Array.isArray(want) ? want.map(String) : [String(want)];
        rows = rows.filter((r) => r && set.includes(String(r[f])));
      }
    }

    if (query.since != null || query.until != null) {
      need(query.dateField, schema, 'dateField');
      const lo = bound(query, 'since', now);
      const hi = bound(query, 'until', now);
      rows = rows.filter((r) => {
        const t = r && toTime(r[query.dateField]);
        if (t == null) return false; // malformed date: excluded, never coerced
        if (lo != null && t < lo) return false;
        if (hi != null && t > hi) return false;
        return true;
      });
    }

    const agg = query.aggregate;
    if (!agg || typeof agg !== 'object' || !AGG_FNS.has(agg.fn)) {
      throw new Error('aggregate {fn} is required (sum|count|avg|min|max)');
    }
    if (agg.fn !== 'count') need(agg.field, schema, 'aggregate');

    function fold(list) {
      if (agg.fn === 'count') return list.length;
      const nums = list.map((r) => Number(r && r[agg.field])).filter(Number.isFinite);
      if (!nums.length) return 0;
      if (agg.fn === 'sum') return nums.reduce((a, b) => a + b, 0);
      if (agg.fn === 'avg') return nums.reduce((a, b) => a + b, 0) / nums.length;
      if (agg.fn === 'min') return Math.min.apply(null, nums);
      return Math.max.apply(null, nums);
    }

    let out;
    if (query.groupBy != null) {
      need(query.groupBy, schema, 'groupBy');
      const groups = new Map();
      for (const r of rows) {
        const k = String(r && r[query.groupBy]);
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(r);
      }
      out = Array.from(groups, (pair) => ({ label: pair[0], value: fold(pair[1]) }));
    } else {
      out = [{ label: (agg.fn + ' ' + (agg.field || '')).trim(), value: fold(rows) }];
    }

    const limit = Number.isFinite(query.limit) && query.limit > 0 ? Math.min(query.limit, MAX_ROWS) : MAX_ROWS;
    return out.slice(0, limit);
  }

  return { parseDuration, runQuery, MAX_ROWS };
});
