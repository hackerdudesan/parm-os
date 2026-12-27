'use strict';
/*
 * ToDo 144 (§4-214) real-fixture verification — Word Count DA
 * (acWord Count, type 'DAcc', creator 'acWC', user-supplied) launched
 * from DA Launcher (Japanese edition, user-supplied) while editing a
 * memo. The user reported the statistics painted over the memo at the
 * top-left in a large font while the dialog stayed blank except OK.
 * §4-214 fixed the two general-path causes (Win* coordinates are
 * draw-window-relative; FrmDoDialog must not redraw an already-drawn
 * form) and pinned them with a synthetic app
 * (dialog-draw-origin-test.js); this test drives the real DA.
 *
 * The DA builds its dialog form (tFRM 9000 at 30,40, 100x80), draws
 * it, paints the counts with WinDrawChars in form-window coordinates
 * and runs FrmDoDialog. The counts must land inside the dialog.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
require('./fixture-guard').need(
  path.join(os.homedir(), 'workspace/user/files/da_launcher-japanese_0_bqtq.prc'),
  path.join(os.homedir(), 'workspace/user/files/acwordc_0_og3f.prc'));
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

const DA = fs.readFileSync(
  path.join(os.homedir(), 'workspace/user/files/da_launcher-japanese_0_bqtq.prc'));
const WC = fs.readFileSync(
  path.join(os.homedir(), 'workspace/user/files/acwordc_0_og3f.prc'));
const MEMO = fs.readFileSync(__dirname + '/../bundleApp/MemoPad.prc');
const SYS = fs.readFileSync(__dirname + '/../bundleApp/System.prc');
const PEN = 0xFF0000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

function boot(bytes, installed, seed) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const vrun = virtualRun(cpu, palm, { base: 0 });
  if (seed) palm.importDataDbs(seed); // host snapshot carry-over
  launchApp(cpu, palm, bytes, { systemBytes: SYS, installedApps: installed });
  const s = {
    cpu, palm,
    run: vrun,
    tap(x, y) {
      cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
      s.run(600000);
      cpu.mem[PEN] = 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
      s.run(600000);
    },
    tapObj(id) {
      const o = palm.activeForm.objects.find(q => q.id === id);
      s.tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1));
    },
  };
  s.run(12000000);
  return s;
}
function ink(s, x0, y0, x1, y1) {
  const t = s.palm._screenTarget();
  let n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++)
      if (s.palm._getVal(t, x, y) === 255) n++;
  return n;
}

// DA Launcher ON, with the Word Count DA installed alongside.
const da = boot(DA, [DA, WC]);
da.tapObj(1201); // 動作中 (ON)
const regs = da.palm.exportNotifyRegs();
check('ON registers resident notifications', regs.length > 0,
  'regs=' + regs.length);

// Memo Pad, new memo with text, editing.
const memo = boot(MEMO, [MEMO, DA, WC], da.palm.exportDataDbs());
memo.palm.importNotifyRegs(regs);
const nw = memo.palm.activeForm.objects.find(o => o.type === 1 && o.text === 'New');
memo.tap(nw.bounds.x + (nw.bounds.w >> 1), nw.bounds.y + (nw.bounds.h >> 1));
memo.run(1000000);
check('memo edit form is up',
  !!memo.palm.activeForm && memo.palm.activeForm.id === 1100,
  'form=' + (memo.palm.activeForm && memo.palm.activeForm.id));
const fld = memo.palm.activeForm.objects.find(o => o.type === 0);
memo.tap(fld.bounds.x + 20, fld.bounds.y + 5);
const text = 'Hello world this is a test memo for word counting. '.repeat(4);
for (const ch of text) { memo.palm.queueKey(ch.charCodeAt(0)); memo.run(60000); }
memo.run(2000000);
check('memo text entered', memo.palm._fldText(fld) === text,
  'len=' + memo.palm._fldText(fld).length);

// Command bar -> DA icon -> DA list -> acWord Count.
memo.palm.pressCommandButton();
memo.run(3000000);
memo.tap(150, 152); // DA Launcher icon (rightmost slot)
memo.run(3000000);
const list = memo.palm.activeForm;
const lst = list && list.objects.find(o => o.items);
check('DA list offers acWord Count',
  !!list && list.id === 9900 && !!lst && lst.items.includes('acWord Count'),
  JSON.stringify(lst && lst.items));
const row = lst ? lst.items.indexOf('acWord Count') : -1;

// Capture WinDrawChars painting while the DA runs.
const painted = [];
const origColor = memo.palm._drawTextColor.bind(memo.palm);
memo.palm._drawTextColor = (x, y, str, opts) => {
  painted.push([x, y, str]);
  return origColor(x, y, str, opts);
};
if (lst && row >= 0)
  memo.tap(lst.bounds.x + 27, lst.bounds.y + row * 11 + 5);
memo.run(3000000);

const dlg = memo.palm.activeForm;
check('Word Count dialog is up (FrmDoDialog)',
  !!memo.palm.doDialog && !!dlg && dlg.id === 9000 && dlg.drawn,
  'form=' + (dlg && dlg.id));
check('dialog bounds are 30,40 100x80',
  !!dlg && dlg.bounds.x === 30 && dlg.bounds.y === 40 &&
  dlg.bounds.w === 100 && dlg.bounds.h === 80,
  JSON.stringify(dlg && dlg.bounds));
const stats = painted.filter(p => /Japanese:|English:|lines|Total:/.test(p[2]));
check('all four statistic lines painted', stats.length === 4,
  JSON.stringify(painted));
check('statistics land inside the dialog',
  stats.length === 4 && stats.every(p =>
    p[0] >= 30 && p[0] < 130 && p[1] >= 40 && p[1] < 103),
  JSON.stringify(stats));
check('nothing painted at the screen top-left',
  painted.every(p => p[0] >= 30), JSON.stringify(painted));
check('dialog interior has ink (not blank)',
  ink(memo, 32, 42, 128, 103) > 100,
  'ink=' + ink(memo, 32, 42, 128, 103));
check('no errors while the DA runs',
  memo.palm.errorLog.length === 0 && memo.palm.trapLog.length === 0,
  JSON.stringify(memo.palm.errorLog));

// OK returns to the memo being edited.
memo.tapObj(9001);
memo.run(3000000);
check('OK returns to the memo edit form',
  !!memo.palm.activeForm && memo.palm.activeForm.id === 1100 &&
  memo.palm.errorLog.length === 0 && memo.palm.trapLog.length === 0,
  'form=' + (memo.palm.activeForm && memo.palm.activeForm.id) +
  ' ' + JSON.stringify(memo.palm.errorLog));

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
