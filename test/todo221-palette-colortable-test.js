'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 221: $A374 HwrDisplayPalette + $A3E0 BmpGetColortable
 * (AcidFreeCell, surfaced on the user's phone 2026-12-13;
 * user instruction 「そのままToDo 221に着手して」).
 *
 * $A3E0 documented prototype (Bitmap.h):
 *   ColorTableType *BmpGetColortable(BitmapType *bitmapP)
 * ColorTableType is a UInt16 numEntries followed by that many
 * RGBColorType {index,r,g,b} entries, stored after the 16-byte
 * BitmapType header when the hasColorTable flag (0x4000) is
 * set; a bitmap without a table returns NULL.
 *
 * $A374 is the HAL display-layer trap WinPalette forwards to;
 * the public SDK headers only number it (CoreTraps.h), with no
 * prototype. Its shape is WinPalette's --
 *   Err HwrDisplayPalette(UInt8 operation, Int16 startIndex,
 *                         UInt16 paletteEntries,
 *                         RGBColorType *tableP)
 * operation 0=get / 1=set / 2=set-to-default -- verified
 * against AcidFreeCell's call sites (operation=1, e.g.
 * startIndex 0 count 224, startIndex 246 count 2).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm._setScreenMode(8, true);

const scratch = 0x80000;
function callTrap(word, words) {
  words.forEach((w, i) => cpu.w16(scratch + i * 2, w & 0xFFFF));
  cpu.a[7] = scratch;
  cpu.pc = scratch + 0x100;
  cpu.d[0] = 0x5A5A;
  palm.dispatch(word & 0xFFF);
  return cpu.d[0] >>> 0;
}
const hi = (v) => (v >>> 16) & 0xFFFF, lo = (v) => v & 0xFFFF;

check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);
check('trap names resolve',
  trapName(0xA374) === 'HwrDisplayPalette' &&
  trapName(0xA3E0) === 'BmpGetColortable',
  trapName(0xA374) + '/' + trapName(0xA3E0));

// ---- HwrDisplayPalette set/get round trip (AcidFreeCell shape) ----
{
  const table = scratch + 0x400;
  // set entries 246,247 (operation byte rides the high byte)
  const set = [[246, 0x11, 0x22, 0x33], [247, 0x44, 0x55, 0x66]];
  set.forEach((e, i) => e.forEach((b, j) => cpu.w8(table + i * 4 + j, b)));
  const err = callTrap(0xA374, [0x0100, 246, 2, hi(table), lo(table)]);
  check('HwrDisplayPalette set returns errNone', (err & 0xFFFF) === 0);
  // read back through WinPalette: same display palette
  const out = scratch + 0x500;
  for (let i = 0; i < 8; i++) cpu.w8(out + i, 0);
  callTrap(0xA39D, [0x0000, 246, 2, hi(out), lo(out)]);
  check('WinPalette get sees HwrDisplayPalette entries',
    cpu.r8(out) === 246 && cpu.r8(out + 1) === 0x11 &&
    cpu.r8(out + 2) === 0x22 && cpu.r8(out + 3) === 0x33 &&
    cpu.r8(out + 4) === 247 && cpu.r8(out + 5) === 0x44 &&
    cpu.r8(out + 6) === 0x55 && cpu.r8(out + 7) === 0x66);
  // and the reverse: HwrDisplayPalette get
  const out2 = scratch + 0x600;
  for (let i = 0; i < 8; i++) cpu.w8(out2 + i, 0);
  callTrap(0xA374, [0x0000, 246, 2, hi(out2), lo(out2)]);
  check('HwrDisplayPalette get reads the entries back',
    cpu.r8(out2 + 1) === 0x11 && cpu.r8(out2 + 5) === 0x44);
  // set-to-default restores the standard palette entry
  callTrap(0xA374, [0x0200, 0, 0, 0, 0]);
  const out3 = scratch + 0x700;
  callTrap(0xA374, [0x0000, 246, 1, hi(out3), lo(out3)]);
  check('HwrDisplayPalette set-to-default restores entry 246',
    !(cpu.r8(out3 + 1) === 0x11 && cpu.r8(out3 + 2) === 0x22),
    [cpu.r8(out3 + 1), cpu.r8(out3 + 2), cpu.r8(out3 + 3)].join(','));
}

// ---- BmpGetColortable ----
{
  // BmpCreate(8, 8, depth 8, paletteP, errP) with a 2-entry table
  const pal = scratch + 0x800, errP = scratch + 0x900;
  cpu.w16(pal, 2);
  [5, 0xAA, 0xBB, 0xCC, 6, 0xDD, 0xEE, 0xFF]
    .forEach((b, i) => cpu.w8(pal + 2 + i, b));
  const bmp = callTrap(0xA3DD, [8, 8, 0x0800, hi(pal), lo(pal), hi(errP), lo(errP)]);
  check('BmpCreate with palette succeeds', bmp !== 0 && cpu.r16(errP) === 0,
    'bmp=0x' + bmp.toString(16));
  const ct = callTrap(0xA3E0, [hi(bmp), lo(bmp)]);
  check('BmpGetColortable returns the in-bitmap table',
    ct === bmp + 16 && cpu.r16(ct) === 2 &&
    cpu.r8(ct + 2) === 5 && cpu.r8(ct + 3) === 0xAA &&
    cpu.r8(ct + 6) === 6 && cpu.r8(ct + 9) === 0xFF,
    'ct=0x' + ct.toString(16));
  check('BmpSize counts header + table + bits',
    callTrap(0xA3E1, [hi(bmp), lo(bmp)]) === 16 + 2 + 2 * 4 + 8 * 8);
  check('BmpGetBits skips the table',
    callTrap(0xA376, [hi(bmp), lo(bmp)]) === bmp + 16 + 2 + 2 * 4);
  callTrap(0xA3DE, [hi(bmp), lo(bmp)]); // BmpDelete

  const bmp2 = callTrap(0xA3DD, [8, 8, 0x0800, 0, 0, hi(errP), lo(errP)]);
  check('BmpGetColortable without a table returns NULL',
    bmp2 !== 0 && callTrap(0xA3E0, [hi(bmp2), lo(bmp2)]) === 0);
  callTrap(0xA3DE, [hi(bmp2), lo(bmp2)]);
  check('BmpGetColortable(NULL) returns NULL',
    callTrap(0xA3E0, [0, 0]) === 0);
  check('no unimplemented traps logged', palm.trapLog.length === 0,
    JSON.stringify(palm.trapLog));
}

// ---- AcidFreeCell end to end (grid taps reach the palette path) ----
{
  const ROOT = path.join(__dirname, '..');
  const load = f => new Uint8Array(fs.readFileSync(path.join(ROOT, f)));
  const SYS = load('bundleApp/System.prc');
  const EMB = [load('bundleApp/Launcher.prc'), load('testapp/AcidFreeCell.prc')];
  const cpu2 = new CPU68K(), palm2 = new PalmOS(cpu2);
  let vnow = Date.now();
  palm2.nowFn = () => vnow;
  palm2._setScreenMode(8, true);
  const run = (n) => {
    for (let i = 0; i < n && !cpu2.error; i++) {
      if (cpu2.suspended) { cpu2.step(); vnow += 5; i += 8191; continue; }
      try { cpu2.step(); } catch (e) { cpu2.error = e.message; break; }
      if ((i & 8191) === 0) vnow += 5;
      if (palm2.appExited) break;
    }
  };
  const runIdle = (max, min) => {
    let done = 0, idle = 0;
    while (done < max && !cpu2.error && !palm2.appExited) {
      const chunk = Math.min(50000, max - done);
      run(chunk); done += chunk;
      if (cpu2.suspended && done >= (min || 0)) { if (++idle >= 2) break; }
      else idle = 0;
    }
  };
  const PEN = 0xFF0000;
  const tap = (x, y) => {
    cpu2.mem[PEN] = 1; cpu2.w16(PEN + 2, x); cpu2.w16(PEN + 4, y);
    runIdle(500000, 60000);
    cpu2.mem[PEN] = 0;
    runIdle(500000, 60000);
  };
  launchApp(cpu2, palm2, EMB[1],
    { systemBytes: SYS, installedApps: EMB, embeddedApps: EMB });
  runIdle(2500000, 200000);
  for (let y = 10; y < 160; y += 15)
    for (let x = 10; x < 160; x += 15) tap(x, y);
  check('AcidFreeCell grid taps: no CPU fault', !cpu2.error,
    'err=' + cpu2.error);
  check('AcidFreeCell hits no unimplemented traps',
    palm2.trapLog.length === 0, JSON.stringify(palm2.trapLog.slice(0, 3)));
}

console.log(fails === 0 ? 'TODO221 ALL PASS' : ('TODO221 FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
