/*
 * Demo CRM — deterministic seed data. NO Date.now(): every value derives from
 * BASE_DATE and a fixed-seed LCG so the public demo (and its tests) are
 * reproducible byte-for-byte.
 * UMD: Node module in tests, browser global `MorphDemoSeed` in the demo page.
 */
(function (global, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.MorphDemoSeed = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const BASE_DATE = '2026-07-04T12:00:00Z';
  const DAY = 86400000;

  const SCHEMA = { name: 'string', stage: 'string', amount: 'number', owner: 'string', closedAt: 'date' };

  // Tiny LCG (fixed seed) — deterministic "randomness".
  let s = 42;
  function rnd() { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }

  const COMPANIES = ['Acme', 'Globex', 'Initech', 'Umbrella', 'Stark', 'Wayne', 'Hooli', 'Vandelay', 'Wonka', 'Cyberdyne'];
  const PRODUCTS = ['CRM seats', 'Support plan', 'API tier', 'Onboarding', 'Analytics add-on', 'SSO upgrade'];
  const OWNERS = ['maya', 'jordan', 'sam', 'alex'];
  const STAGES = ['won', 'lost', 'open'];

  const base = Date.parse(BASE_DATE);
  const DEALS = [];
  for (let i = 0; i < 30; i++) {
    const daysAgo = Math.floor(rnd() * 60); // spread over the last 60 days
    DEALS.push({
      name: COMPANIES[Math.floor(rnd() * COMPANIES.length)] + ' — ' + PRODUCTS[Math.floor(rnd() * PRODUCTS.length)],
      stage: STAGES[Math.floor(rnd() * STAGES.length)],
      amount: 500 + Math.floor(rnd() * 190) * 50, // 500..9950
      owner: OWNERS[Math.floor(rnd() * OWNERS.length)],
      closedAt: new Date(base - daysAgo * DAY).toISOString(),
    });
  }

  return { DEALS, SCHEMA, BASE_DATE };
});
