'use strict';
/*
 * Parm OS ToDo 149 pin test (2026-12-08): "4つのPIMボタンを押しても
 * アプリが起動しないことがある。一度ホームに戻ってからやると起動する"
 * (the four PIM buttons sometimes do not launch their app; going
 * HOME first makes them work).
 *
 * Root cause: launching the hard button's assigned app is
 * SysHandleEvent's job on hardware (SDK 3.5 Preferences.h:
 * hard1..4CharAppCreator, "creator of application to launch in
 * response to the hard button #1..4. Used by SysHandleEvent";
 * SystemMgr.h: Boolean SysHandleEvent(EventPtr eventP)). Parm's
 * SysHandleEvent returned false unconditionally, and the host page
 * launched the PIM app itself -- but only while the Launcher or
 * another PIM app was in front. In any other app (Prefs, DA
 * Launcher, ...) the press arrived as a bare hard key and nothing
 * launched until the user went HOME to the Launcher first. The
 * page also launched on pointerup, so a finger sliding off the
 * button (pointerleave) cancelled the pending launch.
 *
 * Fix: SysHandleEvent records the launch (launchRequest +
 * appStopEvent, so the current app's stop routine runs) for
 * vchrHard1..4 unless the button is the running app's own (Date
 * Book intercepts that press and cycles its view) or the press
 * carries poweredOnKeyMask. The page now delivers the buttons as
 * physical hard keys on pointerdown, and the Launcher runs the
 * standard SysHandleEvent -> MenuHandleEvent chain.
 *
 * This test drives the real binaries headlessly: a press is
 * setKeyState down/up, exactly what template.html's PIM buttons
 * do, and a launch shows up as appExited + launchRequest naming
 * the target creator (the host page performs the relaunch).
 */
require('./fixture-guard').need(
  'bundleApp/Datebook.prc', 'bundleApp/MemoPad.prc',
  'bundleApp/ToDo.prc', 'bundleApp/AddressBook.prc',
  'bundleApp/Snakey.prc', 'bundleApp/System.prc');
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const BASE = __dirname + '/../';
const systemBytes = new Uint8Array(fs.readFileSync(BASE + 'bundleApp/System.prc'));
const APPS = {
  Launcher: 'bundleApp/Launcher.prc', Date: 'bundleApp/Datebook.prc',
  Memo: 'bundleApp/MemoPad.prc', Todo: 'bundleApp/ToDo.prc',
  Addr: 'bundleApp/AddressBook.prc', Prefs: 'bundleApp/Preferences.prc',
  Snakey: 'bundleApp/Snakey.prc',
};
const installed = Object.values(APPS).map(f => new Uint8Array(fs.readFileSync(BASE + f)));
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const fourcc = (s) => (((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) |
  (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0);
const vruns = new WeakMap();
function run(cpu, palm, n) {
  let r = vruns.get(palm);
  if (!r) { r = virtualRun(cpu, palm); vruns.set(palm, r); }
  r(n);
}
function boot(name) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(BASE + APPS[name])),
    { systemBytes, installedApps: installed, embeddedApps: installed });
  run(cpu, palm, 5000000);
  return { cpu, palm };
}
function press(cpu, palm, chr) {
  palm.setKeyState(chr, true); run(cpu, palm, 2000000);
  palm.setKeyState(chr, false); run(cpu, palm, 2000000);
}
function expectLaunch(app, chr, creator) {
  const { cpu, palm } = boot(app);
  press(cpu, palm, chr);
  check(app + ' + hard button 0x' + chr.toString(16) + ' launches ' + creator,
    palm.appExited && palm.launchRequest &&
    palm.launchRequest.creator === fourcc(creator) && palm.launchRequest.cmd === 0 &&
    !cpu.error && palm.trapLog.length === 0,
    'exited=' + !!palm.appExited + ' req=' + JSON.stringify(palm.launchRequest) +
    ' err=' + (cpu.error || ''));
}

// From the Launcher (the page used to cover this itself).
expectLaunch('Launcher', 0x0207, 'memo');
expectLaunch('Launcher', 0x0204, 'date');
// From another PIM app.
expectLaunch('Memo', 0x0204, 'date');
expectLaunch('Date', 0x0207, 'memo');
expectLaunch('Addr', 0x0206, 'todo');
// From a non-PIM app: the reported failure (Prefs stands in for
// DA Launcher and every other standard-loop app).
expectLaunch('Prefs', 0x0204, 'date');
expectLaunch('Prefs', 0x0207, 'memo');

// The running app's own button is not a switch: Date Book cycles
// Day -> Week and keeps running; Memo Pad just keeps running.
{
  const { cpu, palm } = boot('Date');
  press(cpu, palm, 0x0204);
  check('Date + own button cycles the view, no launch',
    !palm.appExited && !palm.launchRequest &&
    palm.activeForm && palm.activeForm.id === 1100,
    'form=' + (palm.activeForm && palm.activeForm.id));
}
{
  const { cpu, palm } = boot('Memo');
  press(cpu, palm, 0x0207);
  check('Memo + own button keeps running, no launch',
    !palm.appExited && !palm.launchRequest && !cpu.error);
}
// A game that intercepts the hard keys keeps them: Snakey reacts
// to the press itself (title form 1400 -> game form 1000) and is
// not switched away.
{
  const { cpu, palm } = boot('Snakey');
  press(cpu, palm, 0x0204);
  check('Snakey keeps the hard key (no launch)',
    !palm.appExited && !palm.launchRequest && !cpu.error,
    'form=' + (palm.activeForm && palm.activeForm.id));
}
// A poweredOnKeyMask press (the one that woke the device) does
// not launch, matching the reference behaviour from ToDo 100.
{
  const { cpu, palm } = boot('Prefs');
  palm.eventQueue.push(palm._makeEvent(4, { chr: 0x0204, modifiers: 0x0108 }));
  run(cpu, palm, 2000000);
  check('poweredOnKeyMask press does not launch',
    !palm.appExited && !palm.launchRequest && !cpu.error);
}

console.log(fails === 0 ? 'PIM-HARD-BUTTON-LAUNCH ALL PASS' : ('PIM-HARD-BUTTON-LAUNCH FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
