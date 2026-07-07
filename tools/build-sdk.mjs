// Morph Embed SDK build — dependency-free, same spirit as tools/build.mjs.
// Concatenates the UMD engine + SDK modules into one IIFE bundle
// (dist/sdk/morph-embed.js, attaches window.Morph.init) and an ESM wrapper
// (dist/sdk/morph-embed.esm.js, `export function init`). Each source file is
// already a self-contained IIFE/UMD that attaches its browser global, so
// plain concatenation in dependency order is a correct "bundle".
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// Dependency order matters: engine first, then SDK modules, UI, entry last.
const FILES = [
  'shared/dsl.js',              // window.MorphDSL
  'sdk/src/query.js',           // window.MorphQuery
  'sdk/src/registry.js',        // window.MorphRegistry (reads MorphQuery)
  'sdk/src/storage.js',         // window.MorphStorage
  'extension/src/context.js',   // window.Morph.extractContext (chrome-free)
  'extension/src/promptbar.js', // window.Morph.bar (chrome-guarded)
  'extension/src/picker.js',    // window.Morph.picker (chrome-free)
  'sdk/src/ui.js',              // window.MorphUI (launcher/panel/toast)
  'sdk/src/embed.js',           // window.Morph.init (reads all of the above)
];

export async function buildSdk() {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'sdk/package.json'), 'utf8'));
  const banner = `/*! Morph Embed SDK v${pkg.version} — https://usemorph.xyz — ${pkg.license} */\n`;

  const parts = FILES.map((f) => {
    const code = readFileSync(join(ROOT, f), 'utf8');
    return `\n/* ---- ${f} ---- */\n${code}`;
  });
  const bundle = banner + parts.join('\n');

  const outDir = join(ROOT, 'dist', 'sdk');
  mkdirSync(outDir, { recursive: true });

  const bundlePath = join(outDir, 'morph-embed.js');
  writeFileSync(bundlePath, bundle);

  // ESM wrapper: run the same bundle, re-export init for `import { init }`.
  const esm = banner +
    'const g = typeof window !== "undefined" ? window : globalThis;\n' +
    bundle.slice(banner.length) +
    '\nexport function init(config) { return g.Morph.init(config); }\n' +
    'export default { init };\n';
  const esmPath = join(outDir, 'morph-embed.esm.mjs');
  writeFileSync(esmPath, esm);

  // Mirror into sdk/dist/ so `npm pack` inside sdk/ ships the built files
  // (package.json main/exports point at ./dist/...).
  const pkgDist = join(ROOT, 'sdk', 'dist');
  mkdirSync(pkgDist, { recursive: true });
  writeFileSync(join(pkgDist, 'morph-embed.js'), bundle);
  writeFileSync(join(pkgDist, 'morph-embed.esm.mjs'), esm);

  const kb = (s) => (Buffer.byteLength(s) / 1024).toFixed(1) + ' KB';
  return { bundlePath, esmPath, size: kb(bundle), version: pkg.version };
}

// Run directly: `node tools/build-sdk.mjs`
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  buildSdk().then((r) => {
    console.log(`Morph Embed SDK v${r.version} -> ${r.bundlePath} (${r.size})`);
  });
}
