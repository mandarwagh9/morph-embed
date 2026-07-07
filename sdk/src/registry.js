/*
 * Morph SDK — vendor registry. Validates the vendor's init() config (throws
 * TypeError: vendors are developers, fail loud), exposes JSON-safe manifests
 * for the model, and is the ONLY path from a model-emitted op to vendor code:
 * data via resolveData (fetch + trusted query engine), behavior via
 * invokeAction (schema-checked args + confirm gate).
 * UMD: Node module in tests, browser global `MorphRegistry` in the SDK bundle.
 */
(function (global, factory) {
  const api = factory(
    typeof module !== 'undefined' && module.exports ? require('./query.js') : global.MorphQuery
  );
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.MorphRegistry = api;
})(typeof self !== 'undefined' ? self : this, function (Query) {
  'use strict';

  const NAME_RE = /^[a-zA-Z][\w-]{0,59}$/;
  const FIELD_TYPES = new Set(['string', 'number', 'date', 'boolean']);
  const ARG_TYPES = new Set(['string', 'number']);
  const MAX_ENTRIES = 20;
  const MAX_FIELDS = 40;
  const FETCH_TIMEOUT_MS = 10000;

  function checkSchema(schema, allowed, what, name) {
    if (!schema || typeof schema !== 'object') throw new TypeError('Morph: ' + what + ' "' + name + '" needs a schema object');
    const fields = Object.keys(schema);
    if (fields.length === 0 || fields.length > MAX_FIELDS) throw new TypeError('Morph: ' + what + ' "' + name + '" schema needs 1-' + MAX_FIELDS + ' fields');
    for (const f of fields) {
      if (!NAME_RE.test(f)) throw new TypeError('Morph: bad field name "' + f + '" in ' + what + ' "' + name + '"');
      if (!allowed.has(schema[f])) throw new TypeError('Morph: bad type "' + schema[f] + '" for field "' + f + '" in ' + what + ' "' + name + '"');
    }
  }

  function createRegistry(config) {
    config = config || {};
    const sources = {};
    const actions = {};

    const srcEntries = Object.keys(config.sources || {});
    const actEntries = Object.keys(config.actions || {});
    if (srcEntries.length > MAX_ENTRIES || actEntries.length > MAX_ENTRIES) {
      throw new TypeError('Morph: at most ' + MAX_ENTRIES + ' sources/actions');
    }
    for (const name of srcEntries) {
      const s = config.sources[name];
      if (!NAME_RE.test(name)) throw new TypeError('Morph: bad source name "' + name + '"');
      if (!s || typeof s.fetch !== 'function') throw new TypeError('Morph: source "' + name + '" needs a fetch function');
      checkSchema(s.schema, FIELD_TYPES, 'source', name);
      sources[name] = {
        fetch: s.fetch,
        schema: Object.assign({}, s.schema),
        description: typeof s.description === 'string' ? s.description.slice(0, 200) : '',
      };
    }
    for (const name of actEntries) {
      const a = config.actions[name];
      if (!NAME_RE.test(name)) throw new TypeError('Morph: bad action name "' + name + '"');
      if (!a || typeof a.run !== 'function') throw new TypeError('Morph: action "' + name + '" needs a run function');
      checkSchema(a.argsSchema, ARG_TYPES, 'action', name);
      actions[name] = {
        run: a.run,
        argsSchema: Object.assign({}, a.argsSchema),
        description: typeof a.description === 'string' ? a.description.slice(0, 200) : '',
        confirm: a.confirm !== false, // default true: safe unless the vendor opts out
      };
    }

    function manifests() {
      const out = { sources: {}, actions: {} };
      for (const n of Object.keys(sources)) out.sources[n] = { schema: sources[n].schema, description: sources[n].description };
      for (const n of Object.keys(actions)) out.actions[n] = { argsSchema: actions[n].argsSchema, description: actions[n].description, confirm: actions[n].confirm };
      return out;
    }

    function validateDataOp(op) {
      if (!op || typeof op.source !== 'string' || !Object.prototype.hasOwnProperty.call(sources, op.source)) {
        return { ok: false, reason: 'unknown source' };
      }
      if (!op.query || typeof op.query !== 'object' || Array.isArray(op.query)) {
        return { ok: false, reason: 'query must be an object' };
      }
      return { ok: true };
    }

    async function resolveData(op) {
      const v = validateDataOp(op);
      if (!v.ok) throw new Error('Morph: ' + v.reason);
      const src = sources[op.source];
      let timer;
      const records = await Promise.race([
        Promise.resolve(src.fetch(op.query)),
        new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(new Error('Morph: source "' + op.source + '" timed out')), FETCH_TIMEOUT_MS);
        }),
      ]).finally(() => clearTimeout(timer));
      return Query.runQuery(Array.isArray(records) ? records : [], op.query, src.schema);
    }

    async function invokeAction(name, args, confirmFn) {
      const a = Object.prototype.hasOwnProperty.call(actions, name) ? actions[name] : null;
      if (!a) throw new Error('Morph: unknown action "' + name + '"');
      args = args && typeof args === 'object' ? args : {};
      for (const k of Object.keys(args)) {
        if (!Object.prototype.hasOwnProperty.call(a.argsSchema, k)) throw new Error('Morph: unexpected arg "' + k + '"');
        if (typeof args[k] !== a.argsSchema[k]) throw new Error('Morph: arg "' + k + '" wrong type (want ' + a.argsSchema[k] + ')');
      }
      if (a.confirm) {
        const ok = await (typeof confirmFn === 'function' ? confirmFn(name, a.description) : false);
        if (!ok) throw new Error('Morph: action declined');
      }
      return a.run(args);
    }

    return {
      manifests, validateDataOp, resolveData, invokeAction,
      hasSources: () => Object.keys(sources).length > 0,
      hasActions: () => Object.keys(actions).length > 0,
    };
  }

  return { createRegistry };
});
