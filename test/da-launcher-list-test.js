'use strict';
/*
 * ToDo 153 (§4-224) — DA Launcher's DA list screen garbled.
 *
 * Selecting one DA, then another, left the first row's black
 * selection highlight on screen except where the redrawn text
 * cells repainted, so the list showed a two-row black block
 * (user screenshot). LstDrawList erases the list's own bounds
 * before drawing its items; the pen-tracking redraws in
 * _lstHandleEvent called _drawListItems without that erase.
 * _drawListItems now erases centrally.
 *
 * Fixtures are user-supplied (DA Launcher Japanese edition and
 * the acWord Count DA) and are not in the repository.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const DA_PATH = path.join(os.homedir(),
  'workspace/user/files/da_launcher-japanese_0_bqtq.prc');
const WC_PATH = path.join(os.homedir(), 'workspace/user/files/acwordc.prc');
require('./fixture-guard').need(DA_PATH, WC_PATH);
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');

const DA = fs.readFileSync(DA_PATH);
const WC = fs.readFileSync(WC_PATH);
const SYS = fs.readFileSync(__dirname + '/../bundleApp/System.prc');
const PEN = 0xFF0000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
let vnow = 0;
palm.nowFn = () => vnow;
launchApp(cpu, palm, DA, { systemBytes: SYS, installedApps: [DA, WC] });
const run = (n) => {
  for (let i = 0; i < n && !cpu.halted && !palm.appExited; i++) {
    cpu.step();
    if ((i & 16383) === 0) vnow += 10;
  }
};
const tap = (x, y) => {
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  run(600000);
  cpu.mem[PEN] = 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  run(600000);
};
run(12000000);
check('DA Launcher boots to its settings form',
  !!palm.activeForm && palm.activeForm.id === 1200);

tap(126, 150); // DA一覧 button
const list = palm.activeForm &&
  palm.activeForm.objects.find(o => o.type === 2);
check('DA list form opens with both DAs',
  !!palm.activeForm && palm.activeForm.id === 1500 && !!list &&
  list.items.length === 2 && list.items[0] === 'acWord Count' &&
  list.items[1] === 'SimpleClock DA',
  'form=' + (palm.activeForm && palm.activeForm.id) +
  ' items=' + JSON.stringify(list && list.items));

const inkIn = (x0, y0, x1, y1) => {
  const t = palm._screenTarget();
  const selFill = palm._uiIndex(3); // UIObjectSelectedFill (ToDo 442)
  let n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++)
      if (palm._getVal(t, x, y) === selFill) n++;
  return n;
};
// List bounds are (22,20,120,110); rows are 11px. The area right
// of the item text is solid selected-fill only while that row is
// selected (black before ToDo 442).
const rowRightInk = (row) =>
  inkIn(100, list.bounds.y + row * 11, 142, list.bounds.y + row * 11 + 11);

tap(60, list.bounds.y + 11 + 5); // select SimpleClock DA (row 1)
check('selecting row 1 highlights only row 1',
  rowRightInk(1) > 400 && rowRightInk(0) === 0,
  'row0=' + rowRightInk(0) + ' row1=' + rowRightInk(1));

tap(60, list.bounds.y + 5); // select acWord Count (row 0)
check('moving the selection erases the previous highlight',
  rowRightInk(0) > 400 && rowRightInk(1) === 0,
  'row0=' + rowRightInk(0) + ' row1=' + rowRightInk(1));
check('no errors', palm.errorLog.length === 0 && palm.trapLog.length === 0,
  JSON.stringify(palm.errorLog));

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
