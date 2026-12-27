'use strict';
/*
 * ToDo 205: Date2 residual app errors in the 1M monkey run
 * (internal 237): DateDay.c:4448 "Record not on day" x10,
 * DateDay.c:4373 "Wrong record" x5, DateDay.c:5223 "Error saving
 * appointment" x2, plus one abnormal exit.
 *
 * Root cause (general Control/Menu Manager path, no app special
 * case): Parm armed its repeating-control (style 5) ctlRepeat
 * generator in _penSample, at raw pen-down sampling time, before
 * any event routing. A pen-down that the Menu Manager consumes --
 * e.g. a tap in the menu bar while a pull-down is open, landing
 * on Date Book's next-day repeater (control 1010, x149..159,
 * y0..12, inside the menu-bar strip) -- therefore still produced
 * ctlRepeatEvents. The day stepped repeatedly under the open
 * menu while the day-view table was editing an appointment, so
 * the edit record was no longer on the displayed day: 4448 x2 on
 * the step, then 4373 + 5223 (+ Datebook.c:964) when the app
 * saved on exit.
 *
 * Official basis: the documented event loop is SysHandleEvent ->
 * MenuHandleEvent -> ApplicationHandleEvent -> FrmDispatchEvent
 * (Palm Programming: The Developer's Guide, ch.4; SDK Reference
 * Document 3003-002, Menus/Events). ctlEnter/ctlRepeat events are
 * posted by CtlHandleEvent, reached only through FrmDispatchEvent
 * when MenuHandleEvent leaves the pen-down unhandled. A pen-down
 * the menu consumes can never start control tracking on hardware.
 *
 * Fix: _armRepeater refuses to arm while a menu, command bar
 * (non-feedback), alert, or modal overlay (SelectDay/SelectTime/
 * popup list/category edit/font select/phone lookup/security
 * select/help/dynamic popup) is up, uses the same hit test as
 * form routing (usable + enabled + visible, topmost control
 * wins), and _pumpRepeater disarms if such an overlay appears
 * while the pen is held.
 */
require('./fixture-guard').need('bundleApp/Datebook.prc', 'bundleApp/System.prc');
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const D = __dirname + '/../bundleApp/';
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const dateBytes = new Uint8Array(fs.readFileSync(D + 'Datebook.prc'));
const installed = [new Uint8Array(fs.readFileSync(__dirname + '/../bundleApp/Launcher.prc')),
  ...['Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc']
    .map(f => new Uint8Array(fs.readFileSync(D + f)))];
const PEN = 0xFF0000, BTN = 0xFF0006;

function launch() {
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, dateBytes, { systemBytes, installedApps: installed });
  const run = virtualRun(cpu, palm);
  const setPen = (x, y, down) => { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  const tap = (x, y, s) => { setPen(x, y, true); run(s || 600000); setPen(x, y, false); run(s || 600000); };
  run(4000000);
  return { cpu, palm, run, tap };
}
function title(palm) {
  const o = palm.activeForm.objects.find(o => o.type === 9);
  return o ? o.text : '';
}
function appErrors(palm) {
  return palm.errorLog.filter(e => e.kind === 'app').map(e => e.detail + ' x' + e.count);
}

// --- Scenario A: menu open, tap the next-day repeater in the bar.
// The menu consumes the pen-down; no ctlRepeat may fire, the day
// must not step, and the exit save must be clean.
{
  const { cpu, palm, run, tap } = launch();
  const day0 = title(palm);
  tap(80, 40); // empty slot: start editing a new appointment
  palm.queueKey('Q'.charCodeAt(0)); run(300000);
  tap(1, 11); // title tap opens the menu
  check('A: menu is open', !!palm.menuUI);
  tap(154, 6, 1500000); // next-day repeater (1010), inside menu bar
  check('A: no app errors after repeater tap under menu',
    appErrors(palm).length === 0, JSON.stringify(appErrors(palm)));
  check('A: displayed day did not step', title(palm) === day0,
    day0 + ' -> ' + title(palm));
  cpu.mem[BTN] = 1; run(2000000); cpu.mem[BTN] = 0; run(500000);
  check('A: app exited on HOME', palm.appExited);
  check('A: exit save clean (no 4373/5223/964)',
    appErrors(palm).length === 0, JSON.stringify(appErrors(palm)));
  const db = palm.databases.find(d => d.name === 'DatebookDB');
  check('A: appointment record saved', db && db.records.length === 1,
    db && db.records.length);
}

// --- Scenario B (positive control): no menu, tap the same
// repeater; the day must step exactly as before the fix.
{
  const { palm, tap } = launch();
  const day0 = title(palm);
  tap(154, 6, 600000);
  check('B: repeater steps the day without a menu',
    title(palm) !== day0, day0 + ' -> ' + title(palm));
  check('B: no app errors', appErrors(palm).length === 0,
    JSON.stringify(appErrors(palm)));
}

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
