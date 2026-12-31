'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/ListPro.prc', 'bundleApp/System.prc');
/*
 * ToDo 316: ListPro exit codes 151/63 -- nested FrmDoDialog.
 *
 * Official prototype (SDK 3.5 Form.h): UInt16 FrmDoDialog(
 * FormType *formP) -- display a modal dialog until the user
 * taps a button; returns that button's ID (0 via
 * FrmReturnToForm). On hardware the dialog's ctlSelect handler
 * may itself open a nested modal; the outer dialog's result is
 * decided only after the nested modal resolves AND the handler
 * returns.
 *
 * Parm bug: ListPro's trial form 9100 handler opens the
 * Register form 9300 with a nested FrmDoDialog and parks, but
 * the outer trap decided its result from the dummy synchronous
 * handler return, closed the TOP dialog entry (the nested
 * 9300) and returned the Register button 9106 to PilotMain.
 * The app advanced to the licence form 6400, whose FrmDoDialog
 * matched the stale 9100 entry by reused form pointer and
 * returned 9106 without waiting; when the licence/Register
 * dialogs later resolved, the parked handler resumed out of
 * order and PilotMain returned garbage D0 (151/63 in the
 * monkey run, 147 in replay). Fresh-launch symptom: tapping
 * Register flashed the licence screen and exited 1 with one
 * parked handler left behind.
 *
 * Fix (general path only): (1) a ctlSelect/key handler that
 * parks on a nested modal defers the outer dialog's result
 * decision until the parked handler resumes and completes
 * (its eventual Boolean arrives via the call68k onDone hook);
 * (2) dialog entries carry a generation and the suspend SP/PC,
 * re-dispatch requires stack-top + pointer + SP + trap PC,
 * ending names its entry explicitly, and form deletion /
 * stale-pointer pruning remove entries so a reused pointer
 * cannot resurrect a result; parked handlers resume
 * deepest-first (the inner handler parks before the outer
 * re-parks, so array order is not nesting order), and FrmHelp
 * opened from a dialog handler polls ahead of the outer
 * dialog. (3) The monkey driver only calls a delayed appStop
 * normal with exit code 0 or a classifiable refusal notice.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS, trapName } = require(path.join(BASE, 'parmos.js'));
const { launchApp } = require(path.join(BASE, 'prcloader.js'));
const { virtualRun } = require('./vclock.js');
const { classifyDelayedStop } = require('./monkey-exit-classify.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

// ---------- driver classification hardening ----------
check('delayed stop with exit 0 is normal',
  classifyDelayedStop('', 0) === 'delayed-app-stop');
check('delayed stop with licence No exit 1 is normal',
  classifyDelayedStop('License Agreement\nYes\nNo', 1) ===
    'delayed-app-stop');
check('delayed stop with garbage exit 151 is abnormal',
  classifyDelayedStop('License Agreement\nYes\nNo', 151) === null);
check('delayed stop with garbage exit 63 is abnormal',
  classifyDelayedStop('', 63) === null);
check('delayed stop with unclassified exit 1 is abnormal',
  classifyDelayedStop('Some form text', 1) === null);

// ---------- buried-entry ending does not clobber the top ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const formA = { id: 9100, drawn: true };
  const formB = { id: 9300, drawn: true };
  const ddA = { gen: 1, form: formA, prevActive: null, ended: false };
  const ddB = { gen: 2, form: formB, prevActive: formA, ended: false };
  palm.doDialogStack = [ddA, ddB];
  palm.doDialog = ddB;
  palm.activeForm = formB;
  palm._endDoDialog(ddA); // buried: must not close ddB or move active
  check('ending a buried dialog leaves the top entry in place',
    palm.doDialog === ddB && palm.doDialogStack.length === 1 &&
    palm.activeForm === formB);
  check('buried ending retargets the chain above it',
    ddB.prevActive === null);
  palm._endDoDialog(ddA); // already ended: no-op
  check('re-ending an ended dialog is a no-op',
    palm.doDialog === ddB && palm.doDialogStack.length === 1);
}

// ---------- ListPro real-app flows ----------
const systemBytes = new Uint8Array(
  fs.readFileSync(path.join(BASE, 'bundleApp/System.prc')));
const launcherBytes = new Uint8Array(
  fs.readFileSync(path.join(BASE, 'bundleApp/Launcher.prc')));
const appBytes = new Uint8Array(
  fs.readFileSync(path.join(BASE, 'testapp/ListPro.prc')));
const PEN = 0xFF0000, BTN = 0xFF0006;

// ToDo 650: step budgets trimmed (boot 20M->6M, tap 3.4M->0.6M,
// idle 5M->1.5M, keys/HOME 1M->0.4M). The old budgets made this
// the slowest degrade test (solo wasm 65-100s, JS 46s on the dev
// VM) and it hit the 180s per-test timeout under 4-way parallel
// degrade in both 404 (JS) and 405 (wasm default), while passing
// solo. Checks are unchanged; trimmed budgets still pass with
// margin (solo wasm 19s / JS 7s, 4-parallel wasm 62s).
function boot() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, appBytes,
    { systemBytes, installedApps: [launcherBytes, appBytes] });
  const run = virtualRun(cpu, palm, { base: 0 });
  run(6000000);
  return { cpu, palm, run };
}
const fid = (c) => (c.palm.activeForm ? c.palm.activeForm.id : null);
const parked = (c) => c.palm._parkedCbs.length;
const ddIds = (c) => c.palm.doDialogStack.map(d => d.form.id).join(',');
const cbErrors = (c) =>
  c.palm.errorLog.filter(e => e.kind === 'callback').length;
function tap(c, x, y) {
  c.cpu.mem[PEN] = 1; c.cpu.w16(PEN + 2, x); c.cpu.w16(PEN + 4, y);
  c.run(200000);
  c.cpu.mem[PEN] = 0; c.cpu.w16(PEN + 2, x); c.cpu.w16(PEN + 4, y);
  c.run(400000);
}
function tapObj(c, oid) {
  const o = c.palm.activeForm &&
    c.palm.activeForm.objects.find(q => q.id === oid);
  if (!o) { check('object ' + oid + ' present', false, 'form=' + fid(c)); return; }
  tap(c, o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1));
}
function cleanState(c, label) {
  check(label + ': no callback errors', cbErrors(c) === 0,
    JSON.stringify(c.palm.errorLog));
  check(label + ': no unimplemented traps',
    c.palm.trapLog.length === 0,
    c.palm.trapLog.map(t => trapName(t.trap)).join(','));
}

// Register -> Cancel -> Register -> How to Buy -> Done ->
// Cancel -> OK -> licence scroll -> No (exit 1).
{
  const c = boot();
  check('boots to trial form 9100', fid(c) === 9100, 'form=' + fid(c));
  check('trial dialog is the only doDialog entry', ddIds(c) === '9100',
    ddIds(c));
  const genTrial = c.palm.doDialog.gen;

  tapObj(c, 9106); // Register
  check('Register opens 9300 and stays there (no instant exit)',
    fid(c) === 9300 && !c.palm.appExited, 'form=' + fid(c));
  check('nested dialog stacks over the trial dialog',
    ddIds(c) === '9100,9300', ddIds(c));
  check('nested entry has a later generation',
    c.palm.doDialog.gen > genTrial,
    genTrial + ' -> ' + c.palm.doDialog.gen);
  check('trial handler parked while Register is up', parked(c) === 1,
    'parked=' + parked(c));
  c.run(1500000);
  check('Register dialog still up after idle run',
    fid(c) === 9300 && !c.palm.appExited, 'form=' + fid(c));

  tapObj(c, 9302); // Cancel
  check('Cancel returns to trial form 9100', fid(c) === 9100,
    'form=' + fid(c));
  check('no parked handler left after Cancel', parked(c) === 0,
    'parked=' + parked(c));
  check('only the trial dialog entry remains', ddIds(c) === '9100',
    ddIds(c));

  tapObj(c, 9106); // Register again
  check('Register reopens 9300', fid(c) === 9300, 'form=' + fid(c));
  tapObj(c, 9308); // How to Buy -> FrmHelp over the nested dialog
  check('How to Buy opens the help dialog over 9300',
    !!c.palm.helpDlg && fid(c) === 9300 && !c.palm.appExited,
    'form=' + fid(c));
  check('both handlers parked under the help dialog',
    parked(c) === 2, 'parked=' + parked(c));
  const b = c.palm.helpDlg.okBtn; // Done
  tap(c, b.x + (b.w >> 1), b.y + (b.h >> 1));
  check('Done dismisses help back to 9300',
    !c.palm.helpDlg && fid(c) === 9300, 'form=' + fid(c));
  check('only the trial handler remains parked', parked(c) === 1,
    'parked=' + parked(c));

  tapObj(c, 9302); // Cancel
  check('Cancel returns to 9100 again', fid(c) === 9100,
    'form=' + fid(c));
  check('no parked handler left', parked(c) === 0,
    'parked=' + parked(c));

  tapObj(c, 9102); // OK -> licence 6400
  check('OK opens licence form 6400 and waits',
    fid(c) === 6400 && !c.palm.appExited, 'form=' + fid(c));
  check('licence dialog is the only entry (no stale trial entry)',
    ddIds(c) === '6400', ddIds(c));
  tapObj(c, 6407); // scroll down repeater
  check('scroll down does not close the licence dialog',
    fid(c) === 6400 && !c.palm.appExited, 'form=' + fid(c));
  tapObj(c, 6406); // scroll up repeater
  check('scroll up does not close the licence dialog',
    fid(c) === 6400 && !c.palm.appExited, 'form=' + fid(c));
  c.palm.queueKey(0x0C); c.run(400000); // page down
  c.palm.queueKey(0x0B); c.run(400000); // page up
  check('page keys do not close the licence dialog',
    fid(c) === 6400 && !c.palm.appExited, 'form=' + fid(c));

  tapObj(c, 6402); // No
  check('licence No exits with code 1',
    c.palm.appExited && c.palm.exitCode === 1,
    'exit=' + c.palm.exitCode);
  check('no parked handler or dialog entry left at exit',
    parked(c) === 0 && c.palm.doDialogStack.length === 0,
    'parked=' + parked(c) + ' dd=' + ddIds(c));
  cleanState(c, 'No path');
}

// OK -> Yes -> no-data warning -> OK -> main 1000 -> HOME (exit 0).
{
  const c = boot();
  tapObj(c, 9102); // OK
  check('OK opens licence 6400', fid(c) === 6400, 'form=' + fid(c));
  tapObj(c, 6401); // Yes
  check('Yes shows the no-data warning alert',
    !!c.palm.alert && /No ListPro data/.test(
      (c.palm.alert.lines || []).join(' ')),
    c.palm.alert && c.palm.alert.title);
  const b = c.palm.alert.buttons[0]; // OK
  tap(c, b.x + (b.w >> 1), b.y + (b.h >> 1));
  check('warning OK reaches main form 1000', fid(c) === 1000,
    'form=' + fid(c));
  check('no parked handler on the main form', parked(c) === 0,
    'parked=' + parked(c));
  c.cpu.mem[BTN] = 1; c.run(400000);
  c.cpu.mem[BTN] = 0; c.run(400000);
  check('HOME exits with code 0',
    c.palm.appExited && c.palm.exitCode === 0,
    'exit=' + c.palm.exitCode);
  cleanState(c, 'Yes path');
}

// PIM hard keys / HOME during the modal dialogs, then button
// taps: the 151/63 operation sequence must not produce a
// garbage exit.
{
  const c = boot();
  const hardKey = (chr) => {
    c.palm.setKeyState(chr, true); c.run(400000);
    c.palm.setKeyState(chr, false); c.run(400000);
  };
  const home = () => {
    c.cpu.mem[BTN] = 1; c.run(400000);
    c.cpu.mem[BTN] = 0; c.run(400000);
  };
  hardKey(0x0204); home();
  check('hard key + HOME during trial dialog: still on 9100',
    fid(c) === 9100 && !c.palm.appExited, 'form=' + fid(c));
  tapObj(c, 9106); // Register
  check('Register still opens 9300', fid(c) === 9300, 'form=' + fid(c));
  hardKey(0x0205); home();
  check('hard key + HOME during Register dialog: still on 9300',
    fid(c) === 9300 && !c.palm.appExited, 'form=' + fid(c));
  tapObj(c, 9302); // Cancel
  check('Cancel still returns to 9100', fid(c) === 9100,
    'form=' + fid(c));
  tapObj(c, 9102); // OK -> licence
  hardKey(0x0206); home();
  check('hard key + HOME during licence dialog: still on 6400',
    fid(c) === 6400 && !c.palm.appExited, 'form=' + fid(c));
  tapObj(c, 6402); // No
  check('exit code is the clean licence-No 1, not garbage',
    c.palm.appExited && c.palm.exitCode === 1,
    'exit=' + c.palm.exitCode);
  check('no parked handler left', parked(c) === 0,
    'parked=' + parked(c));
  cleanState(c, 'hard-key path');
}

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
