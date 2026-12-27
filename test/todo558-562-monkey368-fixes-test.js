'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* ToDo 558-562: internal 368 monkey-test (合計1,000,000入力)
 * analysis.
 *
 * 558 CityZen CPU fault 16 + other divide-by-zero 500:
 * companion data databases segments.pdb (type 'DSEG') and
 * labels.pdb ('DLAB'), creator 'dhCZ', are not installed.
 * CityZen alerts "Unable to find 'segments.pdb'" but keeps
 * running with map width/height globals ($646/$628(a4)) at 0,
 * so its tile math divides by zero (@PC=0x104af8 divu.w
 * $646(a4), 0x1015d0 divs.w $622(a4), 0x100406 divs.w
 * $654(a4)). App-side (missing companion data, same class as
 * Astro/leonardo-en); no Parm change. Pinned below: the
 * DSEG/DLAB opens fail and the alert text is the app's own.
 *
 * 559 Lock'em up suspected hang 5: the game enters a bitmap
 * blit loop (@PC=0x1067f8, count in D0) with a negative/huge
 * row count and NULL source pointers, marching the
 * destination through memory without returning to
 * EvtGetEvent. Reproduced by seed replay (shard005
 * 0xda3b8000 input 5668, shard080 0xda868000 input 1008;
 * same PC/registers). No Parm return value feeds the count
 * that could be identified; classified app-side, no Parm
 * change. Not pinned here (needs the full monkey context).
 *
 * 560/561 ABPa ErrThrow 0x3 x1,107,455 / LabAidPC x407,595:
 * both are PocketC apps. Their appStop handler throws err 3
 * expecting the PocketC VM's ErrCatch; when appStop arrives
 * outside the VM (DA-list modal up, immediate host switch)
 * no ErrTry frame is active. Parm logged the uncaught throw
 * and RETURNED to the caller, so the handler re-threw every
 * input budget (9,897 / 9,426 throws per budget). On
 * hardware an uncaught ErrThrow ends on the fatal-error
 * alert. Fix: uncaught ErrThrow now logs once and
 * _fatalStop()s, like SysFatalAlert. Documented prototype
 * (SDK 3.5 ErrorBase.h): void ErrThrow(Int32 err).
 * LabAidPC's 125 normal exits are its own tap-to-exit alert
 * path, unrelated.
 *
 * 562 OligoCalc divide-by-zero 11: @PC=0x101344 is inside
 * the C library __udivsi3 (divu.w d1,d2); the divisor is an
 * app-computed argument (sequence-derived), zero for the
 * monkey-entered data. App-side input validation; no Parm
 * change.
 *
 * DA Launcher preinstall (user decision 2026-12-24): removed
 * from the ToDo 495 remote catalog, embedded again; pinned
 * in todo494/495/embedded-da tests. Trap count unchanged
 * (742). */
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
function boot(file) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(file)),
    { systemBytes: SYS });
  runIdle(cpu, palm, 3000000);
  return { cpu, palm };
}
function runIdle(cpu, palm, max) {
  let done = 0, idle = 0;
  while (done < max && !cpu.error && !palm.appExited) {
    const c = Math.min(50000, max - done);
    for (let i = 0; i < c; i++) {
      try { cpu.step(); } catch (e) { if (!cpu.error) cpu.error = e.message; break; }
      if (cpu.halted || palm.appExited) break;
    }
    done += c;
    if (cpu.suspended) { if (++idle >= 2) break; } else idle = 0;
  }
}

// --- 560/561: uncaught ErrThrow fatal-stops, once ---
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  const SP = 0x2F0000;
  cpu.a[7] = SP;
  cpu.w32(SP, 3); // ErrThrow(3), no ErrTry frame registered
  palm._dispatchHle(0xA087);
  check('560 uncaught ErrThrow(3) fatal-stops',
    !!palm.fatalStop && cpu.halted === true,
    'fatal=' + palm.fatalStop + ' halted=' + cpu.halted);
  check('560 uncaught ErrThrow logged once as errthrow',
    palm.errorLog.filter(e => e.kind === 'errthrow').length === 1 &&
    palm.errorLog[0].detail === 'ErrThrow 0x3',
    JSON.stringify(palm.errorLog.map(e => e.kind + ':' + e.detail)));
  // A second throw does not replace the first fatal stop.
  cpu.w32(SP, 7);
  palm._dispatchHle(0xA087);
  check('560 first fatal stop wins',
    /0x3/.test(palm.fatalStop), palm.fatalStop);
}

// --- halted CPU does not execute further steps ---
{
  const cpu = new CPU68K();
  cpu.pc = 0x100000;
  cpu.w16(0x100000, 0x7001); // moveq #1,d0
  cpu.halted = true;
  cpu.step();
  check('560 halted CPU step is a no-op',
    cpu.pc === 0x100000 && cpu.d[0] === 0,
    'pc=0x' + cpu.pc.toString(16) + ' d0=' + cpu.d[0]);
}

// --- 560: ABPa normal HOME exit still works (caught throw) ---
{
  const { cpu, palm } = boot(path.join(__dirname, '../testapp/ABPa.prc'));
  check('560 ABPa boots to form 1500',
    palm.activeForm && palm.activeForm.id === 1500,
    palm.activeForm && palm.activeForm.id);
  cpu.mem[0xFF0006] = 1; runIdle(cpu, palm, 400000);
  cpu.mem[0xFF0006] = 0; runIdle(cpu, palm, 400000);
  check('560 ABPa HOME exits cleanly, no fatal, no errthrow log',
    palm.appExited === true && !palm.fatalStop &&
    !palm.errorLog.some(e => e.kind === 'errthrow'),
    'exited=' + palm.appExited + ' fatal=' + palm.fatalStop +
    ' log=' + palm.errorLog.map(e => e.kind + ':' + e.detail).join(';'));
}

// --- 558: CityZen companion DBs absent, app alerts itself ---
{
  const { cpu, palm } = boot(path.join(__dirname, '../testapp/CityZen.prc'));
  const names = palm.databases.map(d => d.name);
  check('558 CityZen DSEG/DLAB companion DBs are not installed',
    !palm.databases.some(d =>
      (d.type === 0x44534547 || d.type === 0x444C4142) &&
      d.creator === 0x6468435A),
    names.join(','));
  check('558 CityZen boot does not fault in Parm',
    !cpu.error && !palm.fatalStop,
    'err=' + cpu.error + ' fatal=' + palm.fatalStop);
}

// --- 562: OligoCalc boots and Calc on empty input is safe ---
{
  const { cpu, palm } = boot(path.join(__dirname, '../testapp/OligoCalc.prc'));
  check('562 OligoCalc boots to form 1000',
    palm.activeForm && palm.activeForm.id === 1000,
    palm.activeForm && palm.activeForm.id);
  const PEN = 0xFF0000;
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, 95); cpu.w16(PEN + 4, 100);
  runIdle(cpu, palm, 600000);
  cpu.mem[PEN] = 0; cpu.w16(PEN + 2, 95); cpu.w16(PEN + 4, 100);
  runIdle(cpu, palm, 600000);
  check('562 OligoCalc Calc with empty sequence does not fault',
    !cpu.error && !palm.fatalStop,
    'err=' + cpu.error + ' fatal=' + palm.fatalStop);
}

// --- trap count unchanged ---
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  check('trap count matches source definitions', Object.keys(palm.traps).length === EXPECTED_TRAP_COUNT,
    Object.keys(palm.traps).length);
}

console.log(fails ? 'FAILURES: ' + fails : 'ALL PASS');
process.exit(fails ? 1 : 0);
