'use strict';
// First-run welcome screen. Teaches Alt+M and closes on "Get started".
// Morph works fully anonymously — there is no account or sign-in.

const $ = (id) => document.getElementById(id);

$('start').addEventListener('click', () => { window.close(); });
