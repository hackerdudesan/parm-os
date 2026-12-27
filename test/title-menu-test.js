'use strict';
/*
 * PARM OS 3.5 - title-tap menu tests (§4-95, ToDo 20).
 * Tapping the active form's title opens its menu bar, as on
 * hardware (user request 2026-11-28). The title box hugs the title
 * text (see PalmOS._titleTapMenu), so:
 *   - a tap on the title toggles the menu open (and closed again);
 *   - the page MENU button path is unchanged;
 *   - taps elsewhere, taps on controls in the title strip (the
 *     category popup trigger), and taps on a modal dialog's title
 *     band never open a menu.
 * Driven on the real Memo Pad (list form -> edit form -> modal
 * Details dialog) through the memory-mapped pen registers.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

const PEN = 0xFF0000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

function boot(file, steps) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false; // pacing is not what this suite pins (see menu-alert-test)
  launchApp(cpu, palm, fs.readFileSync(file), {
    systemBytes: fs.readFileSync(__dirname + '/../bundleApp/System.prc'),
  });
  const vrun0 = virtualRun(cpu, palm);
  const vrun = (n) => { try { vrun0(n); } catch (e) { s.fault = e; } };
  const s = {
    cpu, palm, fault: null,
    run: vrun,
    setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); },
    tap(x, y, s2 = 150000) { this.setPen(x, y, true); this.run(s2); this.setPen(x, y, false); this.run(s2); },
  };
  s.run(steps);
  return s;
}
const DIR = __dirname + '/../bundleApp/';

const s = boot(DIR + 'MemoPad.prc', 12000000);
check('memo pad boots to the list form', !s.fault && !s.palm.appExited && !!s.palm.activeForm && s.palm.activeForm.id === 1000);
check('list form has a menu (Options only, internal 292 Memo2)',
  !!s.palm._currentMenu() && s.palm._currentMenu().bar.pulldowns.map(p => p.title).join('/') === 'Options');

// A tap in the middle of the form is not a title tap.
s.tap(80, 80);
check('tap in the list area does not open the menu', !s.palm.menuUI);

// Title tap opens the menu; a second title tap closes it.
s.tap(10, 5);
check('title tap opens the menu', !!s.palm.menuUI,
  s.palm.menuUI && s.palm.menuUI.bar.pulldowns.map(p => p.title).join('/'));
s.tap(10, 5);
check('second title tap closes the menu', !s.palm.menuUI);

// The MENU-button path still works on the same form.
s.tap(10, 5);
check('title tap opens the menu again', !!s.palm.menuUI);
s.palm.pressMenuButton();
s.run(200000);
check('MENU button closes a title-opened menu', !s.palm.menuUI);

// The category popup trigger shares the title strip but is a
// control: its tap must reach it, not open the menu.
s.tap(147, 6);
check('category trigger tap does not open the menu', !s.palm.menuUI);
s.run(200000);

// Edit form: title tap opens its (different) menu.
s.tap(14, 153); // "New"
check('edit form opens', !!s.palm.activeForm && s.palm.activeForm.id === 1100,
  s.palm.activeForm && ('form ' + s.palm.activeForm.id));
s.tap(10, 5);
check('edit form title tap opens its menu', !!s.palm.menuUI &&
  s.palm.menuUI.bar.pulldowns.map(p => p.title).join('/') === 'Record/Edit/Options',
  s.palm.menuUI && s.palm.menuUI.bar.pulldowns.map(p => p.title).join('/'));
s.tap(10, 5);
check('edit form second title tap closes the menu', !s.palm.menuUI);

// Modal dialog: tapping the title band must NOT open a menu.
s.tap(55, 153); // "Details..."
const dlg = s.palm.activeForm;
check('details dialog is up and modal', !!dlg && dlg.id === 1200 && dlg.modal === true,
  dlg && ('form ' + dlg.id + ' modal=' + dlg.modal));
s.tap(80, 92); // centre of the dialog's title band
check('modal dialog title tap does not open a menu', !s.palm.menuUI);
s.tap(68, 147); // "Cancel"
check('dialog cancelled, back on the edit form',
  !!s.palm.activeForm && s.palm.activeForm.id === 1100 && !s.palm.menuUI,
  s.palm.activeForm && ('form ' + s.palm.activeForm.id));
check('no errors logged', s.palm.errorLog.length === 0, JSON.stringify(s.palm.errorLog));

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
