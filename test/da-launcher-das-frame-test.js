'use strict';
/*
 * ToDo 167 (§4-238) — DA Launcher's DAs screen had no list frame
 * and took a modal title band / outer dialog frame.
 *
 * Form 1500's resource header is dialog + saveBehind but NOT
 * modal, with frameType noFrame (windowFlags 0x1200, formAttr
 * 0x8800, bounds 2,2,156,156). Parm classified every non-full-
 * screen form as modal from its bounds, so FrmDrawForm painted
 * the centered dialog band and a 2px frame in the screen-edge
 * outset. The reference emulator instead shows the normal title
 * box/rule and no outer frame. Separately, _drawListItems never
 * drew the inline list's 1px rectangle frame in the outset of
 * its bounds (list 22,20,120,110; frame x=21/142, y=19/130).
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

function openDas(daBytes) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const vrun = virtualRun(cpu, palm, { base: 0 });
  launchApp(cpu, palm, daBytes,
    { systemBytes: SYS, installedApps: [daBytes, WC] });
  const s = {
    cpu, palm,
    run: vrun,
    tap(x, y) {
      cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
      s.run(600000);
      cpu.mem[PEN] = 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
      s.run(600000);
    },
    ink(x0, y0, x1, y1) { return this.inkVal(x0, y0, x1, y1, 255); },
    inkVal(x0, y0, x1, y1, v) {
      const t = palm._screenTarget();
      let n = 0;
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++)
          if (palm._getVal(t, x, y) === v) n++;
      return n;
    },
    palm,
  };
  s.run(12000000);
  const btn = palm.activeForm.objects.find(o => o.id === 1203);
  s.tap(btn.bounds.x + (btn.bounds.w >> 1),
    btn.bounds.y + (btn.bounds.h >> 1));
  s.run(1000000);
  s.form = palm.activeForm;
  s.list = s.form && s.form.objects.find(o => o.type === 2);
  return s;
}

for (const [label, bytes] of [['English', DA_EN],
    ...(fs.existsSync(DA_JA_PATH)
      ? [['Japanese', fs.readFileSync(DA_JA_PATH)]] : [])]) {
  const s = openDas(bytes);
  const f = s.form;
  check(label + ': DAs form 1500 opens with both DAs',
    !!f && f.id === 1500 && !!s.list &&
    JSON.stringify(s.list.items) ===
      JSON.stringify(['acWord Count', 'SimpleClock DA']),
    'form=' + (f && f.id) +
    ' items=' + JSON.stringify(s.list && s.list.items));
  check(label + ': form is dialog + saveBehind, not modal, noFrame',
    !!f && f.modal === false && f.dialog === true &&
    f.saveBehind === true && f.frameType === 0 &&
    (s.cpu.r16(f.ptr + 8) & 0x2200) === 0x0200 &&
    s.cpu.r16(f.ptr + 30) === 0,
    JSON.stringify(f && {
      modal: f.modal, dialog: f.dialog, saveBehind: f.saveBehind,
      frameType: f.frameType,
      windowFlags: '0x' + s.cpu.r16(f.ptr + 8).toString(16),
      guestFrame: s.cpu.r16(f.ptr + 30),
    }));
  check(label + ': no modal title band or outer dialog frame',
    s.ink(60, 2, 150, 14) === 0 &&
    s.ink(0, 15, 2, 140) === 0 &&
    s.ink(158, 15, 160, 140) === 0 &&
    s.ink(15, 158, 145, 160) === 0,
    'band=' + s.ink(60, 2, 150, 14) +
    ' left=' + s.ink(0, 15, 2, 140) +
    ' right=' + s.ink(158, 15, 160, 140) +
    ' bottom=' + s.ink(15, 158, 145, 160));
  check(label + ': normal title rule spans the form width',
    s.inkVal(2, 15, 158, 17, s.palm._uiIndex(21)) === 312, // IIIc form frame is purple (ToDo 472)
    'rule=' + s.inkVal(2, 15, 158, 17, s.palm._uiIndex(21)));
  check(label + ': inline list frame in the bounds outset',
    !!s.list && s.list.bounds.x === 22 && s.list.bounds.y === 20 &&
    s.list.bounds.w === 120 && s.list.bounds.h === 110 &&
    s.ink(21, 19, 143, 20) === 122 &&
    s.ink(21, 130, 143, 131) === 122 &&
    s.ink(21, 19, 22, 131) === 112 &&
    s.ink(142, 19, 143, 131) === 112,
    'top=' + s.ink(21, 19, 143, 20) +
    ' bottom=' + s.ink(21, 130, 143, 131) +
    ' left=' + s.ink(21, 19, 22, 131) +
    ' right=' + s.ink(142, 19, 143, 131));
  // Moving the selection redraws the list; the frame must survive.
  s.tap(60, s.list.bounds.y + 16);
  s.tap(60, s.list.bounds.y + 5);
  check(label + ': list frame survives selection redraws',
    s.ink(21, 19, 143, 20) === 122 &&
    s.ink(21, 130, 143, 131) === 122 &&
    s.ink(21, 19, 22, 131) === 112 &&
    s.ink(142, 19, 143, 131) === 112);
  const ok = f.objects.find(o => o.id === 1502);
  s.tap(ok.bounds.x + (ok.bounds.w >> 1),
    ok.bounds.y + (ok.bounds.h >> 1));
  s.run(1000000);
  check(label + ': OK returns to the settings form',
    !!s.palm.activeForm && s.palm.activeForm.id === 1200,
    'form=' + (s.palm.activeForm && s.palm.activeForm.id));
  check(label + ': no errors',
    s.palm.errorLog.length === 0 && s.palm.trapLog.length === 0,
    JSON.stringify(s.palm.errorLog));
}

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
