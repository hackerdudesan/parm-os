'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDos 208-214 (internal 242 1M-input monkey run findings,
 * §4-305; user instruction 2026-12-12 「みんな調査して」
 * 「未実装トラップはすべて自動で実装をToDoに追加してね」).
 *
 * 208 $A00E MemHeapCompact (Candy Train x226): documented
 *     `Err MemHeapCompact(UInt16 heapID)`; Parm's heap coalesces
 *     on free, so it is a no-op returning errNone.
 * 209 $A3AC UIPickColor (Pyramid x1): documented
 *     `Boolean UIPickColor(IndexedColorType *indexP,
 *     RGBColorType *rgbP, UIPickColorStartType start,
 *     const Char *titleP, const Char *tipP)` with
 *     UIPickColorStartPalette=0 / UIPickColorStartRGB=1
 *     (UIControls.h). Modal palette/RGB dialog (selColor).
 * 210 $A3CE SecVerifyPW (Memo2 x1): documented
 *     `Boolean SecVerifyPW(privateRecordViewEnum newSecLevel)`;
 *     no password system = no prompt, pref changes, true.
 * 211 CPU ADDX.L/SUBX.L C/X: mask 0xFFFFFFFF is signed -1 in
 *     JS, so (v & mask) sign-extended and carry never set
 *     (AcidFreeCell fault). Memory form called undefined
 *     readMem/writeMem; byte form through A7 steps by 2.
 * 212 DmSeekRecordInCategory: the search begins WITH the
 *     record at index and decrements offset on each match
 *     (SDK Reference p.534), so offset 0 finds the first match
 *     at/after the start even when the start is not in the
 *     category, and offset N is the (N+1)-th match counting
 *     the start. The old step-first counting landed one record
 *     early from a non-category start (Todo2 "Record not
 *     found" / Memo2 "Bad record" candidate).
 * 213 NeiroDb stack cleanup is pinned in test/db-test.js.
 * 214 Weasel fault after AcidFreeCell on the persistent
 *     switch: Acid writes through NULL into low memory;
 *     Weasel's exit returns through address 0 and slides over
 *     zeroed low memory to the exit sentinel, executing
 *     Acid's residue when resetAppSession left it in place.
 *     resetAppSession now clears low RAM like the recreate
 *     path. (Acid's NULL write itself comes from the still
 *     unimplemented MemChunkNew $A011, recorded as ToDo 216.)
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp, parsePrc, parseDbImage } = require('../prcloader.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm._setScreenMode(8, true);

// Direct trap dispatch through the stack ABI (A7 at arg 1).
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
  trapName(0xA00E) === 'MemHeapCompact' &&
  trapName(0xA3AC) === 'UIPickColor' &&
  trapName(0xA3CE) === 'SecVerifyPW',
  [trapName(0xA00E), trapName(0xA3AC), trapName(0xA3CE)].join(','));

// ---- 208 MemHeapCompact ----
for (const heapID of [0, 1, 2, 99]) {
  check('MemHeapCompact(' + heapID + ') returns errNone',
    (callTrap(0xA00E, [heapID]) & 0xFFFF) === 0);
}
check('MemHeapCompact logs no unimplemented trap', palm.trapLog.length === 0);

// ---- 210 SecVerifyPW ----
for (const [level, label] of [[2, 'hide'], [1, 'mask'], [0, 'show']]) {
  check('SecVerifyPW(' + label + ') returns true',
    (callTrap(0xA3CE, [level]) & 0xFFFF) === 1);
  check('SecVerifyPW(' + label + ') sets prefShowPrivateRecords',
    (callTrap(0xA2D1, [41 << 8]) >>> 0) === level); // PrefGetPreference(41)
}
check('SecVerifyPW(invalid) returns false and keeps pref',
  (callTrap(0xA3CE, [7]) & 0xFFFF) === 0 &&
  (callTrap(0xA2D1, [41 << 8]) >>> 0) === 0);

// ---- 209 UIPickColor ----
const PEN = 0xFF0000;
function penTap(x, y) {
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  palm._pollSelectColor();
  cpu.mem[PEN] = 0;
  palm._pollSelectColor();
}
{
  const indexP = palm.heap.alloc(4), rgbP = palm.heap.alloc(4);
  const titleP = palm.heap.alloc(16);
  palm.writeStr(titleP, 'Pick');
  cpu.w8(indexP, 0);
  cpu.w8(rgbP, 0); cpu.w8(rgbP + 1, 0); cpu.w8(rgbP + 2, 0); cpu.w8(rgbP + 3, 0);
  // start = UIPickColorStartPalette (0)
  callTrap(0xA3AC, [hi(indexP), lo(indexP), hi(rgbP), lo(rgbP), 0,
                    hi(titleP), lo(titleP), 0, 0]);
  check('UIPickColor opens palette dialog and suspends',
    !!palm.selColor && palm.selColor.mode === 'palette' && cpu.suspended);
  check('selColor is modal-active', palm._modalActive() === true);
  const L = palm._selColorLayout();
  // Tap cell 200, then OK.
  const cx = L.grid.x + (200 % L.grid.cols) * L.grid.pitchX + 1;
  const cy = L.grid.y + ((200 / L.grid.cols) | 0) * L.grid.pitchY + 1;
  penTap(cx, cy);
  check('palette tap selects cell 200', palm.selColor.sel === 200,
    'sel=' + palm.selColor.sel);
  penTap(L.ok.x + 5, L.ok.y + 5);
  check('OK resolves the dialog', !!palm.selColor.result && !cpu.suspended);
  const ret = callTrap(0xA3AC, [hi(indexP), lo(indexP), hi(rgbP), lo(rgbP), 0,
                                hi(titleP), lo(titleP), 0, 0]);
  check('UIPickColor OK returns true', (ret & 0xFFFF) === 1);
  check('indexP receives the chosen index', cpu.r8(indexP) === 200);
  const pal = palm._sysPalette()[200];
  check('rgbP receives index + RGB of the palette entry',
    cpu.r8(rgbP) === 200 && cpu.r8(rgbP + 1) === pal[0] &&
    cpu.r8(rgbP + 2) === pal[1] && cpu.r8(rgbP + 3) === pal[2],
    [cpu.r8(rgbP), cpu.r8(rgbP + 1), cpu.r8(rgbP + 2), cpu.r8(rgbP + 3)].join(','));
  check('dialog dismissed after OK', palm.selColor === null);
}
{
  // rgbP only + start RGB: sliders; Cancel leaves outputs alone.
  const rgbP = palm.heap.alloc(4);
  cpu.w8(rgbP, 9); cpu.w8(rgbP + 1, 255); cpu.w8(rgbP + 2, 0); cpu.w8(rgbP + 3, 0);
  callTrap(0xA3AC, [0, 0, hi(rgbP), lo(rgbP), 1, 0, 0, 0, 0]);
  check('UIPickColor with indexP NULL opens RGB dialog',
    !!palm.selColor && palm.selColor.mode === 'rgb');
  const L = palm._selColorLayout();
  penTap(L.cancel.x + 5, L.cancel.y + 5);
  const ret = callTrap(0xA3AC, [0, 0, hi(rgbP), lo(rgbP), 1, 0, 0, 0, 0]);
  check('UIPickColor Cancel returns false', (ret & 0xFFFF) === 0);
  check('Cancel leaves rgbP untouched',
    cpu.r8(rgbP) === 9 && cpu.r8(rgbP + 1) === 255);
}
{
  // indexP only: palette only, no switch button hit.
  const indexP = palm.heap.alloc(4);
  cpu.w8(indexP, 3);
  callTrap(0xA3AC, [hi(indexP), lo(indexP), 0, 0, 1, 0, 0, 0, 0]);
  check('UIPickColor with rgbP NULL opens palette even for start=RGB',
    !!palm.selColor && palm.selColor.mode === 'palette' && palm.selColor.sel === 3);
  const L = palm._selColorLayout();
  penTap(L.ok.x + 5, L.ok.y + 5);
  const ret = callTrap(0xA3AC, [hi(indexP), lo(indexP), 0, 0, 1, 0, 0, 0, 0]);
  check('palette-only OK returns true, index unchanged',
    (ret & 0xFFFF) === 1 && cpu.r8(indexP) === 3);
}

// ---- 211 ADDX/SUBX ----
{
  const runCpu = (op, setup) => {
    const c = new CPU68K();
    c.mem[0x1000] = op >> 8; c.mem[0x1001] = op & 0xFF;
    c.mem[0x1002] = 0x4E; c.mem[0x1003] = 0x75; // RTS
    c.a[7] = 0x8000; c.w32(0x8000, 0x2000);
    c.mem[0x2000] = 0x60; c.mem[0x2001] = 0xFE;
    setup(c);
    c.pc = 0x1000;
    for (let i = 0; i < 10 && c.pc !== 0x2000; i++) c.step();
    return c;
  };
  const ADDX = (dy, size, rm, dx) => 0xD000 | (dy << 9) | 0x100 | (size << 6) | (rm << 3) | dx;
  const SUBX = (dy, size, rm, dx) => 0x9000 | (dy << 9) | 0x100 | (size << 6) | (rm << 3) | dx;
  let c = runCpu(ADDX(0, 2, 0, 1), x => { x.d[0] = 0xFFFFFFFF; x.d[1] = 1; x.sr &= ~0x10; });
  check('ADDX.L 0xFFFFFFFF+1 wraps and sets C/X',
    (c.d[0] >>> 0) === 0 && (c.sr & 0x11) === 0x11,
    'd0=' + (c.d[0] >>> 0).toString(16) + ' sr=' + c.sr.toString(16));
  c = runCpu(ADDX(0, 2, 0, 1), x => { x.d[0] = 0x80000000; x.d[1] = 0x80000000; x.sr &= ~0x10; });
  check('ADDX.L top-bit operands set C/X and V',
    (c.d[0] >>> 0) === 0 && (c.sr & 0x13) === 0x13);
  c = runCpu(SUBX(0, 2, 0, 1), x => { x.d[0] = 0; x.d[1] = 1; x.sr &= ~0x10; });
  check('SUBX.L 0-1 borrows and sets C/X',
    (c.d[0] >>> 0) === 0xFFFFFFFF && (c.sr & 0x11) === 0x11);
  c = runCpu(SUBX(0, 2, 0, 1), x => { x.d[0] = 0x80000000; x.d[1] = 1; x.sr &= ~0x10; });
  check('SUBX.L top-bit minuend does not borrow',
    (c.d[0] >>> 0) === 0x7FFFFFFF && (c.sr & 0x11) === 0);
  // Memory form -(A1),-(A0) long.
  c = runCpu(ADDX(0, 2, 1, 1), x => {
    x.a[0] = 0x9004; x.a[1] = 0x9104;
    x.w32(0x9000, 0xFFFFFFFF); x.w32(0x9100, 2); x.sr |= 0x10;
  });
  check('ADDX.L -(A1),-(A0) memory form',
    (c.r32(0x9000) >>> 0) === 2 && c.a[0] === 0x9000 && c.a[1] === 0x9100 &&
    (c.sr & 0x11) === 0x11,
    'mem=' + c.r32(0x9000).toString(16));
  // Byte form through A7 predecrements by 2.
  c = runCpu(ADDX(7, 0, 1, 0), x => {
    x.a[7] = 0x8000; x.a[0] = 0x9101;
    x.w8(0x7FFE, 0x10); x.w8(0x9100, 0x20); x.sr &= ~0x10;
  });
  check('ADDX.B -(A0),-(A7) steps A7 by 2',
    c.a[7] === 0x8002 && c.r8(0x7FFE) === 0x30, // RTS then pops 4 more
    'a7=' + c.a[7].toString(16) + ' byte=' + c.r8(0x7FFE).toString(16));
}

// ---- 212 DmSeekRecordInCategory ----
{
  const db = palm._createDb('SeekTestDB', 0x7365656B, 0x64617461, false);
  // categories:        idx0  idx1  idx2(del) idx3  idx4  idx5
  db.records = [1, 2, 2, 2, 1, 2].map((cat, i) => ({
    attr: cat | (i === 2 ? 0x80 : 0), cell: 1, uniqueID: i + 1,
  }));
  const ref = palm._openDb(db, { provenance: 'dm-open-ref' });
  const indexP = palm.heap.alloc(4);
  const seek = (start, offset, dir, cat) => {
    cpu.w16(indexP, start);
    const err = callTrap(0xA073,
      [hi(ref), lo(ref), hi(indexP), lo(indexP), offset, dir, cat]) & 0xFFFF;
    return { err, index: cpu.r16(indexP) };
  };
  let r = seek(0, 0, 1, 2);
  check('seek fwd offset0 from non-category start finds first match',
    r.err === 0 && r.index === 1, JSON.stringify(r));
  r = seek(0, 1, 1, 2);
  check('seek fwd offset1 from non-category start skips first match',
    r.err === 0 && r.index === 3, JSON.stringify(r));
  r = seek(1, 0, 1, 2);
  check('seek fwd offset0 from category start stays',
    r.err === 0 && r.index === 1, JSON.stringify(r));
  r = seek(1, 1, 1, 2);
  check('seek fwd offset1 from category start finds next',
    r.err === 0 && r.index === 3, JSON.stringify(r));
  r = seek(4, 0, 0xFFFF, 2);
  check('seek back offset0 from non-category start finds first match',
    r.err === 0 && r.index === 3, JSON.stringify(r));
  r = seek(4, 1, 0xFFFF, 2);
  check('seek back offset1 from non-category start skips first match',
    r.err === 0 && r.index === 1, JSON.stringify(r));
  r = seek(0xFFFF, 1, 0xFFFF, 2);
  check('seek back from dmMaxRecordIndex counts from the last record',
    r.err === 0 && r.index === 3, JSON.stringify(r));
  r = seek(0, 10, 1, 2);
  check('failed seek returns dmErrSeekFailed, index at farthest match',
    r.err === 0x0215 && r.index === 5, JSON.stringify(r));
  r = seek(0, 0, 1, 7);
  check('seek with no match fails, index untouched',
    r.err === 0x0215 && r.index === 0, JSON.stringify(r));
  r = seek(0, 2, 1, 0xFF);
  check('seek dmAllCategories counts every live record',
    r.err === 0 && r.index === 3, JSON.stringify(r));
}

// ---- 214 AcidFreeCell -> Weasel persistent switch ----
{
  const ROOT = path.join(__dirname, '..');
  const load = f => new Uint8Array(fs.readFileSync(path.join(ROOT, f)));
  const SYS = load('bundleApp/System.prc');
  const EMB = [load('bundleApp/Launcher.prc'), load('testapp/AcidFreeCell.prc'),
               load('testapp/Weasel.prc')];
  let cpu2 = new CPU68K(), palm2 = new PalmOS(cpu2), vnow = Date.now();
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
  const tap = (x, y) => {
    cpu2.mem[PEN] = 1; cpu2.w16(PEN + 2, x); cpu2.w16(PEN + 4, y);
    runIdle(500000, 60000);
    cpu2.mem[PEN] = 0;
    runIdle(500000, 60000);
  };
  launchApp(cpu2, palm2, EMB[1],
    { systemBytes: SYS, installedApps: EMB, embeddedApps: EMB });
  runIdle(2500000, 200000);
  for (const [x, y] of [[80, 80], [20, 40], [140, 40]]) tap(x, y);
  const opts = {
    installedPrCs: EMB.map(b => parseDbImage(b)),
    nextPrc: parsePrc(EMB[2]), systemPrc: parsePrc(SYS),
  };
  const can = palm2.canResetAppSession(opts);
  check('persistent switch to Weasel is allowed', can.ok,
    JSON.stringify(can.reasons));
  const reset = palm2.resetAppSession(opts);
  check('resetAppSession succeeds', reset.ok);
  check('low RAM is cleared by the reset',
    cpu2.mem.slice(0, 0x2000).every(b => b === 0));
  palm2._setScreenMode(8, true);
  launchApp(cpu2, palm2, EMB[2],
    { systemBytes: SYS, installedApps: EMB, embeddedApps: EMB });
  runIdle(2500000, 200000);
  check('Weasel shows its ZLib error form',
    palm2.activeForm && palm2.activeForm.id === 9785 && !cpu2.error,
    'form=' + (palm2.activeForm && palm2.activeForm.id) + ' err=' + cpu2.error);
  tap(17, 147); // OK
  check('Weasel OK exits cleanly (no CPU fault)',
    palm2.appExited && !cpu2.error && cpu2.pc === 0x2002,
    'exited=' + palm2.appExited + ' err=' + cpu2.error +
    ' pc=0x' + (cpu2.pc >>> 0).toString(16));
}

console.log(fails === 0 ? 'TODO208-214 ALL PASS' :
  ('TODO208-214 FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
