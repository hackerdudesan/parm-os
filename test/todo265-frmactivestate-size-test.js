'use strict';
/*
 * ToDo 265 (user instruction 2026-12-18: investigate the LodeRunner
 * abnormal exits -- 3 in the internal-281 focus-22 1M-input monkey,
 * 3/5,793 visits, and 3 in internal 279).
 *
 * Cause: Parm's FrmActiveState ($A33B, the trap behind the
 * FrmSaveActiveState / FrmRestoreActiveState macros) zeroed 24
 * bytes at stateP, but FormActiveStateType is 22 bytes: LodeRunner's
 * nested form-loop function (the Ardiri framework runForm) keeps the
 * state block in the top 22 bytes of its stack frame, directly below
 * the saved frame pointer. The 2-byte overrun zeroed the high byte
 * of the saved A6 (0x000EFF54 -> 0x0000FF54), so when a menu-opened
 * sub-form (Configuration / Instructions / About Developer) closed
 * with Ok/Done, the loop's unlk/rts returned through a corrupted
 * frame and the app fell out of PilotMain with exit code 1 instead
 * of returning to the main form. All three monkey exits were that
 * shape (close a menu-opened sub-form shortly after launch).
 *
 * Documented prototype (Palm OS SDK Reference, Form Manager):
 *   Err FrmActiveState(FormActiveStateType *stateP, Boolean save)
 * behind the macros FrmSaveActiveState(stateP) /
 * FrmRestoreActiveState(stateP); CoreTraps.h (SDK 3.5) defines
 * sysTrapFrmActiveState 0xA33B. The state block is opaque to apps;
 * Parm stores the active form / draw window / active window
 * pointers in its first 12 bytes and must not write past the
 * 22-byte block.
 */
require('./fixture-guard').need('testapp/LodeRunner.prc');
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp } = require(path.join(BASE, 'prcloader.js'));
const { virtualRun } = require('./vclock.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

// ---------- unit: save must not write past the 22-byte block ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const SP = 0x3000, STATE = 0x5000;
  const fakeForm = { id: 777, ptr: 0x510000, objects: [] };
  palm.formsByPtr.set(fakeForm.ptr, fakeForm);
  palm.activeForm = fakeForm;
  palm.drawWinPtr = 0x520000;
  palm.activeWinPtr = 0x530000;
  for (let i = 0; i < 32; i++) cpu.w8(STATE + i, 0xA5);
  cpu.a[7] = SP;
  cpu.w32(SP, STATE);
  cpu.w16(SP + 4, 0x0100); // save = true (Boolean in the high byte)
  palm.traps[0xA33B](palm);
  check('FrmActiveState(save) returns errNone', (cpu.d[0] & 0xFFFF) === 0);
  check('canary past the 22-byte block is untouched',
    [22, 23, 24, 25].every(i => cpu.r8(STATE + i) === 0xA5),
    [22, 23, 24, 25].map(i => cpu.r8(STATE + i).toString(16)).join(' '));
  check('state block still holds form/draw/active pointers',
    cpu.r32(STATE) === fakeForm.ptr &&
    cpu.r32(STATE + 4) === 0x520000 &&
    cpu.r32(STATE + 8) === 0x530000);
  palm.activeForm = null; palm.drawWinPtr = 0; palm.activeWinPtr = 0;
  cpu.a[7] = SP;
  cpu.w32(SP, STATE);
  cpu.w16(SP + 4, 0); // save = false -> restore
  palm.traps[0xA33B](palm);
  check('restore brings back form and windows',
    palm.activeForm === fakeForm && palm.drawWinPtr === 0x520000 &&
    palm.activeWinPtr === 0x530000);
}

// ---------- real app: menu sub-form close returns to the main form ----------
{
  const SYS = fs.readFileSync(path.join(BASE, 'bundleApp/System.prc'));
  const APP = fs.readFileSync(path.join(BASE, 'testapp/LodeRunner.prc'));
  const PEN = 0xFF0000;
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const run = virtualRun(cpu, palm, { base: 0 });
  launchApp(cpu, palm, APP,
    { systemBytes: SYS, installedApps: [APP], embeddedApps: [] });
  function pen(x, y, down, s = 1000000) {
    cpu.mem[PEN] = down ? 1 : 0;
    cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(s);
  }
  function tap(x, y) { pen(x, y, true); pen(x, y, false); }
  const formId = () => palm.activeForm && palm.activeForm.id;

  run(5000000);
  check('demo Welcome alert is up',
    !!palm.alert && palm.alert.title === 'Welcome',
    palm.alert && palm.alert.title);
  // ToDo 573: alert buttons moved to the reference bottom row;
  // tap the last (Try the Demo) button by its layout rect.
  const demoBtn = palm.alert.buttons[palm.alert.buttons.length - 1];
  tap(demoBtn.x + (demoBtn.w >> 1), demoBtn.y + 6); // Try the Demo
  run(2000000);
  check('main form 4100 after Try the Demo', formId() === 4100, formId());

  // Game > Configuration (menu press on the title, drag to the item).
  pen(20, 5, true, 2000000);
  pen(40, 95, true);
  pen(40, 95, false, 2000000);
  run(2000000);
  check('Configuration form 2300 opens', formId() === 2300, formId());
  tap(49, 143); // Ok
  run(3000000);
  check('Ok returns to the main form, app still running',
    !palm.appExited && formId() === 4100,
    'exited=' + palm.appExited + ' exitCode=' + palm.exitCode +
    ' form=' + formId());

  // Help > Instructions, then Done (the second monkey exit shape).
  pen(49, 5, true, 2000000); // Help title
  pen(70, 18, true);
  pen(70, 18, false, 2000000);
  run(2000000);
  check('Instructions form 2500 opens', formId() === 2500, formId());
  tap(10, 141); // Done
  run(3000000);
  check('Done returns to the main form, app still running',
    !palm.appExited && formId() === 4100,
    'exited=' + palm.appExited + ' exitCode=' + palm.exitCode +
    ' form=' + formId());
  check('no unimplemented traps', palm.trapLog.length === 0,
    JSON.stringify(palm.trapLog));
}

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
