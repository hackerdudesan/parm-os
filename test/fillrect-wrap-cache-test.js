'use strict';
// §4-251 (ToDo 173): host-work reduction for field redraws.
// _fillRect/_fillRectV write whole rows instead of one _px call
// per pixel, and _wrapFieldText memoizes its last segmentation.
// Both must be invisible: fills pixel-identical to the per-pixel
// loop at every depth (with clip and out-of-bounds geometry), and
// the wrap cache keyed on text/width/font so a changed input
// recomputes.
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
function mulberry(seed) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
// --- fill equivalence vs the per-pixel reference
for (const depth of [1, 2, 4, 8]) {
  let mismatches = 0;
  for (let trial = 0; trial < 120; trial++) {
    const rnd = mulberry(depth * 10000 + trial);
    const mk = () => {
      const cpu = new CPU68K(); const palm = new PalmOS(cpu);
      const base = 0x100000, rowBytes = Math.ceil(160 * depth / 8) + 3;
      palm.drawTarget = { base, rowBytes, w: 160, h: 160, depth };
      for (let i = 0; i < rowBytes * 160; i++) cpu.mem[base + i] = (i * 37 + 11) & 0xFF;
      return { cpu, palm, base, rowBytes };
    };
    const A = mk(), B = mk();
    const x = Math.floor(rnd() * 200) - 20, y = Math.floor(rnd() * 200) - 20;
    const w = Math.floor(rnd() * 180), h = Math.floor(rnd() * 180);
    const v = Math.floor(rnd() * 300);
    const clip = rnd() < 0.5
      ? { x: Math.floor(rnd() * 100), y: Math.floor(rnd() * 100), w: Math.floor(rnd() * 100), h: Math.floor(rnd() * 100) }
      : null;
    A.palm.clipRect = clip; B.palm.clipRect = clip;
    A.palm._fillRectV(x, y, w, h, v);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) B.palm._pxVal(x + i, y + j, v);
    for (let i = 0; i < A.rowBytes * 160; i++) {
      if (A.cpu.mem[A.base + i] !== B.cpu.mem[B.base + i]) { mismatches++; break; }
    }
  }
  check('fillRectV pixel-identical at depth ' + depth, mismatches === 0, 'mismatches=' + mismatches);
}
// --- wrap cache: hit on identical input, recompute on change
{
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  const f = palm._font();
  const s = ('The quick brown fox jumps over the lazy dog. ').repeat(20); // 900 chars
  const a = palm._wrapFieldText(s, 152, f);
  const b = palm._wrapFieldText(s, 152, f);
  check('identical wrap returns the memoized lines', a === b, 'lines=' + a.length);
  const c = palm._wrapFieldText(s, 80, f);
  check('different width recomputes', c !== a && c.length > a.length, 'lines=' + c.length);
  const d = palm._wrapFieldText(s + 'x', 80, f);
  check('different text recomputes', d !== c);
  const e = palm._wrapFieldText(s, 152, f);
  check('recomputed segmentation matches the original', JSON.stringify(e) === JSON.stringify(a));
}
console.log(fails === 0 ? 'FILLRECT-WRAP-CACHE ALL PASS' : ('FILLRECT-WRAP-CACHE FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
