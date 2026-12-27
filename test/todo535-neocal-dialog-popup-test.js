'use strict';
/* ToDo 535: a popup trigger inside a FrmDoDialog must pop its
 * linked list. _modalActive() counted the dialog itself as a
 * blocking modal, so the OS popup fallback never ran inside
 * FrmDoDialog (NeoCal form 6300 "Input Method", form 1100
 * Preferences): the trigger inverted and nothing opened, and
 * monkey input then piled into the field behind it. The modal
 * check now excludes the dialog that owns the form, while a
 * nested modal opened by the handler still blocks stacking. */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const prcPath = path.join(__dirname, '../testapp/NeoCal.prc');
if (!fs.existsSync(prcPath)) {
  console.log('SKIP NeoCal.prc fixture absent');
  process.exit(0);
}
const SYS = new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc')));
const app = new Uint8Array(fs.readFileSync(prcPath));
const cpu = new CPU68K(), palm = new PalmOS(cpu);
palm._setScreenMode(8, true);
launchApp(cpu, palm, app, { systemBytes: SYS, installedApps: [app], embeddedApps: [app] });
function run(n) {
  for (let i = 0; i < n && !cpu.halted && !cpu.error && !palm.appExited; i++) {
    try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
  }
}
run(3000000);
check('NeoCal dialog form up', !!palm.activeForm && palm.activeForm.id === 6300,
  palm.activeForm && palm.activeForm.id);
const BTN = 0xFF0006;
function tap(x, y) {
  cpu.mem[BTN - 6] = 1; cpu.w16(BTN - 4, x); cpu.w16(BTN - 2, y); run(600000);
  cpu.mem[BTN - 6] = 0; cpu.w16(BTN - 4, x); cpu.w16(BTN - 2, y); run(600000);
}
// Popup trigger 6302 at (32,20) 44x12, linked list 6303.
tap(54, 26);
check('popup opens inside FrmDoDialog', !!palm.dynPopup,
  'dynPopup=' + !!palm.dynPopup + ' err=' + (cpu.error || 'none'));
if (palm.dynPopup) {
  const items = palm._popupItems(palm.dynPopup);
  check('popup has items', items.length > 0, items.length);
  const b = palm.dynPopup.box;
  // Tap the second row (Precedence) if present, else the first.
  const row = Math.min(1, items.length - 1);
  tap(b.x + 10, b.y + row * (palm.dynPopup.rowH || 11) + 5);
  check('popup closes after selection', !palm.dynPopup);
  run(1000000);
  check('no CPU error after selection', !cpu.error, cpu.error || 'none');
}
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
