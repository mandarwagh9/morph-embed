#!/usr/bin/env node
/*
 * Morph production build — dependency-free.
 *
 * Steps:
 *   1. Sync shared/dsl.js -> extension/src/dsl.js (keeps the build authoritative).
 *   2. Regenerate icons by running tools/generate-icons.js as a child process
 *      (it is CommonJS with on-load side effects; child-process keeps the
 *      ownership boundary clean and avoids ESM/CJS interop).
 *   3. Read the version from extension/manifest.json and stamp it everywhere.
 *   4. Stage the Chrome build into dist/chrome/ (recursive copy of extension/**).
 *   5. Produce dist/morph-chrome.zip from dist/chrome/ via a tiny self-contained
 *      ZIP writer (zlib.deflateRawSync + CRC32).
 *   6. Stage the Firefox build into dist/firefox/ and OVERWRITE only its
 *      manifest.json with an in-memory transformed manifest (never touch
 *      extension/manifest.json).
 *   7. Produce dist/morph-firefox.zip from dist/firefox/.
 *   8. Print a summary.
 *
 * Usage:
 *   node tools/build.mjs                 # build both targets
 *   node tools/build.mjs --target=chrome # chrome only
 *   node tools/build.mjs --target=firefox
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const EXT_DIR = path.join(ROOT, 'extension');
const SHARED_DSL = path.join(ROOT, 'shared', 'dsl.js');
const EXT_DSL = path.join(EXT_DIR, 'src', 'dsl.js');
const DIST = path.join(ROOT, 'dist');
const GENERATE_ICONS = path.join(__dirname, 'generate-icons.js');

// ---------------------------------------------------------------------------
// CRC32 — same polynomial (0xEDB88320) as tools/generate-icons.js.
// ---------------------------------------------------------------------------
function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
  }
  return ~c >>> 0;
}

// ---------------------------------------------------------------------------
// Tiny ZIP writer. Emits a standard ZIP: local-file-headers, central directory,
// EOCD. Uses raw DEFLATE (method 8); stores (method 0) tiny/empty payloads.
// Forward-slash entry names, no extra fields, zeroed mtime for reproducibility.
// ---------------------------------------------------------------------------
function zip(files) {
  // files: [{ name: 'src/x.js', data: Buffer }]
  const localParts = [];
  const central = [];
  let offset = 0;

  for (const f of files) {
    const nameBuf = Buffer.from(f.name.replace(/\\/g, '/'), 'utf8');
    const uncomp = f.data;
    const crc = crc32(uncomp);

    let method = 8;
    let comp = zlib.deflateRawSync(uncomp);
    // Store (method 0) when deflate does not help (e.g. tiny/empty/incompressible).
    if (comp.length >= uncomp.length) {
      method = 0;
      comp = uncomp;
    }

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header signature
    local.writeUInt16LE(20, 4);         // version needed to extract
    local.writeUInt16LE(0, 6);          // general purpose bit flag
    local.writeUInt16LE(method, 8);     // compression method
    local.writeUInt16LE(0, 10);         // mod time (zeroed)
    local.writeUInt16LE(0, 12);         // mod date (zeroed)
    local.writeUInt32LE(crc, 14);       // crc-32
    local.writeUInt32LE(comp.length, 18);   // compressed size
    local.writeUInt32LE(uncomp.length, 22); // uncompressed size
    local.writeUInt16LE(nameBuf.length, 26); // file name length
    local.writeUInt16LE(0, 28);              // extra field length

    localParts.push(local, nameBuf, comp);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); // central dir header signature
    cd.writeUInt16LE(20, 4);         // version made by
    cd.writeUInt16LE(20, 6);         // version needed to extract
    cd.writeUInt16LE(0, 8);          // gp bit flag
    cd.writeUInt16LE(method, 10);    // compression method
    cd.writeUInt16LE(0, 12);         // mod time
    cd.writeUInt16LE(0, 14);         // mod date
    cd.writeUInt32LE(crc, 16);       // crc-32
    cd.writeUInt32LE(comp.length, 20);   // compressed size
    cd.writeUInt32LE(uncomp.length, 24); // uncompressed size
    cd.writeUInt16LE(nameBuf.length, 28); // file name length
    cd.writeUInt16LE(0, 30);              // extra field length
    cd.writeUInt16LE(0, 32);              // file comment length
    cd.writeUInt16LE(0, 34);              // disk number start
    cd.writeUInt16LE(0, 36);              // internal file attributes
    cd.writeUInt32LE(0, 38);              // external file attributes
    cd.writeUInt32LE(offset, 42);         // relative offset of local header
    central.push(Buffer.concat([cd, nameBuf]));

    offset += local.length + nameBuf.length + comp.length;
  }

  const localBlob = Buffer.concat(localParts);
  const centralBlob = Buffer.concat(central);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);     // EOCD signature
  eocd.writeUInt16LE(0, 4);              // number of this disk
  eocd.writeUInt16LE(0, 6);              // disk with central dir start
  eocd.writeUInt16LE(files.length, 8);   // entries on this disk
  eocd.writeUInt16LE(files.length, 10);  // total entries
  eocd.writeUInt32LE(centralBlob.length, 12); // size of central directory
  eocd.writeUInt32LE(localBlob.length, 16);   // offset of central directory
  eocd.writeUInt16LE(0, 20);             // comment length

  return Buffer.concat([localBlob, centralBlob, eocd]);
}

// ---------------------------------------------------------------------------
// Filesystem helpers.
// ---------------------------------------------------------------------------
function walk(dir, base = dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(abs, base, acc);
    } else if (entry.isFile()) {
      acc.push({ abs, rel: path.relative(base, abs).split(path.sep).join('/') });
    }
  }
  return acc;
}

function copyTree(srcDir, destDir) {
  for (const { abs, rel } of walk(srcDir)) {
    const dest = path.join(destDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(abs, dest);
  }
}

function rmrf(p) {
  fs.rmSync(p, { recursive: true, force: true });
}

function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

// ---------------------------------------------------------------------------
// Chrome store manifest transform (dist only — never mutates extension/manifest.json).
// Strips the dev-only `key` field before publishing. The `key` pins a STABLE id for
// the UNPACKED extension during development (kcjknbde…, so the OAuth client matches).
// But the Chrome Web Store assigns the published item its OWN id from the store's
// signing key (nflhmh…). Shipping a `key` that encodes a DIFFERENT id creates an
// identity conflict on store installs that prevents the MV3 service worker from
// registering — which silently breaks the whole extension ("can't run on this page"
// on every page). So the published package must NOT contain `key`.
// ---------------------------------------------------------------------------
function chromeManifest(srcManifest) {
  const m = JSON.parse(JSON.stringify(srcManifest)); // deep clone
  delete m.key;
  return m;
}

// ---------------------------------------------------------------------------
// Firefox manifest transform (dist only — never mutates extension/manifest.json).
// ---------------------------------------------------------------------------
function firefoxManifest(chromeManifest) {
  const m = JSON.parse(JSON.stringify(chromeManifest)); // deep clone
  m.browser_specific_settings = {
    gecko: {
      id: 'morph@blackrobotics',       // placeholder id (documented)
      strict_min_version: '121.0',     // first Firefox with stable MV3 + scripting
      // AMO now requires an explicit data-collection declaration (Firefox data
      // consent). Morph sends the page's content (DOM snapshot + URL + prompt) to
      // compute a reshape — that is `websiteContent`, and it is required for the
      // extension to function. The kept/undone signal is optional interaction data.
      data_collection_permissions: {
        required: ['websiteContent'],
        optional: ['technicalAndInteraction'],
      },
    },
  };
  // Firefox MV3 uses an event-page background script rather than a service worker.
  // background.js uses only chrome.* APIs Firefox aliases under MV3, so no code change.
  delete m.background.service_worker;
  m.background = { scripts: ['src/background.js'] };
  // Chrome-only manifest keys that Firefox does not understand (AMO lint warns on
  // them). `key` pins the Chrome Web Store id; `oauth2` drives chrome.identity.
  // getAuthToken, which Firefox has no equivalent for — so sign-in/connectors are
  // simply unavailable on Firefox and reshape works without them.
  delete m.key;
  delete m.oauth2;
  return m;
}

// ---------------------------------------------------------------------------
// Build target (chrome | firefox).
// ---------------------------------------------------------------------------
function buildTarget(target, _version) {
  const stageDir = path.join(DIST, target);
  rmrf(stageDir);
  copyTree(EXT_DIR, stageDir);

  if (target === 'firefox') {
    const srcManifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
    const ff = firefoxManifest(srcManifest);
    fs.writeFileSync(path.join(stageDir, 'manifest.json'), JSON.stringify(ff, null, 2) + '\n');
  } else if (target === 'chrome') {
    // Strip the dev-only `key` so the published package's identity matches the
    // store-assigned id (otherwise the service worker fails to register on install).
    const srcManifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
    const cr = chromeManifest(srcManifest);
    fs.writeFileSync(path.join(stageDir, 'manifest.json'), JSON.stringify(cr, null, 2) + '\n');
  }

  // Build the zip from the staged tree (so firefox picks up its transformed manifest).
  const entries = walk(stageDir).map(({ abs, rel }) => ({ name: rel, data: fs.readFileSync(abs) }));
  // Stable order for reproducibility.
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const zipBuf = zip(entries);
  const zipPath = path.join(DIST, `morph-${target}.zip`);
  fs.writeFileSync(zipPath, zipBuf);

  return { stageDir, zipPath, zipSize: zipBuf.length, fileCount: entries.length };
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------
function main() {
  const args = process.argv.slice(2);
  const targetArg = (args.find((a) => a.startsWith('--target=')) || '').split('=')[1];
  const targets = targetArg ? [targetArg] : ['chrome', 'firefox'];

  for (const t of targets) {
    if (t !== 'chrome' && t !== 'firefox') {
      console.error(`Unknown target "${t}". Use --target=chrome or --target=firefox.`);
      process.exit(1);
    }
  }

  // 1. Sync the DSL.
  fs.copyFileSync(SHARED_DSL, EXT_DSL);

  // 2. Regenerate icons via child process (CJS with on-load side effects).
  execFileSync('node', [GENERATE_ICONS], { stdio: 'inherit' });

  // 3. Version from the canonical manifest.
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
  const version = manifest.version;

  console.log(`\nMorph build — manifest version ${version}`);
  console.log('='.repeat(48));

  fs.mkdirSync(DIST, { recursive: true });

  const results = [];
  for (const t of targets) {
    const r = buildTarget(t, version);
    results.push({ target: t, ...r });
  }

  console.log('\nBuild summary');
  console.log('-'.repeat(48));
  console.log(`version:   ${version}`);
  for (const r of results) {
    console.log(`${r.target.padEnd(8)} ${r.fileCount} files  ${fmtBytes(r.zipSize).padStart(10)}  ${path.relative(ROOT, r.zipPath)}`);
    console.log(`         unpacked tree: ${path.relative(ROOT, r.stageDir)}/`);
  }
  console.log('\nDone.');
}

main();
