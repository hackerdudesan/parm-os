'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/DayNotez.prc');
/*
 * §4-117 (ToDo 66): DayNotez must launch to its main form.
 *
 * User report 2026-12-01 (on the v117 build): the error log showed
 * "[CPU] DayNotez (NDNz) -- illegal opcode 0xfd70 @PC=0xefd48".
 * Reproduced headlessly in a clean state: the app dies at ~431k
 * steps, before any form opens. Root cause: DayNotez is a
 * CodeWarrior C++ app whose 'data' 0 resource carries a non-empty
 * DATA 0 xref section -- the relocation lists the OS loader applies
 * to the expanded globals at SysAppStartup (block 1: stored values
 * are A5-relative data pointers, += A5; block 2: stored values are
 * code-1 offsets, += code 1 base). Parm's _expandData never applied
 * them (the byte format was undocumented; the lists are empty in
 * most apps), so DayNotez's C++ vtables in the globals kept raw
 * link-time offsets (e.g. 0x41fa) and the first virtual call jumped
 * into the zero page, slid through zero-filled memory into the
 * stack, and died on pointer bytes 0xfd70 at 0xefd48. The fix
 * (_applyDataXrefs) decodes the lists -- counts, then a stream of
 * word-unit values (1-byte sign-extended 7-bit, or 2-byte 14-bit
 * two's complement), first value absolute, rest deltas, 0x00
 * separates groups -- and applies them for every app, the way the
 * real loader does. Verified against the reference emulator's RAM
 * for Galax, Froggy, PalmMJC, Hanoi, Pyramid, PalmMJmono,
 * Climb2002 and DayNotez itself (block 1: 112/112 locations).
 *
 * This suite pins the behaviour on the app (user-sent
 * 2026-12-01, creator 'NDNz'): before the fix it dies with the
 * illegal opcode; after the fix it reaches form 1100 and draws.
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
launchApp(cpu, palm, fs.readFileSync(path.join(__dirname, '../testapp/DayNotez.prc')), {
  systemBytes: fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc')),
});
let steps = 0;
while (steps < 40000000 && !cpu.error && !palm.appExited) {
  try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
  steps++;
  if (steps % 1000000 === 0 && palm.activeForm && palm.activeForm.id === 1100 && steps >= 5000000) break;
}
console.log('ran ' + steps + ' steps');
check('no CPU error (was: illegal opcode 0xfd70 @PC=0xefd48)', !cpu.error, cpu.error || '');
check('error log empty', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));
check('no unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
check('reached the main form (1100)', !!palm.activeForm && palm.activeForm.id === 1100,
  'form=' + (palm.activeForm && palm.activeForm.id));
let px = 0; for (let i = 0; i < 3200; i++) { let b = cpu.r8(0xF00000 + i); while (b) { px += b & 1; b >>= 1; } }
check('screen drawn (framebuffer non-blank)', px > 1000, 'fb px=' + px);

console.log(fails === 0 ? 'ALL PASS' : `${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);
