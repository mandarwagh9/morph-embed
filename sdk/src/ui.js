/*
 * Morph SDK — UI layer: launcher + edits panel + undo toast, isolated in a
 * closed-over Shadow DOM so host-page CSS can't leak in either direction.
 *
 * Every behavior here is deliberate, from the sprint's research pass:
 *  - The launcher is small, corner-pinned, and NEVER auto-opens (Baymard's
 *    live-chat testing: sticky elements that act on their own are "highly
 *    disruptive"; everything is user-initiated).
 *  - First-run pulse fires exactly once (persisted flag) and not at all under
 *    prefers-reduced-motion (NN/g animation-usability).
 *  - Edits apply immediately and the toast offers Undo afterwards — the Gmail
 *    pattern; confirmation-first dialogs habituate and fail (NN/g).
 *  - The panel gives per-edit visibility, toggle, and delete — HAX G17
 *    "provide global controls", Nielsen #3 "user control and freedom".
 *  - The launcher menu never has more than two options (Hick's law), and the
 *    whole surface is at most two disclosure levels deep (NN/g progressive
 *    disclosure).
 * UMD: Node module in tests, browser global `MorphUI` in the SDK bundle.
 */
(function (global, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.MorphUI = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const HOST_ID = 'morph-sdk-ui';
  const NUDGE_FLAG = 'morph:sdk:nudged';

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    .morph-ui-root { position: fixed; z-index: 2147483600; bottom: 20px; right: 20px;
      display: flex; flex-direction: column; align-items: flex-end; gap: 10px; }
    .morph-ui-root.pos-bottom-left { right: auto; left: 20px; align-items: flex-start; }

    .morph-fab { width: 46px; height: 46px; border-radius: 50%; border: none; cursor: pointer;
      background: var(--morph-accent, #111114); color: #fff; font-size: 20px; line-height: 1;
      box-shadow: 0 4px 18px rgba(0,0,0,.28); display: flex; align-items: center; justify-content: center;
      position: relative; transition: transform .12s ease; }
    .morph-fab:hover { transform: scale(1.06); }
    .morph-fab:focus-visible { outline: 2px solid #4c8dff; outline-offset: 2px; }
    .morph-fab.pulse { animation: morphPulse 1.6s ease-out 2; }
    @keyframes morphPulse {
      0% { box-shadow: 0 0 0 0 rgba(76,141,255,.55), 0 4px 18px rgba(0,0,0,.28); }
      100% { box-shadow: 0 0 0 16px rgba(76,141,255,0), 0 4px 18px rgba(0,0,0,.28); }
    }
    @media (prefers-reduced-motion: reduce) { .morph-fab.pulse { animation: none; } }

    .morph-badge { position: absolute; top: -4px; right: -4px; min-width: 18px; height: 18px;
      border-radius: 9px; background: #e8554d; color: #fff; font-size: 11px; font-weight: 700;
      display: none; align-items: center; justify-content: center; padding: 0 5px; }
    .morph-badge.show { display: flex; }

    .morph-menu { display: none; flex-direction: column; background: #fff; border-radius: 10px;
      box-shadow: 0 8px 30px rgba(0,0,0,.22); overflow: hidden; min-width: 200px; }
    .morph-menu.open { display: flex; }
    .morph-menu-item { border: none; background: none; text-align: left; padding: 12px 16px;
      font-size: 13.5px; color: #17171c; cursor: pointer; display: flex; gap: 9px; align-items: center; }
    .morph-menu-item:hover { background: #f2f3f7; }

    .morph-panel { display: none; width: 320px; max-height: 420px; overflow: auto; background: #fff;
      border-radius: 12px; box-shadow: 0 10px 38px rgba(0,0,0,.26); padding: 14px 14px 10px; }
    .morph-panel.open { display: block; }
    .morph-panel h3 { margin: 0 0 2px; font-size: 13px; color: #17171c; }
    .morph-panel .morph-panel-sub { margin: 0 0 10px; font-size: 11px; color: #7a7a85; }
    .morph-edit-row { display: flex; align-items: center; gap: 8px; padding: 8px 4px;
      border-top: 1px solid #eef0f4; }
    .morph-edit-label { flex: 1; min-width: 0; }
    .morph-edit-label .p { font-size: 12.5px; color: #17171c; overflow: hidden; text-overflow: ellipsis;
      white-space: nowrap; }
    .morph-edit-label .t { font-size: 10.5px; color: #9a9aa5; }
    .morph-edit-row.off .morph-edit-label .p { color: #9a9aa5; text-decoration: line-through; }
    .morph-edit-toggle { width: 32px; height: 18px; border-radius: 9px; border: none; cursor: pointer;
      background: #cfd3dc; position: relative; flex: none; }
    .morph-edit-toggle::after { content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px;
      border-radius: 50%; background: #fff; transition: left .12s ease; }
    .morph-edit-toggle[aria-checked="true"] { background: var(--morph-accent, #2f9e63); }
    .morph-edit-toggle[aria-checked="true"]::after { left: 16px; }
    .morph-edit-delete { border: none; background: none; color: #b9bcc6; cursor: pointer; font-size: 15px;
      padding: 4px; flex: none; }
    .morph-edit-delete:hover { color: #e8554d; }
    .morph-panel-empty { padding: 14px 4px 10px; font-size: 12.5px; color: #6f6f7a; line-height: 1.5; }
    .morph-panel-foot { display: flex; justify-content: space-between; align-items: center; margin-top: 10px;
      padding-top: 8px; border-top: 1px solid #eef0f4; }
    .morph-panel-reset { border: none; background: none; color: #e8554d; font-size: 12px; cursor: pointer; padding: 4px; }
    .morph-panel-close { border: none; background: none; color: #7a7a85; font-size: 12px; cursor: pointer; padding: 4px; }

    .morph-toast { position: fixed; left: 50%; transform: translateX(-50%) translateY(8px); bottom: 24px;
      display: none; align-items: center; gap: 12px; background: #17171c; color: #fff; border-radius: 10px;
      padding: 11px 16px; font-size: 13px; box-shadow: 0 8px 30px rgba(0,0,0,.32); opacity: 0;
      transition: opacity .15s ease, transform .15s ease; max-width: min(92vw, 460px); }
    .morph-toast.show { display: flex; opacity: 1; transform: translateX(-50%) translateY(0); }
    .morph-toast-action { border: none; background: none; color: #7db4ff; font-weight: 700; font-size: 13px;
      cursor: pointer; padding: 2px 4px; flex: none; }
  `;

  function createUI(opts) {
    opts = opts || {};
    const win = opts.win;
    const position = opts.position === undefined ? 'bottom-right' : opts.position;
    const getFlag = opts.getFlag || defaultGetFlag(win);
    const setFlag = opts.setFlag || defaultSetFlag(win);
    const reducedMotion = opts.reducedMotion !== undefined ? !!opts.reducedMotion : prefersReducedMotion(win);

    // Vendor opted out of the launcher entirely -> inert API (they drive
    // everything through Morph.open() and the bar).
    if (position === false) {
      const noop = () => {};
      return { mount: noop, setCount: noop, showToast: noop, renderPanel: noop, showPanel: noop, hidePanel: noop };
    }

    let root = null, fab = null, badge = null, menu = null, panel = null, toast = null;
    let toastTimer = null;
    let handlers = { onPrimary: null, onPanel: null };
    let panelHandlers = null;
    let count = 0;

    function el(tag, cls, text) {
      const n = win.document.createElement(tag);
      if (cls) n.className = cls;
      if (text !== undefined) n.textContent = text;
      return n;
    }

    function mount(h) {
      handlers = h || handlers;
      if (win.document.getElementById(HOST_ID)) return;
      const host = el('div');
      host.id = HOST_ID;
      const shadow = host.attachShadow({ mode: 'open' });
      const style = el('style'); style.textContent = CSS;
      shadow.appendChild(style);

      root = el('div', 'morph-ui-root' + (position === 'bottom-left' ? ' pos-bottom-left' : ''));
      if (opts.accent) root.style.setProperty('--morph-accent', String(opts.accent));

      panel = el('div', 'morph-panel');
      menu = el('div', 'morph-menu');
      fab = el('button', 'morph-fab', '✦');
      fab.setAttribute('aria-label', 'Customize this page with Morph (Alt+M)');
      fab.setAttribute('title', 'Customize this page (Alt+M)');
      badge = el('span', 'morph-badge');
      badge.setAttribute('aria-hidden', 'true');
      fab.appendChild(badge);

      toast = el('div', 'morph-toast');
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');

      fab.addEventListener('click', () => {
        hidePanel();
        if (count > 0) { menu.classList.toggle('open'); renderMenu(); return; }
        menu.classList.remove('open');
        if (handlers.onPrimary) handlers.onPrimary();
      });

      // One escape hatch for everything floating (Nielsen #3).
      win.document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { hidePanel(); menu.classList.remove('open'); }
      });

      root.appendChild(panel);
      root.appendChild(menu);
      root.appendChild(fab);
      shadow.appendChild(root);
      shadow.appendChild(toast);
      win.document.documentElement.appendChild(host);

      // First-run nudge: one pulse, ever, and none under reduced motion.
      let seen;
      try { seen = getFlag(NUDGE_FLAG); } catch (_) { seen = true; }
      if (!seen && !reducedMotion) {
        fab.classList.add('pulse');
        try { setFlag(NUDGE_FLAG, '1'); } catch (_) { /* private mode */ }
      } else if (!seen) {
        try { setFlag(NUDGE_FLAG, '1'); } catch (_) { /* private mode */ }
      }
    }

    function renderMenu() {
      if (!menu) return;
      menu.textContent = '';
      const make = el('button', 'morph-menu-item', '✦  Make a change');
      make.addEventListener('click', () => { menu.classList.remove('open'); if (handlers.onPrimary) handlers.onPrimary(); });
      const edits = el('button', 'morph-menu-item', '☰  Your edits (' + count + ')');
      edits.addEventListener('click', () => { menu.classList.remove('open'); if (handlers.onPanel) handlers.onPanel(); });
      menu.appendChild(make);
      menu.appendChild(edits);
    }

    function setCount(n) {
      count = Number(n) || 0;
      if (!badge) return;
      badge.textContent = String(count);
      badge.classList.toggle('show', count > 0);
    }

    // Act-then-undo toast (the Gmail pattern). One at a time; new replaces old.
    function showToast(t) {
      if (!toast) return;
      t = t || {};
      if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
      toast.textContent = '';
      const txt = el('span', 'morph-toast-text', String(t.text || ''));
      toast.appendChild(txt);
      if (t.actionLabel) {
        const act = el('button', 'morph-toast-action', String(t.actionLabel));
        act.addEventListener('click', () => { hideToast(); if (t.onAction) t.onAction(); });
        toast.appendChild(act);
      }
      toast.classList.add('show');
      const ttl = typeof t.ttlMs === 'number' ? t.ttlMs : 10000;
      toastTimer = setTimeout(hideToast, ttl);
      if (toastTimer && toastTimer.unref) toastTimer.unref();
    }
    function hideToast() {
      if (toast) toast.classList.remove('show');
      if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    }

    function fmtWhen(ts) {
      try {
        const d = new Date(ts);
        return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ', ' +
               d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
      } catch (_) { return ''; }
    }

    // "Your edits on this page": visibility + per-edit control (HAX G17).
    function renderPanel(edits, h) {
      panelHandlers = h || panelHandlers || {};
      if (!panel) return;
      panel.textContent = '';
      panel.appendChild(el('h3', '', 'Your edits on this page'));
      panel.appendChild(el('p', 'morph-panel-sub', 'These re-apply every time you visit. Toggle one off to preview the page without it.'));

      if (!edits || !edits.length) {
        panel.appendChild(el('div', 'morph-panel-empty',
          'Nothing yet. Click the ✦ button and describe a change — “make this easier to read”, “add a box totaling this table” — and it will live here.'));
      } else {
        edits.forEach((e) => {
          const row = el('div', 'morph-edit-row' + (e.enabled === false ? ' off' : ''));
          const label = el('div', 'morph-edit-label');
          label.appendChild(el('div', 'p', e.prompt || 'Untitled edit'));
          label.appendChild(el('div', 't', fmtWhen(e.ts)));
          const toggle = el('button', 'morph-edit-toggle');
          toggle.setAttribute('role', 'switch');
          toggle.setAttribute('aria-checked', e.enabled === false ? 'false' : 'true');
          toggle.setAttribute('aria-label', 'Toggle edit: ' + (e.prompt || 'untitled'));
          toggle.addEventListener('click', () => {
            if (panelHandlers.onToggle) panelHandlers.onToggle(e.id, e.enabled === false);
          });
          const del = el('button', 'morph-edit-delete', '✕');
          del.setAttribute('aria-label', 'Remove edit: ' + (e.prompt || 'untitled'));
          del.addEventListener('click', () => { if (panelHandlers.onDelete) panelHandlers.onDelete(e.id); });
          row.appendChild(label);
          row.appendChild(toggle);
          row.appendChild(del);
          panel.appendChild(row);
        });
      }

      const foot = el('div', 'morph-panel-foot');
      const reset = el('button', 'morph-panel-reset', 'Reset this page');
      reset.addEventListener('click', () => { if (panelHandlers.onReset) panelHandlers.onReset(); });
      const close = el('button', 'morph-panel-close', 'Close');
      close.addEventListener('click', () => { hidePanel(); if (panelHandlers.onClose) panelHandlers.onClose(); });
      foot.appendChild(reset);
      foot.appendChild(close);
      panel.appendChild(foot);
    }

    function showPanel() { if (panel) { menu && menu.classList.remove('open'); panel.classList.add('open'); } }
    function hidePanel() { if (panel) panel.classList.remove('open'); }

    return { mount, setCount, showToast, renderPanel, showPanel, hidePanel };
  }

  function defaultGetFlag(win) {
    return (k) => { try { return win.localStorage.getItem(k); } catch (_) { return '1'; } };
  }
  function defaultSetFlag(win) {
    return (k, v) => { try { win.localStorage.setItem(k, v); } catch (_) { /* noop */ } };
  }
  function prefersReducedMotion(win) {
    try { return !!(win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches); }
    catch (_) { return false; }
  }

  return { createUI };
});
