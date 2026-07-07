<div align="center">

# Morph

### Reshape any website with a sentence.

Type how a page should look — *"make it dark", "declutter this", "add a box showing how much we lost in the last 15 days"* — and it reshapes itself in place. Saved per site, reapplied on every visit.

[**Website**](https://usemorph.xyz) · [**Chrome**](https://chromewebstore.google.com/detail/morph-%E2%80%94-reshape-any-websi/nflhmhlfciehbaankilmnoipeifnnfaf) · [**Firefox**](https://addons.mozilla.org/firefox/addon/morph-reshape-any-website/) · [**npm: morph-embed**](https://www.npmjs.com/package/morph-embed) · [**Docs**](https://usemorph.xyz/docs)

<br/>

![Morph reshaping a cluttered page into dark, decluttered, larger text from a single prompt](./morph-demo.gif)

</div>

---

Morph turns a plain-language request into a **safe, declarative change** to the page in front of you. It ships two ways:

- a **browser extension** that reshapes any website you visit, and
- an **embeddable SDK** ([`morph-embed`](https://www.npmjs.com/package/morph-embed)) any web product can drop in so *their* users generate the features they're missing — real-data widgets, layout reshapes, and confirm-gated actions.

This repository is the **open core**: the engine, the SDK, and the extension. The hosted backend (the model orchestration and the vendor/key platform behind [usemorph.xyz](https://usemorph.xyz)) is a separate service — but everything that runs **in your browser** is here, MIT-licensed and auditable.

## The one idea that makes it safe

The model can **only** answer in a fixed, declarative **DSL** — `hide`, `injectCSS`, `move`, `addElement`, `setText`, `renderData`, … — **never arbitrary code**. The extension interprets that JSON on the client, where the DOM is. Every op is validated and sanitized in the browser: HTML is whitelist-sanitized, CSS is neutralized (no `@import`, no `expression()`, no external `url()` beaconing), and there is no execution op to reach for.

That "no code execution" boundary is the entire security model — and it's the reason this repo is open. You don't have to take the security claim on faith; the sanitizers and the apply path are right here in [`shared/dsl.js`](shared/dsl.js).

```
Page → content script (isolated world, Shadow-DOM prompt bar)
     → prompt + pruned DOM snapshot → backend → LLM
     ← declarative transform (JSON DSL) ─────────────────────────┘
     → validate + sanitize (client-side) → apply → "Keep for this site?"
```

## Repository layout

| Path | What it is |
|---|---|
| [`shared/dsl.js`](shared/dsl.js) | The DSL: validation, the whitelist HTML/CSS sanitizers, the DOM interpreter (`applyTransform`/`undoTransform`/`reconcile`), and the self-healing selector resolver. The security boundary. |
| [`extension/`](extension/) | The Chromium/Firefox MV3 extension — content scripts, the Shadow-DOM prompt bar, per-origin recipe storage, the element picker, the `document_start` FOUC-killer. |
| [`sdk/`](sdk/) | **`morph-embed`** — the engine as a drop-in `<script>` any product embeds. Data sources, actions, the query engine, storage adapters, the launcher/panel/undo UX. |
| [`tools/`](tools/) | Dependency-free build scripts (extension zips + the SDK bundle). |
| [`tests/`](tests/) | Node `--test` (jsdom) — including a full sanitizer bypass battery in [`tests/dsl-security.test.js`](tests/dsl-security.test.js). |

## Use the SDK

```html
<script src="https://unpkg.com/morph-embed/dist/morph-embed.js"></script>
<script>
  Morph.init({
    key: 'pk_live_…',                 // from usemorph.xyz/dashboard (publishable)
    sources: {                        // your data → live widgets, computed in-page
      deals: {
        fetch: async () => api.deals(),
        schema: { amount: 'number', closedAt: 'date' },
        description: 'CRM deals',
      },
    },
  });
</script>
```

Your users press **Alt+M** (or click the launcher) and describe what they want. Full guide: **[usemorph.xyz/docs](https://usemorph.xyz/docs)** · integrating with an AI coding agent: **[usemorph.xyz/docs/agents](https://usemorph.xyz/docs/agents)**.

## Develop

```bash
npm install          # dev deps only (jsdom, eslint) — no runtime deps
npm test             # Node --test (jsdom)
npm run lint         # ESLint 9 flat config
npm run build        # extension → dist/ (Chrome + Firefox zips)
npm run build:sdk    # SDK bundle → dist/sdk/morph-embed.js
```

`shared/dsl.js` is the source of truth; `extension/src/dsl.js` is a generated copy (`npm run sync:dsl`). Load-unpacked the built `dist/chrome/` to try the extension.

## Contributing

Issues and PRs welcome — especially on the sanitizers. See [CONTRIBUTING.md](CONTRIBUTING.md). Security reports: please open a private advisory or email the founder via [usemorph.xyz](https://usemorph.xyz) rather than a public issue.

## License

MIT © 2026 Mandar Wagh. The Morph name and logo are trademarks; the hosted Morph backend service is separate and not covered by this license.
