'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/NapalmRacing.prc', 'testapp/Eight.pdb');
/*
 * ToDo 95: Napalm Racing must run with its track database installed.
 *
 * The game (creator 'ACnr') ships as two files: the application
 * NapalmRacing.prc (type 'appl') and its track database Eight.pdb
 * (name 'Eight', type 'Trek', SAME creator 'ACnr' -- the Palm
 * convention is that an app and its data DBs share one creator ID).
 * The OS half of the bug is pinned here: with both databases
 * registered as installed, in EITHER registration order, the game
 * must reach its main menu (form 1400), the Single Race form (1600)
 * must offer the 'Eight' track from the .pdb, and Race! must start
 * the race (form 1000, game screen drawn), with no CPU error, no
 * error-log entries and no unimplemented traps. The host-page half
 * (the page registry evicting / shadowing one of the two files
 * because they share a creator) is pinned in
 * same-creator-install-page-test.js.
 *
 * Control leg: without Eight.pdb the game must NOT reach the menu
 * (it stops at its "Tracks is not found." alert) -- the .pdb is
 * genuinely required, so a pass with the .pdb present is meaningful.
 *
 * §4-182 (ToDo 118): the 2026-12-07 monkey test (§4-178) reported
 * NapalmRacing exiting with code 32768 (0x8000) at input #44. That
 * is the app's own designed error return, not a Parm abnormal exit:
 * the monkey environment had no Eight.pdb installed, so the game
 * sat at the "Tracks is not found." alert from boot, and the
 * reconstructed driver (mulberry32, seed = 0xC0FFEE + 18*7919 for
 * NapalmRacing at 0-based app index 18, tap 60% / key 25% / drag
 * 10% / long-press 5%, 120k steps per input) lands input #44
 * (0-based; the 45th input) as a random tap at (40, 90), inside
 * the alert's Exit button. Statically, the binary's startup check
 * calls FrmAlert(1300) and then executes MOVE.W #$8000,D0 before
 * returning, so PilotMain returns 0x8000 by design; no appStopEvent
 * or launchRequest is involved. With Eight.pdb present the same
 * driver survives all 120 inputs, and a HOME quit from the menu
 * exits with code 0. The legs below pin both exit codes.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

const PEN = 0xFF0000;
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const prcBytes = fs.readFileSync(path.join(__dirname, '../testapp/NapalmRacing.prc'));
const pdbBytes = fs.readFileSync(path.join(__dirname, '../testapp/Eight.pdb'));
const sysBytes = fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'));

function playLeg(label, installedApps) {
  console.log('--- ' + label + ' ---');
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const run = virtualRun(cpu, palm, { base: 0 });
  function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
  function tapButton(id) {
    const o = palm.activeForm && palm.activeForm.objects.find(o => o.id === id);
    if (!o || !o.bounds) return false;
    const b = o.bounds;
    setPen(Math.floor(b.x + b.w / 2), Math.floor(b.y + b.h / 2), true); run(3000000);
    setPen(Math.floor(b.x + b.w / 2), Math.floor(b.y + b.h / 2), false); run(8000000);
    return true;
  }
  launchApp(cpu, palm, prcBytes, { systemBytes: sysBytes, installedApps });
  run(20000000);
  check(label + ': reaches the main menu (form 1400)', !!palm.activeForm && palm.activeForm.id === 1400,
    'form=' + (palm.activeForm && palm.activeForm.id));
  check(label + ': tapped Single Race', tapButton(1401));
  check(label + ': Single Race form (1600)', !!palm.activeForm && palm.activeForm.id === 1600,
    'form=' + (palm.activeForm && palm.activeForm.id));
  const sel = palm.activeForm && palm.activeForm.objects.find(o => o.id === 1604);
  check(label + ": the 'Eight' track from Eight.pdb is offered", !!sel && /Eight/.test(sel.label || sel.text || ''),
    'selector=' + (sel && (sel.label || sel.text)));
  check(label + ': tapped Race!', tapButton(1602));
  run(15000000);
  check(label + ': the race starts (form 1000)', !!palm.activeForm && palm.activeForm.id === 1000,
    'form=' + (palm.activeForm && palm.activeForm.id));
  let nz = 0; for (let i = 0; i < 25600; i++) if (cpu.mem[0xF00000 + i] !== 0) nz++;
  check(label + ': game screen drawn', nz > 15000, 'fb nonzero=' + nz);
  check(label + ': no CPU error', !cpu.error, cpu.error || '');
  check(label + ': error log empty', palm.errorLog.length === 0, JSON.stringify(palm.errorLog).slice(0, 300));
  check(label + ': no unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog).slice(0, 300));
}

playLeg('prc installed before pdb', [prcBytes, pdbBytes]);
playLeg('pdb installed before prc', [pdbBytes, prcBytes]);

// Control: no track DB -> the menu is never reached; the game stops
// at its "Tracks is not found." alert, and tapping Exit makes
// PilotMain return 0x8000 (32768) by the app's own design (§4-182).
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, prcBytes, { systemBytes: sysBytes });
  const run = virtualRun(cpu, palm, { base: 0 });
  run(3000000);
  check('control (no pdb): menu 1400 is NOT reached', !(palm.activeForm && palm.activeForm.id === 1400),
    'form=' + (palm.activeForm && palm.activeForm.id));
  check('control (no pdb): "Tracks is not found." alert is up',
    !!palm.alert && palm.alert.lines.includes('Tracks is not found.') &&
    palm.alert.buttons.length === 1 && palm.alert.buttons[0].label === 'Exit',
    JSON.stringify(palm.alert && { lines: palm.alert.lines, buttons: palm.alert.buttons }));
  check('control (no pdb): still running at the alert', !palm.appExited && !cpu.error, cpu.error || '');
  const b = palm.alert.buttons[0];
  const cx = b.x + Math.floor(b.w / 2), cy = b.y + Math.floor(b.h / 2);
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, cx); cpu.w16(PEN + 4, cy); run(400000);
  cpu.mem[PEN] = 0; cpu.w16(PEN + 2, cx); cpu.w16(PEN + 4, cy); run(3000000);
  check('control (no pdb): Exit tap exits the app', palm.appExited === true);
  check('control (no pdb): PilotMain returns 32768 (0x8000) by design',
    palm.exitCode === 32768, 'exitCode=' + palm.exitCode);
  check('control (no pdb): no launch request', palm.launchRequest === null,
    JSON.stringify(palm.launchRequest));
  check('control (no pdb): no CPU error', !cpu.error, cpu.error || '');
  check('control (no pdb): error log empty', palm.errorLog.length === 0,
    JSON.stringify(palm.errorLog).slice(0, 300));
  check('control (no pdb): no unimplemented traps', palm.trapLog.length === 0,
    JSON.stringify(palm.trapLog).slice(0, 300));
}

// Contrast: with Eight.pdb present, a HOME quit (appStopEvent) from
// the main menu exits cleanly with code 0 -- 32768 is specific to
// the missing-tracks error path above, not a general quit defect.
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, prcBytes, { systemBytes: sysBytes, installedApps: [prcBytes, pdbBytes] });
  const run = virtualRun(cpu, palm, { base: 0 });
  run(3000000);
  check('HOME leg: main menu (form 1400) reached',
    !!palm.activeForm && palm.activeForm.id === 1400,
    'form=' + (palm.activeForm && palm.activeForm.id));
  cpu.mem[PEN + 6] = 1; run(1000000); // HOME button register -> appStopEvent
  cpu.mem[PEN + 6] = 0; run(1000000);
  check('HOME leg: app exits on appStopEvent', palm.appExited === true);
  check('HOME leg: exit code 0', palm.exitCode === 0, 'exitCode=' + palm.exitCode);
  check('HOME leg: no launch request / CPU error / error log',
    palm.launchRequest === null && !cpu.error && palm.errorLog.length === 0,
    JSON.stringify(palm.errorLog).slice(0, 300));
}

console.log(fails === 0 ? 'ALL PASS' : `${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);
