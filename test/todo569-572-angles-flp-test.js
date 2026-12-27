'use strict';
require('./fixture-guard').need('testapp/Angles.prc');
/* ToDo 569/572 (internal 370 comparison + monkey test, 2026-12-25):
 *
 * 569 Angles grey: the comparison test showed green buttons /
 * blue text on the reference emulator but grey on Parm. Angles
 * decides colour vs grayscale from the ROM version as a double:
 * (double)major + (double)minor / 10 >= 3.5. The compiled code
 * reads the _d_div result through A0 (the CodeWarrior
 * struct-return convention: a double-returning FlpEmDispatch op
 * leaves the hidden result pointer in A0, as the Fpl traps'
 * fplRet already did). Parm's FlpEmDispatch stored through the
 * pointer but left A0 stale, so the version came out 3.0, the
 * app took its grayscale path and called WinScreenMode(Set,
 * depth 8, enableColor=false). Parm's own colour declarations
 * were correct all along (WinScreenMode Get: 160x160x8 colour,
 * GetSupportedDepths 0x8B, GetSupportsColor true,
 * FtrGet('psys',1) = 0x03503000); the app never reached them
 * because the version comparison failed first.
 *
 * 572 Angles suspected hang (3 in the 1M run, 2 in the rerun):
 * same root cause. The game-exit wait loop spins while
 * ((double)elapsed / span < 1.0), reading the _d_utod result
 * through A0; with A0 stale the ratio never reached 1.0, so
 * after HOME in the game form (1300) the app never returned to
 * EvtGetEvent. Fix: every double-returning FlpEmDispatch
 * selector (7-11, 13, 15, 16, 50-54) leaves A0 = result
 * pointer. Documented ABI basis: FloatMgr.h sysFloatEm_*
 * selector numbering; the struct-return-in-A0 convention is
 * the one the ROM/CodeWarrior glue uses (see fplRet).
 *
 * 570 ABPb_fivejive halt/ErrThrow and 571 StarCommand bad EA
 * are analysed in the work record; no Parm change here (570:
 * PocketC appStop throw before its VM ErrTry, DA-list modal
 * resident over the starting app -- the uncaught-ErrThrow
 * fatal stop from ToDo 560/561 working as designed; 571:
 * form-handler jump-table thunk overwritten with tile data in
 * accumulated monkey state, single-app runs clean). */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const SYS = new Uint8Array(fs.readFileSync(
  path.join(__dirname, '../bundleApp/System.prc')));
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function run(cpu, palm, n) {
  for (let i = 0; i < n && !cpu.halted && !palm.appExited; i++) {
    try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
  }
}

// --- direct ABI: double-returning FlpEmDispatch leaves A0 = resP ---
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  const scratch = 0x2F0000, resP = scratch + 0x100;
  const dv = new DataView(new ArrayBuffer(8));
  const putD = (off, v) => {
    dv.setFloat64(0, v);
    cpu.w32(scratch + off, dv.getUint32(0));
    cpu.w32(scratch + off + 4, dv.getUint32(4));
  };
  const getD = (p) => {
    dv.setUint32(0, cpu.r32(p) >>> 0);
    dv.setUint32(4, cpu.r32(p + 4) >>> 0);
    return dv.getFloat64(0);
  };
  cpu.a[7] = scratch;
  // _d_div (sel 54): 5.0 / 10.0, result read back through A0
  // exactly as Angles' ROM-version computation does.
  cpu.a[0] = 0x12345678; // stale A0 must not survive
  cpu.w32(scratch + 0, resP); putD(4, 5.0); putD(12, 10.0);
  cpu.d[2] = 54;
  palm.traps[0xA306](palm);
  check('569 _d_div leaves A0 = hidden result pointer',
    (cpu.a[0] >>> 0) === resP, 'a0=0x' + (cpu.a[0] >>> 0).toString(16));
  check('569 _d_div result through A0 is 0.5',
    getD(cpu.a[0] >>> 0) === 0.5, 'got ' + getD(cpu.a[0] >>> 0));
  // _d_utod (sel 7): the 572 wait-loop conversion.
  cpu.a[0] = 0x12345678;
  cpu.w32(scratch + 0, resP); cpu.w32(scratch + 4, 42);
  cpu.d[2] = 7;
  palm.traps[0xA306](palm);
  check('572 _d_utod leaves A0 = hidden result pointer, value 42.0',
    (cpu.a[0] >>> 0) === resP && getD(cpu.a[0] >>> 0) === 42,
    'a0=0x' + (cpu.a[0] >>> 0).toString(16) + ' v=' + getD(resP));
  // _d_add (sel 51)
  cpu.a[0] = 0x12345678;
  cpu.w32(scratch + 0, resP); putD(4, 3.0); putD(12, 0.5);
  cpu.d[2] = 51;
  palm.traps[0xA306](palm);
  check('569 _d_add leaves A0 = result pointer, 3.0 + 0.5 = 3.5',
    (cpu.a[0] >>> 0) === resP && getD(cpu.a[0] >>> 0) === 3.5,
    'v=' + getD(resP));
}

// --- Angles itself: colour path + game HOME exit ---
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm,
    new Uint8Array(fs.readFileSync(
      path.join(__dirname, '../testapp/Angles.prc'))),
    { systemBytes: SYS });
  run(cpu, palm, 2000000);
  check('569 Angles boots to form 1000 in colour mode (depth 8, colour on)',
    palm.activeForm && palm.activeForm.id === 1000 &&
    palm.screenDepth === 8 && palm.screenColor === true,
    'form=' + (palm.activeForm && palm.activeForm.id) +
    ' depth=' + palm.screenDepth + ' colour=' + palm.screenColor);
  check('569 Angles error log empty', palm.errorLog.length === 0,
    JSON.stringify(palm.errorLog.map(e => e.detail)));
  // New Game button (52,45,50x10) -> game form 1300.
  cpu.mem[0xFF0000] = 1; cpu.w16(0xFF0002, 77); cpu.w16(0xFF0004, 50);
  run(cpu, palm, 500000);
  cpu.mem[0xFF0000] = 0;
  run(cpu, palm, 2000000);
  check('572 Angles New Game reaches game form 1300',
    palm.activeForm && palm.activeForm.id === 1300,
    'form=' + (palm.activeForm && palm.activeForm.id));
  // HOME in the game: the exit wait loop must finish and the
  // app must exit (was: spin in FlpEmDispatch/TimGetTicks,
  // never returning to EvtGetEvent).
  cpu.mem[0xFF0006] = 1; run(cpu, palm, 700000);
  cpu.mem[0xFF0006] = 0; run(cpu, palm, 3000000);
  check('572 Angles HOME from game exits cleanly, no fatal, no errors',
    palm.appExited === true && !palm.fatalStop &&
    palm.errorLog.length === 0,
    'exited=' + palm.appExited + ' fatal=' + palm.fatalStop +
    ' form=' + (palm.activeForm && palm.activeForm.id) +
    ' log=' + JSON.stringify(palm.errorLog.map(e => e.detail)));
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
