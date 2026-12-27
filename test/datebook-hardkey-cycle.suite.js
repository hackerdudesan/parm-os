'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc', 'testapp/DatebookReference.prc');
// Parm OS ToDo 100 pin test (2026-12-06): pressing the Date
// hardware button while Date Book is running did nothing in Parm,
// while on the ROM the view cycles Day -> Week -> Month -> List.
//
// Root cause (measured, not guessed): the OS delivers the button
// press to the running app as a keyDownEvent with chr = vchrHard1
// (0x0204) and commandKeyMask (0x0008) set in the modifiers field
// -- the Palm OS Programmer's API Reference documents virtual key
// codes as passed "with the commandKeyMask bit set in the modifiers
// field". Parm's queueKey stamped hardware keys with 0x0200
// (batteryLevelKeyMask) instead, so the app never recognised the
// event as a hard key. Measured on the reference Date Book binary:
// it cycles exactly when commandKeyMask is set and poweredOnKeyMask
// (0x0100, the bit a device-waking press carries) is clear; the
// reference emulator (CloudpilotEmu + OS 3.5 ROM) shows the same
// four-view cycle for real button presses, and a power-on press
// resumes in the current view instead of cycling.
//
// The fix is the single general queueKey path: every hardware-
// generated key (the four app buttons and the page up/down rocker)
// now carries commandKeyMask. Graffiti / keyboard text keeps
// modifiers 0.
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const D = __dirname + '/../bundleApp/';
const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(__dirname + '/../bundleApp/Launcher.prc'));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(D + f)))];
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

// ---- unit: the stamped modifiers on queued keyDown events ----
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const modsOf = (chr) => {
    palm.eventQueue.length = 0;
    palm.queueKey(chr);
    const ev = palm.eventQueue[palm.eventQueue.length - 1];
    return ev ? ((ev[12] << 8) | ev[13]) : null;
  };
  check('unit: vchrHard1 keyDown carries commandKeyMask 0x0008', modsOf(0x0204) === 0x0008, 'got 0x' + (modsOf(0x0204) || 0).toString(16));
  check('unit: vchrHard4 keyDown carries commandKeyMask 0x0008', modsOf(0x0207) === 0x0008);
  check('unit: chrPageUp keyDown carries commandKeyMask 0x0008', modsOf(0x0B) === 0x0008);
  check('unit: chrPageDown keyDown carries commandKeyMask 0x0008', modsOf(0x0C) === 0x0008);
  check('unit: plain text key keeps modifiers 0', modsOf(0x41) === 0);
}

// ---- behaviour: the view cycle through the page's own path ----
function boot(prc) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(prc)), { systemBytes, installedApps: installed });
  virtualRun(cpu, palm)(5000000);
  return { cpu, palm };
}
const _vruns = new WeakMap();
function run(cpu, palm, n) { let r = _vruns.get(palm); if (!r) { r = virtualRun(cpu, palm); _vruns.set(palm, r); } r(n); }
// Exactly what template.html's PIM buttons do on a press.
function pressDate(cpu, palm) {
  palm.setKeyState(0x0204, true); run(cpu, palm, 2000000);
  palm.setKeyState(0x0204, false); run(cpu, palm, 2000000);
}
for (const [label, prc] of [['rebuilt Datebook2', D + 'Datebook.prc'],
                            ['reference Date Book', __dirname + '/../testapp/DatebookReference.prc']]) {
  const { cpu, palm } = boot(prc);
  const fid = () => palm.activeForm ? palm.activeForm.id : null;
  check(label + ': boots to the day view (form 1000)', fid() === 1000, 'got ' + fid());
  const chain = [1000];
  for (let p = 0; p < 4; p++) { pressDate(cpu, palm); chain.push(fid()); }
  check(label + ': Date presses cycle Day->Week->Month->List->Day',
    JSON.stringify(chain) === JSON.stringify([1000, 1100, 1200, 2200, 1000]),
    'got ' + chain.join(' -> '));
  check(label + ': app still running, no errors, no unimplemented traps',
    !palm.appExited && !cpu.error && palm.trapLog.length === 0,
    String(cpu.error || '') + ' traps=' + JSON.stringify(palm.trapLog));
}

console.log(fails === 0 ? 'DATEBOOK-HARDKEY-CYCLE ALL PASS' : ('DATEBOOK-HARDKEY-CYCLE FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
