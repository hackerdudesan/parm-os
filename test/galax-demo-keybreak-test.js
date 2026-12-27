'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/Galax.prc');
/*
 * PARM OS 3.5 - Galax demo key-break (ToDo 59 = ToDo 39).
 *
 * User report 2026-12-01: Galax's attract/demo screen says pressing
 * a button starts the game, but nothing he pressed started it.
 *
 * What Galax actually does (measured by traces):
 *   Start on the title form opens the game form, whose state machine
 *   cycles briefing (state 0x42) -> demo play (0x44) -> hi-scores
 *   (0x46) -> briefing... In the demo state, FrontEndDemo checks the
 *   newly-pressed key bits each frame: any of bits 0x02..0x40
 *   (page up/down, hard buttons 1-4) breaks the demo into the real
 *   game via states 0x51 -> 0x50 -> 0x81 -> 0x80 (PlayGame). Pen
 *   taps do NOT break the demo (mask 0x7E excludes the pen bit).
 *   The bits come from HandleKbd, which polls KeyCurrentState --
 *   but only when the app's machine class (global a5-0x8B2) is
 *   non-zero. The class comes from FtrGet('psys',
 *   sysFtrNumProcessorID): 0x00010000 (original 68328) -> class 0,
 *   where the app instead reads the key byte at low-memory 0xF419;
 *   0x00020000 (68EZ328) -> class 1; anything else -> class 2.
 *
 * Parm returned 0x00010000 while emulating a Palm Vx-class device
 * (68EZ328, OS 3.5), and never maintains the 0xF419 byte, so Galax
 * saw no key presses at all: KeyCurrentState was never called and
 * the demo could never be broken. On the reference (real OS 3.5,
 * Palm Vx) pressing DOWN during the demo starts the game within a
 * second; unattended, the attract cycle just loops.
 *
 * Fix: FtrGet('psys', 2) returns sysFtrNumProcessorEZ (0x00020000).
 *
 * This suite pins, on the genuine Galax binary: the app classifies
 * Parm as a KeyCurrentState machine, the demo state is reached,
 * the demo does NOT break without input, and holding a hard button
 * during the demo reaches PlayGame (state 0x80).
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

const PEN = 0xFF0000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const vrun = virtualRun(cpu, palm, { base: 0 });
function run(n) {
  try { vrun(n); } catch (e) { cpu.error = e.message; }
}
const state = () => cpu.r16((cpu.a[5] - 0x9e8) & 0xFFFFFF);   // front-end state
const machine = () => cpu.r16((cpu.a[5] - 0x8b2) & 0xFFFFFF); // app machine class
const ticks = () => (cpu.cycles / 65536) | 0;
function runUntilState(want, maxTicks) {
  const t0 = ticks();
  while (ticks() - t0 < maxTicks && !cpu.error) {
    if (state() === want) return true;
    run(50000);
  }
  return state() === want;
}
function setPen(x, y, down) {
  cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
}

launchApp(cpu, palm, fs.readFileSync(__dirname + '/../testapp/Galax.prc'), {
  systemBytes: fs.readFileSync(__dirname + '/../bundleApp/System.prc'),
});
run(3000000);
check('boots to the title form', !!palm.activeForm && palm.activeForm.id === 1000,
  palm.activeForm && ('form ' + palm.activeForm.id));
check('app classifies Parm as a KeyCurrentState machine (class != 0)',
  machine() !== 0, 'class=' + machine());

// Start -> game form -> briefing -> demo (state 0x44)
setPen(136, 149, true); run(400000); setPen(136, 149, false); run(400000);
check('Start opens the game form', !!palm.activeForm && palm.activeForm.id === 1300,
  palm.activeForm && ('form ' + palm.activeForm.id));
check('demo state reached', runUntilState(0x44, 4000), 'state=0x' + state().toString(16));
check('KeyCurrentState is polled on the game form', (palm.callCounts.get(0xA2A2) || 0) > 0,
  'calls=' + (palm.callCounts.get(0xA2A2) || 0));

// Control: ~600 ticks with no input — the demo must not break.
const t0 = ticks();
while (ticks() - t0 < 600 && state() === 0x44 && !cpu.error) run(50000);
check('demo does not break without input', state() === 0x44, 'state=0x' + state().toString(16));

// Hold hard button 2 (Address, chr 0x0205): demo -> ... -> PlayGame.
palm.setKeyState(0x0205, true);
const left = runUntilState(0x51, 600) || state() !== 0x44;
run(300000);
palm.setKeyState(0x0205, false);
check('hard button breaks the demo', left, 'state=0x' + state().toString(16));
check('game starts (PlayGame state 0x80)', runUntilState(0x80, 1500),
  'state=0x' + state().toString(16));
check('no errors logged', palm.errorLog.length === 0 && !cpu.error,
  JSON.stringify(palm.errorLog) + (cpu.error || ''));

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
