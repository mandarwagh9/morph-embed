# Contributing to Morph

Thanks for helping. This repo is the open core of Morph — the engine, the SDK, and the
browser extension. The hosted backend is a separate service and not in this repo.

## Ground rules

- **The security boundary is sacred.** The model may only ever produce the declarative
  DSL; every op is validated and sanitized client-side (`shared/dsl.js`). Never add an op
  that executes model-supplied code, HTML, or CSS without routing it through the existing
  whitelist sanitizers (`sanitizeHtml`, `neutralizeCss`). Breaking this boundary breaks
  the product.
- **`shared/dsl.js` is the source of truth.** `extension/src/dsl.js` is a generated copy —
  never hand-edit it; run `npm run sync:dsl` (or `npm run build`).
- **`extension/src/early.js`** contains a self-contained mirror of the CSS neutralizer that
  runs before first paint. If you harden CSS sanitization in `shared/dsl.js`, mirror it
  there too (covered by `tests/early.test.mjs`).

## Workflow

1. Write a failing test first (`node --test`). Sanitizer changes need a bypass test in
   `tests/dsl-security.test.js` (or `tests/early.test.mjs`).
2. Implement, then get the suite green: `npm test`.
3. `npm run lint` must pass (ESLint 9 flat config).
4. Open a PR against `main` with a clear description. Conventional Commits appreciated
   (`feat:`, `fix:`, `refactor:`, `docs:`, `chore:`).

## Reporting a vulnerability

Please do **not** open a public issue for security problems. Open a private GitHub security
advisory, or reach the maintainer through [usemorph.xyz](https://usemorph.xyz). We take the
sanitizer boundary seriously and will respond quickly.
