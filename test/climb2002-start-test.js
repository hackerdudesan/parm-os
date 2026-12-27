'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/Climb2002.prc');
/*
 * §4-112 (ToDo 61): Climb2002 must start from its title screen.
 *
 * User report 2026-12-01: the title screen says PUSH START, but
 * pressing buttons never started the game. Root cause and fix:
 * see test/key-mask-test.js — the game masks the game keys out of
 * keyDown-event generation with KeySetMask(0xFFFFFF81) and polls
 * KeyCurrentState itself; Parm wrongly applied that mask to
 * KeyCurrentState, so every poll read 0.
 *
 * This suite pins the behaviour on the app (user-sent
 * 2026-12-01, creator 'UL36'): it boots to the title form and sets
 * the 0xFFFFFF81 mask itself. Start detection: the app's A5
 * globals window is byte-stable for millions of steps at the
 * title screen (measured: zero changes in a 4M-step no-input
 * control), while starting the game initializes its play state
 * (the building map and climber state) in a burst of writes to
 * that window. Holding hard button 2 must produce that burst;
 * before the fix nothing ever changed.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
let vnow = 0;
palm.nowFn = () => vnow;
function run(n) {
  let i = 0;
  while (i < n && !cpu.halted && !palm.appExited && !cpu.error) {
    try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
    i++;
    if ((i & 8191) === 0) vnow += 5;
  }
}

launchApp(cpu, palm, fs.readFileSync(path.join(__dirname, '../testapp/Climb2002.prc')), {
  systemBytes: fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc')),
});
run(5000000);
check('boots to the title form (1000)', !!palm.activeForm && palm.activeForm.id === 1000,
  'form=' + (palm.activeForm && palm.activeForm.id));
check('the game set its KeySetMask mask 0xFFFFFF81', palm.keyMask === 0xFFFFFF81,
  'keyMask=' + (palm.keyMask === undefined ? 'undefined' : '0x' + palm.keyMask.toString(16)));
check('no errors at title', !cpu.error && palm.errorLog.length === 0 && palm.trapLog.length === 0,
  (cpu.error || '') + JSON.stringify(palm.errorLog) + JSON.stringify(palm.trapLog));

const a5 = cpu.a[5];
const LO = a5 - 0x2000, HI = a5 + 0x40;
const snap = Buffer.from(cpu.mem.slice(LO, HI));
const diffCount = () => {
  let n = 0;
  for (let a = LO; a < HI; a++) if (cpu.mem[a] !== snap[a - LO]) n++;
  return n;
};

// Control leg: no input — the title state must not move at all.
run(2000000);
check('title state is byte-stable without input', diffCount() === 0,
  'diff=' + diffCount());

// Hold hard button 2: the game must start (play-state burst).
palm.setKeyState(0x0205, true);
let diff = 0;
for (let i = 0; i < 20 && diff < 40; i++) { run(200000); diff = diffCount(); }
palm.setKeyState(0x0205, false);
check('holding hard2 starts the game (play state initialized)', diff >= 40,
  'diff bytes=' + diff);
check('still no errors after start', !cpu.error && palm.errorLog.length === 0,
  (cpu.error || '') + JSON.stringify(palm.errorLog));

console.log(fails === 0 ? 'ALL PASS' : `${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);
