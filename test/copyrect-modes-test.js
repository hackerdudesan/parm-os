'use strict';
// Parm OS WinCopyRectangle draw-mode regression test (§4-39,
// 2026-11-26). The user reported white boxes around the sprites of
// the color vertical shooter zanac-trc. Trap logging showed the app
// composites every sprite into its back buffer as TWO copies of the
// same atlas rectangle -- WinCopyRectangle mode winErase (1), then
// mode winInvert (3) -- and flips the buffer with winPaint (0). The
// historical handler treated every mode as a plain copy, so the mask
// pass stamped the raw atlas rectangle (the white boxes) and the
// second pass overwrote instead of compositing (the title logo went
// missing and glyphs were torn).
//
// The 3.5 SDK defines the modes as bitwise combines of the raw
// pixel values (D = destination, S = source, in destination-depth
// space after the usual RGB conversion):
//   winPaint 0:        S          (plain copy, unchanged by §4-39)
//   winErase 1:        D & S
//   winMask 2:         D & ~S
//   winInvert 3:       D ^ S
//   winOverlay 4:      D | S
//   winPaintInverse 5: ~S
//   winSwap 6:         fore<->back swap of the destination pixels
// This test pins those formulas exactly at depth 8, spot-checks
// depth 1, and pins the sprite-composite identity the game relies
// on: erase then invert of the same rect yields S & ~D.
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const scratch = 0x2F0000;
function call(trap, setup) {
  cpu.a[7] = scratch;
  for (let i = 0; i < 64; i++) cpu.w8(scratch + i, 0);
  if (setup) setup();
  palm.traps[trap](palm);
  return cpu.d[0];
}
const wP = scratch + 0x100, hP = scratch + 0x104, dP = scratch + 0x108, cP = scratch + 0x10C;
function screenMode(op, setup) {
  return call(0xA33E, () => {
    cpu.w16(scratch + 0, op);
    cpu.w32(scratch + 2, wP); cpu.w32(scratch + 6, hP);
    cpu.w32(scratch + 10, dP); cpu.w32(scratch + 14, cP);
    if (setup) setup();
  });
}
function setDepth(d) { screenMode(3, () => { cpu.w32(wP, 160); cpu.w32(hP, 160); cpu.w32(dP, d); cpu.w8(cP, d === 8 ? 1 : 0); }); }

function makeWin(w, h) {
  const winH = call(0xA1F7, () => { // WinCreateOffscreenWindow(w, h, screenFormat, &err)
    cpu.w16(scratch + 0, w); cpu.w16(scratch + 2, h); cpu.w16(scratch + 4, 1); cpu.w32(scratch + 6, scratch + 0x600);
  });
  return winH;
}
function fill(winH, vals) {
  const t = palm._windowTarget(winH);
  vals.forEach((v, i) => palm._setVal(t, i, 0, v));
  return t;
}
function readRow(winH, n) {
  const t = palm._windowTarget(winH);
  const out = [];
  for (let i = 0; i < n; i++) out.push(palm._getVal(t, i, 0));
  return out;
}
const rP = scratch + 0x700;
function copy(srcH, dstH, mode, w) {
  cpu.w16(rP + 0, 0); cpu.w16(rP + 2, 0); cpu.w16(rP + 4, w); cpu.w16(rP + 6, 1);
  call(0xA209, () => { // WinCopyRectangle(src, dst, rectP, dstX, dstY, mode)
    cpu.w32(scratch + 0, srcH); cpu.w32(scratch + 4, dstH); cpu.w32(scratch + 8, rP);
    cpu.w16(scratch + 12, 0); cpu.w16(scratch + 14, 0); cpu.w8(scratch + 16, mode);
  });
}

// ---------- depth 8: exact mode formulas ----------
setDepth(8);
{
  const SRC = [0x3C, 0xC3, 0xFF, 0x00];
  const DST = [0xF0, 0x0F, 0xAA, 0x55];
  const srcH = makeWin(4, 1);
  const dstH = makeWin(4, 1);
  check('offscreen windows created at depth 8', srcH !== 0 && dstH !== 0 && palm._windowTarget(srcH).depth === 8);
  const cases = [
    [0, [0x3C, 0xC3, 0xFF, 0x00], 'winPaint is the plain copy'],
    [1, [0x30, 0x03, 0xAA, 0x00], 'winErase = D & S'],
    [2, [0xC0, 0x0C, 0x00, 0x55], 'winMask = D & ~S'],
    [3, [0xCC, 0xCC, 0x55, 0x55], 'winInvert = D ^ S'],
    [4, [0xFC, 0xCF, 0xFF, 0x55], 'winOverlay = D | S'],
    [5, [0xC3, 0x3C, 0x00, 0xFF], 'winPaintInverse = ~S'],
  ];
  for (const [mode, want, name] of cases) {
    fill(srcH, SRC); fill(dstH, DST);
    copy(srcH, dstH, mode, 4);
    const got = readRow(dstH, 4);
    check(name, JSON.stringify(got) === JSON.stringify(want), 'mode ' + mode + ' got ' + got.map(v => '0x' + v.toString(16)).join(','));
  }
  // winSwap: fore 0xAA <-> back 0x55 on the destination only.
  call(0xA398, () => cpu.w8(scratch, 0xAA)); // WinSetForeColor
  call(0xA399, () => cpu.w8(scratch, 0x55)); // WinSetBackColor
  fill(srcH, SRC); fill(dstH, DST);
  copy(srcH, dstH, 6, 4);
  check('winSwap swaps fore/back destination pixels only',
    JSON.stringify(readRow(dstH, 4)) === JSON.stringify([0xF0, 0x0F, 0x55, 0xAA]),
    readRow(dstH, 4).map(v => '0x' + v.toString(16)).join(','));
  // The sprite composite zanac relies on: erase + invert of the
  // same rect over a uniform background B gives S & ~B.
  fill(srcH, [0xFF, 0x0F, 0xF0, 0x00]); fill(dstH, [0xE6, 0xE6, 0xE6, 0xE6]);
  copy(srcH, dstH, 1, 4); copy(srcH, dstH, 3, 4);
  check('erase+invert composite = S & ~B (sprite over background)',
    JSON.stringify(readRow(dstH, 4)) === JSON.stringify([0x19, 0x09, 0x10, 0x00]),
    readRow(dstH, 4).map(v => '0x' + v.toString(16)).join(','));
}

// ---------- depth 1: mode spot checks + winPaint unchanged ----------
setDepth(1);
{
  const srcH = makeWin(4, 1);
  const dstH = makeWin(4, 1);
  check('offscreen windows created at depth 1', srcH !== 0 && dstH !== 0 && palm._windowTarget(srcH).depth === 1);
  const cases = [
    [0, [1, 0, 1, 1], 'winPaint 1bpp plain copy (historical path)'],
    [1, [1, 0, 0, 0], 'winErase 1bpp = D & S'],
    [2, [0, 1, 0, 0], 'winMask 1bpp = D & ~S'],
    [3, [0, 1, 1, 1], 'winInvert 1bpp = D ^ S'],
    [4, [1, 1, 1, 1], 'winOverlay 1bpp = D | S'],
    [5, [0, 1, 0, 0], 'winPaintInverse 1bpp = ~S'],
  ];
  for (const [mode, want, name] of cases) {
    fill(srcH, [1, 0, 1, 1]); fill(dstH, [1, 1, 0, 0]);
    copy(srcH, dstH, mode, 4);
    const got = readRow(dstH, 4);
    check(name, JSON.stringify(got) === JSON.stringify(want), 'mode ' + mode + ' got ' + got.join(','));
  }
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
