'use strict';
// Generates Morph icons: a sharp BLACK tile with a precise white "M" and a subtle
// hairline edge (monochrome, no gradients) — matches the dark "precision instrument"
// brand (the bar, welcome page, and MORPH wordmark). Valid PNGs, no deps.
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy || 1e-9;
  let t = ((px - ax) * dx + (py - ay) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
// Rounded-rect membership: point within a rect centered at 0.5 with the given
// half-extent and corner radius.
function insideRR(nx, ny, half, rad) {
  const qx = Math.max(Math.abs(nx - 0.5) - (half - rad), 0);
  const qy = Math.max(Math.abs(ny - 0.5) - (half - rad), 0);
  return Math.hypot(qx, qy) <= rad;
}

function makePNG(size) {
  const tile = [10, 10, 11];      // black tile (matches the dark brand)
  const mInk = [250, 250, 251];   // white M
  const edge = [72, 72, 78];      // subtle hairline border (faint gray, not full white)
  const r = 0.12;                 // sharp corners
  const b = 0.04;                 // border thickness (normalized) — fine hairline
  const th = 0.092;               // M stroke half-thickness
  const segs = [
    [0.25, 0.74, 0.25, 0.26],     // left stem
    [0.75, 0.74, 0.75, 0.26],     // right stem
    [0.25, 0.26, 0.50, 0.55],     // left diagonal
    [0.75, 0.26, 0.50, 0.55],     // right diagonal
  ];
  const raw = Buffer.alloc((size * 4 + 1) * size);
  let o = 0;
  for (let y = 0; y < size; y++) {
    raw[o++] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const nx = x / (size - 1), ny = y / (size - 1);
      const outer = insideRR(nx, ny, 0.5, r);
      let R, G, B, A;
      if (!outer) { R = G = B = 0; A = 0; }
      else {
        const inner = insideRR(nx, ny, 0.5 - b, Math.max(r - b, 0.01));
        if (!inner) { R = edge[0]; G = edge[1]; B = edge[2]; A = 255; }   // hairline border
        else {
          R = tile[0]; G = tile[1]; B = tile[2]; A = 255;
          let dmin = 9;
          for (const s of segs) dmin = Math.min(dmin, distToSeg(nx, ny, s[0], s[1], s[2], s[3]));
          if (dmin < th) { R = mInk[0]; G = mInk[1]; B = mInk[2]; }       // white M
        }
      }
      raw[o++] = R; raw[o++] = G; raw[o++] = B; raw[o++] = A;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const outDir = path.join(__dirname, '..', 'extension', 'icons');
fs.mkdirSync(outDir, { recursive: true });
for (const size of [16, 48, 128]) {
  fs.writeFileSync(path.join(outDir, `icon${size}.png`), makePNG(size));
  console.log('wrote icon' + size + '.png');
}
