# Demo CRM — Morph Embed showcase

A fake CRM ("Pipeline") with 30 seeded deals and a Tasks panel. Morph is embedded
with one data source (`deals`) and one confirm-gated action (`createTask`); the
page is the living reference for what a vendor integration looks like (`app.js`).

## Run locally

```bash
npm run build:sdk          # from the repo root -> dist/sdk/morph-embed.js
npx serve .                # or: python -m http.server 8080
# open http://localhost:3000/sdk/demo-crm/  (port per your server)
```

The demo talks to the live backend by default. To use a local backend, set
`window.MORPH_BACKEND = 'http://localhost:3000'` in the console before init
(or serve a patched copy). The backend must know the demo key: run it with
`MORPH_PUBLISHABLE_KEYS='{"pk_demo":{"vendor":"demo","origins":["*"]}}'`.

## Golden path (the release gate)

1. Open the demo, press **Alt+M**.
2. Type: **"add a box showing how much we lost in the last 15 days"**
   → a stat widget appears with the real sum of the seeded lost deals.
3. Refresh → the widget re-appears (recipe reapplied, data re-fetched fresh).
4. Type: **"add a follow-up button next to the deals table"**
   → a button appears; clicking it shows the confirm dialog; accepting adds a
   task to the Tasks panel.
5. Open the bar and hit **Undo** → page reverts, recipe forgotten.

## Deploy with the site

Copy this directory plus `dist/sdk/morph-embed.js` into the site project and
fix the `<script src>` paths (`sdk/demo-crm/index.html` references
`../../dist/sdk/` for local dev).
