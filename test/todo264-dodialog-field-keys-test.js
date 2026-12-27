'use strict';
/*
 * ToDo 264 (user report 2026-12-18): CandyTrain's game-over high
 * score screen could not be advanced past. The name-entry dialog
 * (FrmDoDialog, form 6120) has a typeable text field, but Parm's
 * _pollDoDialog only watched the pen: keys typed while the dialog
 * was up were never delivered to the field (the name stayed blank,
 * as in the user's screenshot: blank name, score 160) and stayed
 * queued, leaking into the app after OK.
 *
 * On hardware FrmDoDialog runs a modal event loop (Palm OS SDK
 * Reference: UInt16 FrmDoDialog(FormType *formP) -- "Display a
 * modal dialog until the user taps a button in the dialog"), so
 * keyDown events go to the dialog form / its focused field and
 * are consumed there. Parm now delivers queued keyDown (and the
 * fldChanged events field editing posts) to the dialog form
 * through the same dispatch path as a normal form, and a pen tap
 * on a field in the dialog focuses it.
 *
 * The fixture is the real CandyTrain.prc with its default high
 * scores zeroed in memory only, so any score qualifies for name
 * entry; the file on disk is untouched.
 */
require('./fixture-guard').need('testapp/CandyTrain.prc');
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp } = require(path.join(BASE, 'prcloader.js'));
const { virtualRun } = require('./vclock.js');
const SYS = fs.readFileSync(path.join(BASE, 'bundleApp/System.prc'));
const APP = Buffer.from(fs.readFileSync(path.join(BASE, 'testapp/CandyTrain.prc')));
// DLST 900/901/902 default scores (u32 x5 each) -> 0, in memory only.
for (const b of [5326, 5350, 5374]) for (let i = 0; i < 5; i++) APP.writeUInt32BE(0, b + i * 4);
const PEN = 0xFF0000;
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

// ToDo 318: pin the wall clock to 09:00 JST (factory timezone
// UTC+09:00). CandyTrain's AstraWare protection code runs only
// at local hours 10-17 in a fresh/unregistered state: it patches
// code resource 0 using the placeholder aPPP 1997 descriptor
// (all 0x5A), whose inverted header bytes make the scan length
// 24-330 = -306, so the app spins in its own loop before it ever
// polls pen events on the high-score screen. That is app-side
// time-dependent behavior, not the FrmDoDialog key path this
// test exists to pin; virtualRun's base does not pin
// TimGetSeconds, which reads Date.now() directly.
Date.now = () => Date.UTC(2026, 11, 19, 0, 0, 0);
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const run = virtualRun(cpu, palm, { base: 0 });
launchApp(cpu, palm, APP, { systemBytes: SYS, installedApps: [APP], embeddedApps: [] });
function hash() {
  const t = palm._screenTarget();
  let h = 0;
  for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) h = (h * 31 + palm._getVal(t, x, y)) >>> 0;
  return h;
}
function tap(x, y, s = 1000000) {
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(s);
  cpu.mem[PEN] = 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(s);
}

run(5000000);
const title = hash();
tap(80, 55); // EASY GAME
for (let i = 0; i < 40 && !palm.doDialog; i++) {
  tap(20 + ((i * 37) % 120), 30 + ((i * 23) % 70));
  run(3000000);
}
check('name-entry dialog opens (FrmDoDialog 6120)',
  !!palm.doDialog && palm.activeForm && palm.activeForm.id === 6120,
  'form=' + (palm.activeForm && palm.activeForm.id));

const form = palm.activeForm;
const field = form.objects.find((o) => o.type === 0 && o.id === 101);
check('name field present', !!field);
for (const c of 'YAMADA') palm.queueKey(c.charCodeAt(0));
run(2000000);
check('typed name lands in the dialog field',
  field && palm._fldText(field) === 'YAMADA',
  'text=' + JSON.stringify(field && palm._fldText(field)));
check('no keyDown left queued during the dialog',
  !palm.eventQueue.some((b) => ((b[0] << 8) | b[1]) === 4),
  'queue=' + palm.eventQueue.length);

tap(28, 150); // OK
run(2000000);
check('dialog closed after OK', !palm.doDialog);
check('no keyDown leaked past the dialog',
  !palm.eventQueue.some((b) => ((b[0] << 8) | b[1]) === 4),
  'queue=' + palm.eventQueue.length);
const high = hash();
check('high score screen shown', high !== title);
tap(80, 80); // Tap to play
run(2000000);
check('tap on high score returns to title', hash() === title);
check('no app errors', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));
check('app still running', !palm.appExited && !cpu.error, String(cpu.error || ''));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
