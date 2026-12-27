'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc', 'testapp/Benchmark.prc');
/*
 * §4-77: Benchmark 2.0 (Bnch, Quartus Forth) app verification, plus
 * the two emulator gaps it exposed.
 *
 * (1) CPU: EXG was not implemented. The 0xC-group decoder treated
 *     EXG encodings as AND, so EXG A7,A4 (0xC94F) overwrote A7 with
 *     A7 & D4 (= 0x1A0 on this app's values) and the app slid through
 *     low memory to the exit sentinel without ever opening a form.
 *     Quartus Forth's A5 trap-dispatch stub swaps A7<->A4 around
 *     every TRAP #15 (the OS call runs on the runtime's A4 frame
 *     stack, where the arguments live), so every OS call from the
 *     app proper goes through EXG. All three EXG forms (Dx,Dy /
 *     Ax,Ay / Dx,Ay) are now decoded in execLogicMulDiv; their bit
 *     patterns are not valid AND encodings (the "destination EA"
 *     would be register-direct), so the decode is unambiguous.
 *
 * (2) Traps: PenSleep ($A275) / PenWake ($A276) and KeySleep
 *     ($A2A5) / KeyWake ($A2A6), identified from the public trap
 *     table (CoreTraps.h). System-use-only calls that gate the
 *     digitizer / hard-key interrupt sources; Benchmark sleeps both
 *     around its timed run and wakes them when finished. This HLE
 *     is single-tasked and interrupt-free, so they are success
 *     no-ops (same treatment as MemSemaphoreReserve/Release).
 *
 * App flow pinned: boot -> form 4000 with the reference-model bars
 * -> the benchmark auto-runs (Pen/Key slept, TimGetSeconds timing
 * spin) -> completion beep, Pen/Key woken, "This unit" result bar
 * drawn (ink appears in the y=120..132 band, replacing "Running...")
 * -> clean idle loop, with zero unimplemented traps and an empty
 * error log throughout.
 *
 * §4-229 (ToDo 158): the y=100..112 band is the Visor Platinum
 * reference bar, already drawn before timing starts (verified
 * against the reference emulator: Parm ink 6776 vs ref 6801 at
 * launch, diff 131px). The old pin mistook that band for the
 * "This unit" row. The result row is y=120..132: only the
 * "Running..." text (84px) while timing, the result bar after.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS, trapName } = require(path.join(BASE, 'parmos.js'));
const { launchApp } = require(path.join(BASE, 'prcloader.js'));
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

// ================= unit: EXG (bare CPU) ==========================
{
  const cpu = new CPU68K();
  function exec1(op, pc) { cpu.w16(pc, op); cpu.w16(pc + 2, 0x4E72); cpu.w16(pc + 4, 0x2700); cpu.pc = pc; cpu.halted = false; cpu.step(); }
  // EXG A7,A4 (0xC94F): the exact opcode in Benchmark's dispatch stub
  cpu.a[7] = 0x000EFFE0; cpu.a[4] = 0x0020121C; cpu.d[4] = 0x002001AC;
  exec1(0xC94F, 0x1000);
  check('EXG A7,A4 swaps the stack pointers', cpu.a[7] === 0x0020121C && cpu.a[4] === 0x000EFFE0,
    'A7=0x' + cpu.a[7].toString(16) + ' A4=0x' + cpu.a[4].toString(16));
  check('EXG leaves D4 alone (no AND clobber)', cpu.d[4] === 0x002001AC, 'D4=0x' + (cpu.d[4] >>> 0).toString(16));
  exec1(0xC94F, 0x1010);
  check('a second EXG A7,A4 swaps back', cpu.a[7] === 0x000EFFE0 && cpu.a[4] === 0x0020121C);
  // EXG D1,D3 = 0xC140 | (1<<9) | 3
  cpu.d[1] = 0x11111111; cpu.d[3] = 0x33333333;
  exec1(0xC140 | (1 << 9) | 3, 0x1020);
  check('EXG D1,D3 swaps data registers', cpu.d[1] === 0x33333333 && (cpu.d[3] >>> 0) === 0x11111111);
  // EXG A0,A6 = 0xC148 | (0<<9) | 6
  cpu.a[0] = 0x00A0A0A0; cpu.a[6] = 0x00606060;
  exec1(0xC148 | 6, 0x1030);
  check('EXG A0,A6 swaps address registers', cpu.a[0] === 0x00606060 && (cpu.a[6] >>> 0) === 0x00A0A0A0);
  // EXG D2,A5 = 0xC188 | (2<<9) | 5
  cpu.d[2] = 0x22222222; cpu.a[5] = 0x00555555;
  exec1(0xC188 | (2 << 9) | 5, 0x1040);
  check('EXG D2,A5 swaps across register banks', (cpu.d[2] >>> 0) === 0x00555555 && cpu.a[5] === 0x22222222);
  // A genuine AND must survive: AND.B D0,(A0) = 0xC110, mem 0xF0 & 0x3C = 0x30
  cpu.a[0] = 0x3000; cpu.w8(0x3000, 0xF0); cpu.d[0] = 0x3C;
  exec1(0xC110, 0x1050);
  check('AND.B D0,(A0) still works and leaves A0 alone', cpu.r8(0x3000) === 0x30 && cpu.a[0] === 0x3000,
    'mem=0x' + cpu.r8(0x3000).toString(16));
}

// ================= unit: sleep/wake traps =======================
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  for (const [trap, name] of [[0xA275, 'PenSleep'], [0xA276, 'PenWake'], [0xA2A5, 'KeySleep'], [0xA2A6, 'KeyWake']]) {
    check('trap name $' + trap.toString(16).toUpperCase() + ' is ' + name, trapName(trap) === name, trapName(trap));
    check(name + ' is registered', typeof palm.traps[trap] === 'function');
    cpu.a[7] = 0x3000;
    palm.traps[trap](palm);
    check(name + ' returns errNone', (cpu.d[0] & 0xFFFF) === 0);
  }
}

// ================= app flow (Benchmark 2.0) =====================
{
  const D = path.join(BASE, 'bundleApp') + '/';
  const T = path.join(BASE, 'testapp') + '/';
  const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
  const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
    'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
  const launcherBytes = new Uint8Array(fs.readFileSync(T + '../bundleApp/Launcher.prc'));
  const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(D + f)))];
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  let vnow = 0;
  palm.nowFn = () => vnow;
  const counts = {};
  for (const k of Object.keys(palm.traps)) {
    const orig = palm.traps[k];
    if (typeof orig !== 'function') continue;
    palm.traps[k] = (p) => { const n = trapName(+k); counts[n] = (counts[n] || 0) + 1; return orig(p); };
  }
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(T + 'Benchmark.prc')),
    { systemBytes, installedApps: installed });
  function run(n) { let i = 0; while (i < n && !cpu.halted && !palm.appExited && !cpu.error) { cpu.step(); i++; if ((i & 16383) === 0) vnow += 10; } }
  function ink(y0, y1) { const t = palm._screenTarget(); let px = 0; for (let y = y0; y < y1; y++) for (let x = 0; x < 160; x++) if (palm._getVal(t, x, y) !== 0) px++; return px; }
  function unimplSeen() { return palm.trapLog.map(t => trapName(t.trap)); }

  // Early checkpoint: form and reference bars are drawn and timing
  // has started (PenSleep at ~4k steps), but the wall-clock timed
  // run cannot have finished yet. (TimGetSeconds is wall clock, so
  // a long step run here would race the benchmark's own duration.)
  run(100000);
  check('boots to the main form (4000)', palm.activeForm && palm.activeForm.id === 4000,
    palm.activeForm ? 'form ' + palm.activeForm.id : 'none');
  check('reference-model bars are drawn', ink(0, 160) > 4000, ink(0, 160) + ' px');
  check('Visor Platinum reference bar is drawn before timing', ink(100, 112) > 500, ink(100, 112) + ' px');
  check('"This unit" row still just "Running..." while in progress', ink(120, 132) < 200, ink(120, 132) + ' px');
  check('PenSleep called before timing', (counts.PenSleep || 0) >= 1, 'PenSleep×' + (counts.PenSleep || 0));
  check('KeySleep called before timing', (counts.KeySleep || 0) >= 1, 'KeySleep×' + (counts.KeySleep || 0));
  check('no unimplemented traps at boot', unimplSeen().length === 0, unimplSeen().join(','));
  check('errorLog empty at boot', !palm.errorLog || palm.errorLog.length === 0);

  let done = false;
  for (let s = 0; s < 30 && !done; s++) { run(10000000); done = (counts.PenWake || 0) >= 1 && (counts.KeyWake || 0) >= 1; }
  check('the benchmark run completes (PenWake/KeyWake seen)', done,
    'PenWake×' + (counts.PenWake || 0) + ' KeyWake×' + (counts.KeyWake || 0));
  check('completion beep played (SndPlaySystemSound)', (counts.SndPlaySystemSound || 0) >= 1,
    '×' + (counts.SndPlaySystemSound || 0));
  check('"This unit" result bar is drawn', ink(120, 132) > 500, ink(120, 132) + ' px in the result band');
  check('app did not halt or exit after the run', !cpu.halted && !palm.appExited && !cpu.error, cpu.error || '');

  const settled = ink(0, 160);
  run(30000000);
  check('screen is stable in the idle loop', ink(0, 160) === settled, ink(0, 160) + ' px');
  check('form 4000 still active', palm.activeForm && palm.activeForm.id === 4000);
  check('no unimplemented traps in the whole session', unimplSeen().length === 0, unimplSeen().join(','));
  check('errorLog stayed empty', !palm.errorLog || palm.errorLog.length === 0,
    palm.errorLog && palm.errorLog.length ? JSON.stringify(palm.errorLog[0]) : '');
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
