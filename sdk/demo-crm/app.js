/*
 * Demo CRM app: renders the seeded deals table + a Tasks panel, then embeds
 * Morph with a `deals` data source and a confirm-gated `createTask` action.
 * This file doubles as the integration reference — a real vendor's init looks
 * exactly like the Morph.init call below.
 */
(function () {
  'use strict';
  const { DEALS, SCHEMA } = window.MorphDemoSeed;

  // --- render the fake CRM ---------------------------------------------------
  const tbody = document.querySelector('#deals tbody');
  const fmt = (n) => '$' + n.toLocaleString('en-US');
  for (const d of DEALS) {
    const tr = document.createElement('tr');
    const cells = [
      d.name, d.owner,
      null, // stage badge below
      fmt(d.amount),
      new Date(d.closedAt).toISOString().slice(0, 10),
    ];
    cells.forEach((v, i) => {
      const td = document.createElement('td');
      if (i === 2) {
        const b = document.createElement('span');
        b.className = 'stage ' + d.stage;
        b.textContent = d.stage;
        td.appendChild(b);
      } else {
        td.textContent = v;
        if (i === 3) td.className = 'amount';
      }
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  }

  const taskList = document.getElementById('taskList');
  function addTask(note) {
    const empty = taskList.querySelector('.empty');
    if (empty) empty.remove();
    const li = document.createElement('li');
    li.textContent = note;
    taskList.prepend(li);
  }
  window.MorphDemoApp = { addTask };

  // --- embed Morph (the actual vendor integration) ---------------------------
  window.Morph.init({
    key: 'pk_demo',
    backend: window.MORPH_BACKEND || 'https://morph-api-234584917638.us-central1.run.app',
    sources: {
      deals: {
        fetch: async () => DEALS,           // a real vendor calls their API here
        schema: SCHEMA,
        description: 'All CRM deals (stage: won|lost|open)',
      },
    },
    actions: {
      createTask: {
        run: async (args) => { addTask(args.note || 'Follow up'); return 'created'; },
        argsSchema: { note: 'string' },
        description: 'Add a task to the Tasks panel',
        confirm: true,
      },
    },
  });
})();
