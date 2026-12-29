'use strict';
// Parm OS ToDo 620-622 regression test (2026-12-28, rotation40
// comparison phase 2, internal 394 Japanese mode).
//
// 620 WinCopyRectangle source clipping: MineHunter-An14 passes
//     the draw window's 160x160 bounds as srcRect for every
//     small offscreen sprite blit. Parm read out-of-source
//     pixels as value 0 (white at 8bpp) and painted them, so
//     each blit whitewashed the destination south-east of the
//     sprite and the finished board was erased (55.45%
//     comparison difference). The API Reference copies "the
//     bits of the window inside the rectangle region"; outside
//     the source window the destination is untouched.
// 621 TxtParamString returns a locked movable chunk: Life
//     Balance recovers the handle (MemPtrRecoverHandle),
//     unlocks it and hands it to FldSetTextHandle for its
//     "Date Book missing" alert body. A cell-less chunk made
//     MemPtrRecoverHandle return NULL and the body vanished.
// 622 probe modalUp counts every OS modal (FrmHelp etc.):
//     MathU / MobileWrite / MEIRecogPad RakuHira were hang
//     suspects while a help dialog consumed taps.
// 623 DmWrite overlap-safe copy: Life Balance shifts its
//     sorted ID array inside one chunk with DmWrite
//     (dst = src + 8); the forward byte loop smeared the
//     first element over the rest and the app later jumped
//     through a NULL vtable (CPU fault @PC=0x2).
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const scratch = 0x2F0000;
function call(trap, setup) {
  cpu.a[7] = scratch;
  for (let i = 0; i < 64; i++) cpu.w8(scratch + i, 0);
  if (setup) setup();
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}
palm._setScreenMode(8, true);

function makeWin(w, h) {
  return call(0xA1F7, () => { // WinCreateOffscreenWindow
    cpu.w16(scratch + 0, w); cpu.w16(scratch + 2, h);
    cpu.w16(scratch + 4, 1); cpu.w32(scratch + 6, scratch + 0x600);
  });
}
function fillAll(winH, v) {
  const t = palm._windowTarget(winH);
  for (let y = 0; y < t.h; y++) for (let x = 0; x < t.w; x++) palm._setVal(t, x, y, v);
}
function get(winH, x, y) { return palm._getVal(palm._windowTarget(winH), x, y); }
const rP = scratch + 0x700;
function copyRect(srcH, dstH, rx, ry, rw, rh, dx, dy, mode) {
  cpu.w16(rP + 0, rx & 0xFFFF); cpu.w16(rP + 2, ry & 0xFFFF);
  cpu.w16(rP + 4, rw); cpu.w16(rP + 6, rh);
  call(0xA209, () => { // WinCopyRectangle
    cpu.w32(scratch + 0, srcH); cpu.w32(scratch + 4, dstH);
    cpu.w32(scratch + 8, rP);
    cpu.w16(scratch + 12, dx & 0xFFFF); cpu.w16(scratch + 14, dy & 0xFFFF);
    cpu.w8(scratch + 16, mode || 0);
  });
}

// ---- 620: oversize srcRect (MineHunter mechanism) ----
{
  const srcH = makeWin(3, 3), dstH = makeWin(8, 8);
  fillAll(srcH, 0x11); fillAll(dstH, 0x77);
  copyRect(srcH, dstH, 0, 0, 160, 160, 2, 2, 0);
  check('620: sprite pixels copied', get(dstH, 2, 2) === 0x11 && get(dstH, 4, 4) === 0x11);
  check('620: south-east of sprite untouched (no whitewash)',
    get(dstH, 5, 5) === 0x77 && get(dstH, 7, 7) === 0x77 && get(dstH, 5, 2) === 0x77);
  // Negative origin: destination shifts by the clipped amount.
  fillAll(dstH, 0x77);
  copyRect(srcH, dstH, -1, -2, 3, 3, 2, 2, 0);
  check('620: negative src origin shifts destination',
    get(dstH, 3, 4) === 0x11 && get(dstH, 4, 4) === 0x11 && get(dstH, 2, 2) === 0x77);
  // Fully outside: no-op.
  fillAll(dstH, 0x77);
  copyRect(srcH, dstH, 10, 10, 4, 4, 0, 0, 0);
  check('620: fully outside srcRect is a no-op', get(dstH, 0, 0) === 0x77 && get(dstH, 7, 7) === 0x77);
  // Combine mode: out-of-source must not combine either.
  fillAll(dstH, 0x77);
  copyRect(srcH, dstH, 0, 0, 160, 160, 0, 0, 1); // winErase = D & S
  check('620: winErase combines inside source only',
    get(dstH, 0, 0) === (0x77 & 0x11) && get(dstH, 5, 5) === 0x77);
}

// ---- 621: TxtParamString movable locked chunk ----
{
  const tplP = scratch + 0x800, parP = scratch + 0x840;
  palm.writeStr(tplP, 'Missing ^0 here');
  palm.writeStr(parP, 'Date Book');
  cpu.d[2] = 26; // TxtParamString selector
  const ptr = call(0xA2AB, () => {
    cpu.w32(scratch + 0, tplP); cpu.w32(scratch + 4, parP);
    cpu.w32(scratch + 8, 0); cpu.w32(scratch + 12, 0); cpu.w32(scratch + 16, 0);
  });
  check('621: substituted string returned', ptr !== 0 && palm.readStr(ptr) === 'Missing Date Book here',
    ptr ? palm.readStr(ptr) : 'NULL');
  const handle = call(0xA014, () => cpu.w32(scratch + 0, ptr)); // MemPtrRecoverHandle
  check('621: MemPtrRecoverHandle returns a handle', handle !== 0);
  const unlockErr = call(0xA022, () => cpu.w32(scratch + 0, handle)); // MemHandleUnlock
  check('621: MemHandleUnlock succeeds', unlockErr === 0, 'err=' + unlockErr);
  // Documented release path on a fresh result.
  cpu.d[2] = 26;
  const ptr2 = call(0xA2AB, () => {
    cpu.w32(scratch + 0, tplP); cpu.w32(scratch + 4, parP);
    cpu.w32(scratch + 8, 0); cpu.w32(scratch + 12, 0); cpu.w32(scratch + 16, 0);
  });
  const freeErr = call(0xA012, () => cpu.w32(scratch + 0, ptr2)); // MemPtrFree
  check('621: MemPtrFree on the result succeeds', freeErr === 0, 'err=' + freeErr);
}

// ---- 622: probe modalUp covers all OS modals ----
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'tools', 'compare', 'probe-candidates.js'), 'utf8');
  const m = src.match(/function modalUp\(\) \{([\s\S]*?)\n  \}/);
  const body = m ? m[1] : '';
  const names = ['helpDlg', 'popList', 'selDay', 'selTime', 'selFont',
    'selSec', 'selColor', 'phoneLookup', 'catEdit'];
  check('622: modalUp counts help/selector modals',
    names.every(n => body.includes('palm.' + n)),
    names.filter(n => !body.includes('palm.' + n)).join(','));
}

// ---- 623: DmWrite overlapping copy ----
{
  const cell = call(0xA01E, () => cpu.w32(scratch + 0, 64)); // MemHandleNew
  const ptr = call(0xA021, () => cpu.w32(scratch + 0, cell)); // MemHandleLock
  const ids = [0x11, 0x22, 0x33];
  ids.forEach((v, i) => { for (let j = 0; j < 8; j++) cpu.w8(ptr + 4 + i * 8 + j, v); });
  // Shift [11,22,33] one slot later inside the same chunk.
  const err = call(0xA076, () => { // DmWrite(ptr, 12, ptr + 4, 24)
    cpu.w32(scratch + 0, ptr); cpu.w32(scratch + 4, 12);
    cpu.w32(scratch + 8, ptr + 4); cpu.w32(scratch + 12, 24);
  });
  const got = [0, 1, 2].map(i => cpu.r8(ptr + 12 + i * 8));
  check('623: DmWrite dst>src overlap shifts without smearing',
    err === 0 && JSON.stringify(got) === JSON.stringify(ids), got.join(','));
  // Shift back down (dst < src).
  const err2 = call(0xA076, () => {
    cpu.w32(scratch + 0, ptr); cpu.w32(scratch + 4, 4);
    cpu.w32(scratch + 8, ptr + 12); cpu.w32(scratch + 12, 24);
  });
  const got2 = [0, 1, 2].map(i => cpu.r8(ptr + 4 + i * 8));
  check('623: DmWrite dst<src overlap shifts without smearing',
    err2 === 0 && JSON.stringify(got2) === JSON.stringify(ids), got2.join(','));
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
