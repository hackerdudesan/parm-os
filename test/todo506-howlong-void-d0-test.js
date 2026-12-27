'use strict';
/* ToDo 506: How Long exited immediately on launch (exit code 1,
 * 0 inputs in 3,911 monkey visits). Cause: its StartApplication
 * ends with FrmGotoForm(1000) and implicitly returns D0; the
 * preceding DmInsertionSort (void) left the comparator's return
 * value 1 in D0 and FrmGotoForm (void) left it untouched, so
 * PilotMain read StartApplication as failed and returned.
 * Void traps must not leave a stale nonzero D0 for such apps:
 * FrmGotoForm/FrmPopupForm/DmInsertionSort now clear D0. */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
let fails = 0;
function check(name, cond, extra) {
  if (!cond) { console.log('FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); fails++; }
}
const SYS = new Uint8Array(fs.readFileSync(
  path.join(__dirname, '..', 'bundleApp', 'System.prc')));
const bytes = new Uint8Array(fs.readFileSync(
  path.join(__dirname, '..', 'testapp', 'HowLong.prc')));
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm._setScreenMode(8, true);
launchApp(cpu, palm, bytes,
  { systemBytes: SYS, installedApps: [bytes], embeddedApps: [bytes] });
let steps = 0;
while (!cpu.error && !palm.appExited && steps < 3000000) { cpu.step(); steps++; }
check('How Long stays running after launch', !palm.appExited && !cpu.error,
  JSON.stringify({ steps, exited: palm.appExited, exitCode: palm.exitCode,
    error: cpu.error && cpu.error.message }));
check('How Long main form 1000 active',
  palm.activeForm && palm.activeForm.id === 1000,
  palm.activeForm && palm.activeForm.id);
// Void traps clear D0.
for (const trap of [0xA19B, 0xA19C]) {
  cpu.d[0] = 1; cpu.a[7] = 0x2F0000; cpu.w16(0x2F0000, 1000);
  palm.traps[trap](palm);
  check('trap $' + trap.toString(16) + ' clears D0', cpu.d[0] === 0, cpu.d[0]);
}
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
