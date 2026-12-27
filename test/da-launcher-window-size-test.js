'use strict';
/*
 * ToDo 165 (§4-236) — DA Launcher's DA list window stayed at its
 * full resource height instead of shrinking to the DA count
 * (user screenshot: 2 DAs, window reaching the screen bottom).
 *
 * Measured app path (English and Japanese editions alike): the
 * list form 9900 resource bounds are (73,36,85,122); the app calls
 * LstSetListChoices, LstSetHeight(listP, min(count, 13)), then
 * WinSetWindowBounds(FrmGetWindowHandle(formP), rect) with a
 * bottom-anchored rect (73, 158-(11*rows+11), 85, 11*rows+11),
 * then FrmDrawForm. Parm's WinSetWindowBounds only wrote the
 * guest WindowType struct, leaving the JS form record (and every
 * object's absolute bounds) at the resource rectangle, so the
 * draw painted the full-height dialog. _setFormWindowBounds now
 * moves the form record and its objects for an undrawn form.
 *
 * Also pinned: the 13-row cap with many DAs, and inline-list
 * scrolling (built-in scroll arrows + PageDown) once the list
 * overflows its window.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

const ROOT = path.join(__dirname, '..');
const SYS = fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'));
const DA_EN = fs.readFileSync(path.join(ROOT, 'bundleApp/DALauncher.prc'));
const WC = fs.readFileSync(path.join(ROOT, 'bundleApp/AcWordCount.prc'));
const DA_JA_PATH = path.join(os.homedir(),
  'workspace/user/files/da_launcher-japanese_0_bqtq.prc');
const PEN = 0xFF0000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const rectEq = (r, x, y, w, h) =>
  !!r && r.x === x && r.y === y && r.w === w && r.h === h;

// Open the DA list from the settings form: Running, command bar,
// DA Launcher icon (rightmost slot).
function openDaList(daBytes, installed) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const vrun = virtualRun(cpu, palm, { base: 0 });
  launchApp(cpu, palm, daBytes, { systemBytes: SYS, installedApps: installed });
  const s = {
    cpu, palm,
    run: vrun,
    tap(x, y) {
      cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
      s.run(600000);
      cpu.mem[PEN] = 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
      s.run(600000);
    },
  };
  s.run(12000000);
  const running = palm.activeForm.objects.find(o => o.id === 1201);
  s.tap(running.bounds.x + (running.bounds.w >> 1),
    running.bounds.y + (running.bounds.h >> 1));
  palm.pressCommandButton();
  s.run(3000000);
  s.tap(150, 152);
  s.run(3000000);
  s.form = palm.activeForm;
  s.list = s.form && s.form.objects.find(o => o.type === 2);
  return s;
}

// --- 2 DAs: the window shrinks to 2 rows (the user report) ---
for (const [label, bytes] of [['English', DA_EN],
    ...(fs.existsSync(DA_JA_PATH)
      ? [['Japanese', fs.readFileSync(DA_JA_PATH)]] : [])]) {
  const s = openDaList(bytes, [bytes, WC]);
  check(label + ': DA list form 9900 opens with 2 DAs',
    !!s.form && s.form.id === 9900 && !!s.list &&
    JSON.stringify(s.list.items) ===
      JSON.stringify(['acWord Count', 'SimpleClock DA']),
    'form=' + (s.form && s.form.id) +
    ' items=' + JSON.stringify(s.list && s.list.items));
  check(label + ': form window shrinks to the DA count',
    rectEq(s.form && s.form.bounds, 73, 125, 85, 33),
    JSON.stringify(s.form && s.form.bounds));
  check(label + ': list object moved with the form',
    rectEq(s.list && s.list.bounds, 73, 136, 85, 22),
    JSON.stringify(s.list && s.list.bounds));
  const title = s.form && s.form.objects.find(o => o.type === 9);
  check(label + ': title object moved with the form',
    !!title && title.bounds.x === 73 && title.bounds.y === 125,
    JSON.stringify(title && title.bounds));
  // WindowType.windowBounds @10 in the guest struct agrees.
  const wb = s.form && [0, 2, 4, 6].map(i => s.cpu.r16(s.form.ptr + 10 + i));
  check(label + ': guest windowBounds agrees',
    JSON.stringify(wb) === JSON.stringify([73, 125, 85, 33]),
    JSON.stringify(wb));
  check(label + ': no errors',
    s.palm.errorLog.length === 0 && s.palm.trapLog.length === 0,
    JSON.stringify(s.palm.errorLog));
  if (label === 'English') {
    // Hit-testing follows the moved list: tapping the first row at
    // its shifted position launches acWord Count.
    s.tap(s.list.bounds.x + 27, s.list.bounds.y + 5);
    s.run(3000000);
    check('English: tap at the shifted row launches the DA',
      !!s.palm.activeForm && s.palm.activeForm.id === 9000,
      'form=' + (s.palm.activeForm && s.palm.activeForm.id));
  }
}

// --- Many DAs: 13-row cap, arrows and PageDown scroll ---
// Extra DAs are in-memory header clones of acWord Count (distinct
// name/creator); no .prc file is patched or added.
const clones = [];
for (let i = 1; i <= 20; i++) {
  const b = Buffer.from(WC);
  b.fill(0, 0, 32);
  b.write('Extra DA ' + String(i).padStart(2, '0'), 0, 'ascii');
  b.write('x' + String(i).padStart(3, '0'), 64, 'ascii');
  clones.push(b);
}
const many = openDaList(DA_EN, [DA_EN, WC, ...clones]);
check('many DAs: list holds all 22 DAs',
  !!many.list && many.list.items.length === 22,
  'items=' + (many.list && many.list.items.length));
check('many DAs: window capped at 13 rows',
  rectEq(many.form && many.form.bounds, 73, 4, 85, 154) &&
  rectEq(many.list && many.list.bounds, 73, 15, 85, 143),
  'form=' + JSON.stringify(many.form && many.form.bounds) +
  ' list=' + JSON.stringify(many.list && many.list.bounds));
const selBefore = many.list.selection;
many.tap(153, 152); // down scroll arrow, bottom-right corner
check('many DAs: down-arrow tap scrolls one row, no selection',
  (many.list.topItem || 0) === 1 && many.list.selection === selBefore &&
  many.palm.activeForm.id === 9900,
  'top=' + many.list.topItem + ' sel=' + many.list.selection);
many.palm.queueKey(0x0C); // PageDown rocker
many.run(3000000);
check('many DAs: PageDown scrolls to the last page',
  (many.list.topItem || 0) === 9,
  'top=' + many.list.topItem + ' sel=' + many.list.selection);
many.tap(153, 20); // up scroll arrow, top-right corner
check('many DAs: up-arrow tap scrolls back one row',
  (many.list.topItem || 0) === 8 && many.palm.activeForm.id === 9900,
  'top=' + many.list.topItem);
check('many DAs: no errors',
  many.palm.errorLog.length === 0 && many.palm.trapLog.length === 0,
  JSON.stringify(many.palm.errorLog));

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
