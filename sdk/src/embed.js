/*
 * Morph SDK — embed entry. Wires the engine (MorphDSL), the vendor registry,
 * the recipe store, and the prompt bar into the host page.
 *
 * createEmbed(deps) is pure wiring with every dependency injected (tests use
 * it directly with a stubbed backend). The browser block at the bottom builds
 * the real deps and exposes window.Morph.init(config) for vendors.
 *
 * Security invariants enforced here:
 *  - only source ops that pass registry.validateDataOp survive to apply;
 *  - rows are resolved by TRUSTED code (registry -> query engine) and the
 *    vendor's records never leave the page (only manifests go to the backend);
 *  - action buttons route through registry.invokeAction (schema + confirm).
 */
(function (global, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.MorphEmbed = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT_BACKEND = 'https://morph-api-234584917638.us-central1.run.app';

  // Hotkey matching on the PHYSICAL key (e.code), not the produced character:
  // on macOS Option acts as a character modifier (Option+M types 'µ'), so an
  // e.key comparison never fires there. Modifier state must match EXACTLY —
  // that also keeps AltGr (reported as ctrl+alt on Windows) from triggering
  // an alt-only shortcut while someone types accented characters.
  function matchesTrigger(e, trigger) {
    if (!e || typeof trigger !== 'string' || !trigger) return false;
    // IME guard: isComposing can be false on the first/last composition
    // keystroke while keyCode is still the spec-mandated 229 — check both.
    if (e.isComposing || e.keyCode === 229) return false;
    const parts = trigger.toLowerCase().split('+').map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return false;
    const key = parts[parts.length - 1];
    const mods = new Set(parts.slice(0, -1));
    const want = {
      alt: mods.has('alt') || mods.has('option'),
      ctrl: mods.has('ctrl') || mods.has('control'),
      shift: mods.has('shift'),
      meta: mods.has('meta') || mods.has('cmd') || mods.has('command'),
    };
    if (!!e.altKey !== want.alt || !!e.ctrlKey !== want.ctrl ||
        !!e.shiftKey !== want.shift || !!e.metaKey !== want.meta) return false;
    if (typeof e.code === 'string' && e.code) {
      if (/^[a-z]$/.test(key)) return e.code === 'Key' + key.toUpperCase();
      if (/^[0-9]$/.test(key)) return e.code === 'Digit' + key;
    }
    return typeof e.key === 'string' && e.key.toLowerCase() === key;
  }

  // Don't hijack keys while the user is typing in the host app (Mousetrap /
  // github-hotkey convention). composedPath()[0] sees the REAL target even
  // when the event comes from inside a shadow root (retargeting would
  // otherwise hide the input element from us).
  function isTypingTarget(e) {
    let t = e && e.target;
    try { if (e && typeof e.composedPath === 'function') t = e.composedPath()[0] || t; } catch (_) { /* keep target */ }
    if (!t) return false;
    const tag = String(t.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable === true;
  }

  // Wait narration (NN/g response-time bands: acknowledge <100ms, actively
  // manage the 2-10s AI band; a moving/staged indicator triples patience).
  const STAGE_MESSAGES = [
    'Reading this page…',
    'Designing your change…',
    'Still working — bigger changes can take a few seconds…',
  ];
  const STAGE_DELAYS = [1500, 6000];

  function createEmbed(deps) {
    const config = (deps && deps.config) || {};
    const win = deps.win;
    const DSL = deps.DSL;
    const registry = deps.registry;
    const store = deps.store;
    const bar = deps.bar;
    const ui = deps.ui || null;
    const picker = deps.picker || null;
    const extractContext = deps.extractContext;
    const fetchFn = deps.fetchFn;
    const stageDelays = deps.stageDelays || STAGE_DELAYS;
    // Merge enabled edits into one transform (storage exports the canonical
    // deduping composer; the fallback keeps createEmbed usable without it).
    const compose = deps.compose || function (edits) {
      const on = (edits || []).filter((e) => e && e.enabled !== false && e.transform);
      if (!on.length) return null;
      return on.slice(1).reduce((m, e) => DSL.mergeTransforms(m, e.transform), on[0].transform);
    };

    let backend = DEFAULT_BACKEND;
    let currentHandle = null;   // live undo handle for everything applied this session
    let activeTransform = null; // merged transform applied this session

    function pathKey() {
      try { return win.location.pathname || '/'; } catch (_) { return '/'; }
    }

    async function refreshCount() {
      if (!ui) return;
      try {
        const edits = await store.listEdits(pathKey());
        ui.setCount(edits.filter((e) => e.enabled !== false).length);
      } catch (_) { /* badge is best-effort */ }
    }

    // Signal events: strictly fail-open, fire-and-forget. keepalive:true so a
    // keep followed by navigation still lands. fps come from the backend's
    // transform response and ride the stored edit records.
    function sendSignals(kind, fps) {
      const list = Array.isArray(fps) ? fps.slice(0, 8) : [];
      if (!list.length) return;
      try {
        fetchFn(backend + '/api/embed/event', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Morph-Key': config.key },
          body: JSON.stringify({ kind, fps: list }),
          keepalive: true,
        }).catch(() => {});
      } catch (_) { /* signals must never break the host page */ }
    }

    function init() {
      if (typeof config.key !== 'string' || !config.key) {
        throw new TypeError('Morph: init requires a publishable key (config.key)');
      }
      backend = (typeof config.backend === 'string' && config.backend)
        ? config.backend.replace(/\/$/, '') : DEFAULT_BACKEND;
      // onPick only when a picker exists — the bar hides the ⌖ button when
      // no handler is passed, so users never see a dead control.
      const handlers = { onSubmit, onUndo, onHide };
      if (picker) handlers.onPick = onPick;
      bar.mount(handlers);
      return api;
    }

    // ---- element targeting (mirrors extension/src/content.js) --------------
    let activeTarget = null; // { selector, label } while the user has a pick

    function escapeHtml(s) {
      return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
    function outlineTarget(el) {
      try {
        if (!win.document.getElementById('morph-sdk-target-style')) {
          const st = win.document.createElement('style');
          st.id = 'morph-sdk-target-style';
          st.textContent = '[data-morph-targeted="1"]{outline:2px solid #4c8dff !important;outline-offset:2px !important;}';
          win.document.documentElement.appendChild(st);
        }
        el.setAttribute('data-morph-targeted', '1');
      } catch (_) { /* cosmetic only */ }
    }
    function clearTargetState() {
      activeTarget = null;
      try {
        const el = win.document.querySelector('[data-morph-targeted="1"]');
        if (el) el.removeAttribute('data-morph-targeted');
      } catch (_) { /* noop */ }
      try { bar.clearTarget(); } catch (_) { /* bar optional */ }
    }
    function targetHtml() {
      try {
        const el = activeTarget && win.document.querySelector(activeTarget.selector);
        return el ? String(el.outerHTML).slice(0, 4000) : '';
      } catch (_) { return ''; }
    }
    function onPick() {
      if (!picker || !picker.start) return;
      try { bar.setStatus('Click any element on the page to target it — Esc to cancel.', ''); } catch (_) { /* noop */ }
      picker.start((el) => {
        try {
          const selector = picker.selectorFor(el, win.document);
          if (!selector) { bar.setStatus('Couldn’t target that element — try another.', 'err'); return; }
          activeTarget = { selector, label: picker.describe(el) };
          outlineTarget(el);
          bar.setTarget({ label: activeTarget.label, onClear: clearTargetState });
          bar.setStatus('Targeting <b>' + escapeHtml(activeTarget.label) + '</b>. Now type how to change it.', 'ok');
          if (bar.focusInput) bar.focusInput();
        } catch (_) { /* never break the page */ }
      }, () => {
        try { bar.aimActive(false); bar.setStatus('Pick cancelled.', ''); } catch (_) { /* noop */ }
      });
    }
    // Closing the bar ends targeting: cancel any in-progress pick, drop the chip.
    function onHide() {
      try { if (picker && picker.stop) picker.stop(); } catch (_) { /* noop */ }
      clearTargetState();
    }

    // Confirm gate for actions. window.confirm is trusted browser chrome the
    // page can't spoof; a bar-styled dialog can replace it later.
    function confirmFn(name, description) {
      try {
        return win.confirm('Morph: run action "' + name + '"?' + (description ? '\n' + description : ''));
      } catch (_) { return false; }
    }

    function onAction(name, args) {
      return registry.invokeAction(name, args, confirmFn).then(
        () => { try { bar.setStatus('✓ Action "' + name + '" done.', 'ok'); } catch (_) { /* bar gone */ } },
        (e) => {
          const msg = String((e && e.message) || e);
          try { bar.setStatus(/declined/.test(msg) ? 'Action cancelled.' : 'Action failed: ' + escapeHtml(msg), /declined/.test(msg) ? '' : 'err'); } catch (_) { /* bar gone */ }
        }
      );
    }

    // Keep only source-form renderData ops the registry recognizes.
    function dropUnknownSourceOps(transform) {
      const ops = transform.ops.filter((op) => {
        if (op.op !== 'renderData' || op.source === undefined) return true;
        return registry.validateDataOp(op).ok;
      });
      return Object.assign({}, transform, { ops });
    }

    // Resolve rows for every (registry-valid) source op. Failures drop that op
    // so one dead source never blocks the rest of the reshape.
    async function resolveAllData(transform) {
      const data = {};
      const sourceOps = transform.ops.filter((op) => op.op === 'renderData' && op.source !== undefined);
      const results = await Promise.allSettled(sourceOps.map(async (op) => {
        data[op.source] = await registry.resolveData(op);
      }));
      const failedSources = new Set();
      results.forEach((r, i) => { if (r.status === 'rejected') failedSources.add(sourceOps[i].source); });
      const ops = transform.ops.filter((op) =>
        !(op.op === 'renderData' && op.source !== undefined && failedSources.has(op.source) && !Array.isArray(data[op.source])));
      return { transform: Object.assign({}, transform, { ops }), data, failedCount: failedSources.size };
    }

    // Replace whatever this session applied with `transform` (fresh handle).
    function applyFresh(transform, data) {
      if (currentHandle) DSL.undoTransform(currentHandle);
      const handle = DSL.applyTransform(transform, win.document, { groupId: 'morph-sdk', data, onAction });
      currentHandle = handle;
      activeTransform = transform;
      return handle;
    }

    async function applyMerged(incoming, data) {
      // Stack on top of anything already applied this session (additive), so
      // successive prompts accumulate instead of replacing each other.
      const merged = activeTransform ? DSL.mergeTransforms(activeTransform, incoming) : incoming;
      return applyFresh(merged, data);
    }

    // Rebuild the applied state from the store (after per-edit remove/toggle).
    async function reapplyFromStore() {
      const edits = await store.listEdits(pathKey());
      const merged = compose(edits);
      if (!merged || !merged.ops || !merged.ops.length) {
        if (currentHandle) { DSL.undoTransform(currentHandle); currentHandle = null; }
        activeTransform = null;
        return;
      }
      const gated = dropUnknownSourceOps(merged);
      const { transform, data } = await resolveAllData(gated);
      if (!transform.ops.length) {
        if (currentHandle) { DSL.undoTransform(currentHandle); currentHandle = null; }
        activeTransform = null;
        return;
      }
      applyFresh(transform, data);
    }

    async function onSubmit(prompt) {
      try { bar.setBusy(true); bar.showActions(false); } catch (_) { /* bar optional in tests */ }
      // Acknowledge instantly, then narrate the wait in stages.
      const stageTimers = [];
      try {
        bar.setStatus(STAGE_MESSAGES[0], '');
        stageTimers.push(setTimeout(() => { try { bar.setStatus(STAGE_MESSAGES[1], ''); } catch (_) { /* noop */ } }, stageDelays[0]));
        stageTimers.push(setTimeout(() => { try { bar.setStatus(STAGE_MESSAGES[2], ''); } catch (_) { /* noop */ } }, stageDelays[1]));
      } catch (_) { /* noop */ }
      const clearStages = () => { while (stageTimers.length) clearTimeout(stageTimers.pop()); };

      let context = '';
      try { context = extractContext() || ''; } catch (_) { /* snapshot is best-effort */ }

      let resp;
      try {
        const body = { prompt, context, url: win.location.href };
        if (activeTarget) body.target = { selector: activeTarget.selector, html: targetHtml() };
        if (registry.hasSources() || registry.hasActions()) body.manifests = registry.manifests();
        const r = await fetchFn(backend + '/api/transform', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Morph-Key': config.key },
          body: JSON.stringify(body),
        });
        if (!r || !r.ok) {
          const j = r && r.json ? await r.json().catch(() => null) : null;
          throw new Error((j && j.error) || ('backend error ' + (r && r.status)));
        }
        resp = await r.json();
      } catch (e) {
        clearStages();
        try { bar.setBusy(false); bar.setStatus('Could not reach Morph: ' + escapeHtml(String((e && e.message) || e)), 'err'); } catch (_) { /* noop */ }
        return;
      }
      clearStages();

      try {
        const v = DSL.validateTransform(resp && resp.transform);
        if (!v.ok) {
          bar.setBusy(false);
          bar.setStatus('Couldn’t make that change here — try rephrasing.', '');
          return;
        }
        const gated = dropUnknownSourceOps(v.transform);
        const { transform, data, failedCount } = await resolveAllData(gated);
        if (!transform.ops.length) {
          bar.setBusy(false);
          bar.setStatus(failedCount ? 'Couldn’t load data for that widget.' : 'Couldn’t make that change here — try rephrasing.', failedCount ? 'err' : '');
          return;
        }
        const handle = await applyMerged(transform, data);
        bar.setBusy(false);
        if (!handle || handle.applied === 0) {
          bar.setStatus('Couldn’t make that change here — try rephrasing.', '');
          return;
        }
        const fps = (resp && resp.signal && Array.isArray(resp.signal.fps)) ? resp.signal.fps : [];
        const anchored = DSL.withAnchors ? DSL.withAnchors(transform, win.document) : transform;
        const edit = await store.appendEdit(pathKey(), anchored, { prompt, fps });
        if (edit) sendSignals('kept', fps);
        const note = handle.failed ? ' (' + handle.failed + ' op(s) skipped)' : '';
        const explanation = (resp.transform && resp.transform.explanation) || 'Done.';
        // setStatus renders TRUSTED HTML (innerHTML) — escape the model's
        // free-text explanation, exactly as the extension does (content.js).
        bar.setStatus('✓ ' + escapeHtml(explanation) + ' Saved for this page.' + note, 'ok');
        bar.showActions(true);
        try { bar.clearInput(); } catch (_) { /* noop */ }
        await refreshCount();
        // Act-then-undo (the Gmail pattern): the change is already saved;
        // the toast is the low-cost escape hatch — never a confirm dialog.
        if (ui && edit) {
          ui.showToast({
            text: '✓ ' + explanation + ' Saved for this page.',
            actionLabel: 'Undo',
            onAction: () => removeEdit(edit.id),
          });
        }
      } catch (e) {
        try { bar.setBusy(false); bar.setStatus('Something went wrong applying that change.', 'err'); } catch (_) { /* noop */ }
      }
    }

    // Per-edit dismissal (HAX G8/G9): drop ONE edit, keep the rest.
    async function removeEdit(id) {
      let fps = [];
      try {
        const edits = await store.listEdits(pathKey());
        const e = edits.find((x) => x.id === id);
        fps = (e && e.fps) || [];
      } catch (_) { /* signal lookup is best-effort */ }
      await store.removeEdit(pathKey(), id);
      sendSignals('undone', fps);
      await reapplyFromStore();
      await refreshCount();
      try { bar.setStatus('Change removed.', ''); } catch (_) { /* noop */ }
      if (ui) await openPanelIfRendered();
    }

    async function toggleEdit(id, enabled) {
      await store.setEditEnabled(pathKey(), id, enabled);
      await reapplyFromStore();
      await refreshCount();
      if (ui) await openPanelIfRendered();
    }

    // Full reset — the "emergency exit" (Nielsen #3). Bar's Undo maps here.
    async function resetPage() {
      if (currentHandle) { DSL.undoTransform(currentHandle); currentHandle = null; }
      activeTransform = null;
      try {
        const edits = await store.listEdits(pathKey());
        const union = [];
        for (const e of edits) for (const f of (e.fps || [])) {
          if (union.length < 8 && !union.includes(f)) union.push(f);
        }
        sendSignals('undone', union);
      } catch (_) { /* best-effort */ }
      await store.removeRecipe(pathKey());
      await refreshCount();
      if (ui) await openPanelIfRendered();
      try { bar.setStatus('Reverted this page to its original look.', ''); bar.showActions(false); } catch (_) { /* noop */ }
    }

    async function onUndo() { return resetPage(); }

    // "Your edits on this page" — visibility + per-edit control (HAX G17).
    let panelRendered = false;
    async function renderPanel() {
      if (!ui) return;
      const edits = await store.listEdits(pathKey());
      ui.renderPanel(edits, {
        onToggle: (id, enabled) => toggleEdit(id, enabled),
        onDelete: (id) => removeEdit(id),
        onReset: () => {
          // Destroying ALL edits is the one legitimately confirm-worthy act.
          let ok = true;
          try { ok = win.confirm('Remove all your edits on this page?'); } catch (_) { /* headless */ }
          if (ok) resetPage();
        },
        onClose: () => {},
      });
      panelRendered = true;
    }
    async function openPanelIfRendered() { if (panelRendered) await renderPanel(); }
    async function openPanel() {
      await renderPanel();
      if (ui) ui.showPanel();
    }

    // Reapply the saved recipe: CSS immediately (FOUC kill), the full
    // transform (with fresh data) once the DOM is ready.
    async function applySaved() {
      const recipe = await store.loadRecipe(pathKey());
      if (!recipe || recipe.enabled === false || !recipe.transform) return;
      const v = DSL.validateTransform(recipe.transform);
      if (!v.ok) return;

      const savedFps = [];
      for (const e of (recipe.edits || [])) {
        if (!e || e.enabled === false) continue;
        for (const f of (e.fps || [])) if (savedFps.length < 8 && !savedFps.includes(f)) savedFps.push(f);
      }

      // 1) instant CSS so the page doesn't flash unstyled
      const cssOnly = Object.assign({}, v.transform, { ops: v.transform.ops.filter((o) => o.op === 'injectCSS') });
      let cssHandle = null;
      if (cssOnly.ops.length) cssHandle = DSL.applyTransform(cssOnly, win.document, { groupId: 'morph-sdk-early' });

      // 2) full transform with fresh data once the DOM is ready
      const full = async () => {
        const gated = dropUnknownSourceOps(v.transform);
        const { transform, data } = await resolveAllData(gated);
        if (cssHandle) { DSL.undoTransform(cssHandle); cssHandle = null; }
        if (!transform.ops.length) return;
        await applyMerged(transform, data);
        sendSignals('reapplied', savedFps);
      };
      if (win.document.readyState === 'loading') {
        win.document.addEventListener('DOMContentLoaded', () => { full().catch(() => {}); }, { once: true });
      } else {
        await full();
      }
      await refreshCount();
    }

    const api = { init, onSubmit, onUndo, applySaved, removeEdit, toggleEdit, resetPage, openPanel };
    return api;
  }

  // ---- browser wiring (skipped under Node/tests) ----------------------------
  if (typeof window !== 'undefined' && !(typeof module !== 'undefined' && module.exports)) {
    window.Morph = window.Morph || {};
    window.Morph.init = function (config) {
      config = config || {};
      const registry = window.MorphRegistry.createRegistry({ sources: config.sources, actions: config.actions });
      const store = window.MorphStorage.createStore(config.storage);
      // window.fetch exists in every real browser; the guard keeps init from
      // throwing in DOM test environments without fetch.
      const doFetch = typeof window.fetch === 'function'
        ? window.fetch.bind(window)
        : () => Promise.reject(new Error('Morph: fetch unavailable'));
      // Visible launcher (discoverability: HAX G7 — an invisible hotkey is
      // not an entry point). config.launcher: false to hide, or
      // { position: 'bottom-left', accent: '#hex' } to theme.
      const launcherCfg = config.launcher === false ? { position: false } : (config.launcher || {});
      const ui = window.MorphUI.createUI({
        win: window,
        position: launcherCfg.position === undefined ? 'bottom-right' : launcherCfg.position,
        accent: launcherCfg.accent,
      });
      const embed = createEmbed({
        config, win: window, DSL: window.MorphDSL, registry, store,
        bar: window.Morph.bar, ui, picker: window.Morph.picker,
        extractContext: window.Morph.extractContext,
        fetchFn: doFetch, compose: window.MorphStorage.composeEdits,
      });
      embed.init();
      ui.mount({
        onPrimary: () => window.Morph.bar.show(),
        onPanel: () => { embed.openPanel().catch(() => {}); },
      });
      // Hotkey (default alt+m) + a programmatic opener for vendor-built buttons.
      // Physical-key matching (e.code) so macOS Option+M — which types 'µ' —
      // still fires; see matchesTrigger above.
      const trigger = typeof config.trigger === 'string' ? config.trigger.toLowerCase() : 'alt+m';
      if (trigger !== 'none') {
        // capture:true so host-page handlers can't swallow the shortcut;
        // typing guard so we never steal keystrokes from the host's inputs.
        window.addEventListener('keydown', (e) => {
          if (isTypingTarget(e)) return;
          if (matchesTrigger(e, trigger)) { e.preventDefault(); e.stopPropagation(); window.Morph.bar.toggle(); }
        }, { capture: true });
      }
      window.Morph.open = () => window.Morph.bar.show();
      embed.applySaved().catch(() => {});
      return embed;
    };
  }

  return { createEmbed, matchesTrigger, isTypingTarget };
});
