'use strict';
/*
 * ToDo 206: Todo2 app errors in the 1M monkey run (internal 237):
 * ToDo.c:1729 "Record not found" x11, ToDo.c:2056 "Bad record" x3
 * and ToDo.c:1896 "Record not found" x3 (the latter two always
 * together, on Attach Note).
 *
 * All three sites are DmQueryRecord(ToDoDB, CurrentRecord) == NULL
 * in the Details-form init (1729), the Note-form init (2056) and
 * the Note draw (1896). The app guards both entries with a single
 * "editing a record" flag, trusting it to imply CurrentRecord is
 * valid. Its list-scroll handler breaks that invariant itself --
 * it sets CurrentRecord = 0xFFFF without clearing the flag -- so
 * on hardware the flag must already have been cleared by the
 * pen-down routing (tblExit -> save/clear edit state) before a
 * scroll button can be tracked.
 *
 * Root cause (general Control/Menu Manager path, no app special
 * case): the command bar's feedback strip (shown for ~1 s after a
 * command shortcut, e.g. CMD+S "Select All") consumes pen-down/up
 * events that land in the strip (y 145..159) in MenuHandleEvent,
 * but Parm's repeating-control generator (ToDo 205) exempted the
 * feedback state from its overlay block on the grounds that
 * feedback "lets pen events through". It does -- except in the
 * strip itself. A tap on Todo2's scroll-down repeater (control
 * 1009, inside the strip) during feedback therefore produced a
 * ctlRepeat with no preceding pen-down routing: the list scrolled,
 * CurrentRecord became 0xFFFF, the editing flag stayed set, and
 * the next Details tap (or CMD+A Attach Note) opened its form on
 * record 0xFFFF.
 *
 * Fix: _repeaterBlocked takes the pen position and blocks arming
 * and pumping while the command-bar feedback strip covers the
 * pen, matching the strip's pen consumption in _menuHandleEvent.
 * A repeater outside the strip during feedback still repeats,
 * because MenuHandleEvent lets those pen events through.
 */
require('./fixture-guard').need('bundleApp/ToDo.prc', 'bundleApp/System.prc');
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');
const D = __dirname + '/../bundleApp/';
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const todoBytes = new Uint8Array(fs.readFileSync(D + 'ToDo.prc'));
const PEN = 0xFF0000;

function launch() {
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  launchApp(cpu, palm, todoBytes, { systemBytes });
  const run = virtualRun(cpu, palm, { base: 0 });
  const setPen = (x, y, down) => { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  const tap = (x, y, s) => { setPen(x, y, true); run(s || 400000); setPen(x, y, false); run(s || 400000); };
  const ctl = (text) => palm.activeForm.objects.find(o => o.type === 1 && o.text === text);
  const tapCtl = (text) => {
    const o = ctl(text);
    tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1));
    run(800000);
  };
  const add = (text) => {
    tapCtl('New');
    for (const ch of text) { palm.queueKey(ch.charCodeAt(0)); run(150000); }
    tap(80, 140); run(800000); // commit tap below the list
  };
  const table = () => {
    const o = palm.activeForm && palm.activeForm.objects.find(o => o.type === 3);
    return o ? palm._tblState(o) : null;
  };
  run(20000000);
  return { cpu, palm, run, tap, tapCtl, add, table,
    advance: (ms) => { run.advance(ms); run(1000000); } };
}
function appErrors(palm) {
  return palm.errorLog.filter(e => e.kind === 'app').map(e => e.detail + ' x' + e.count);
}
function setupEditingList(h) {
  for (let i = 0; i < 15; i++) h.add('Item' + i);
  h.tap(153, 148); h.run(1000000); // scroll up to the top
  h.tap(60, 24); h.run(800000); // select/edit the first row
}

// --- Scenario A: feedback strip over the scroll repeater, then
// Details. The list must not scroll under the feedback, and
// Details must open the selected record without a 1729 error.
{
  const h = launch();
  setupEditingList(h);
  check('A: editing first row', h.table() && h.table().editing &&
    h.table().rows[0].idClean === 0,
    h.table() && ('ed=' + h.table().editing + ' row0=' + h.table().rows[0].idClean));
  h.palm.pressCommandButton(); h.run(600000);
  h.palm.queueKey('s'.charCodeAt(0)); h.run(400000); // CMD+S Select All
  check('A: command-bar feedback is up',
    !!(h.palm.cmdBar && h.palm.cmdBar.feedback),
    h.palm.cmdBar && h.palm.cmdBar.feedback);
  h.tap(155, 159); h.run(1000000); // scroll-down repeater, in the strip
  check('A: list did not scroll under feedback',
    h.table() && h.table().rows[0].idClean === 0,
    h.table() && ('row0=' + h.table().rows[0].idClean));
  check('A: still editing the selected row',
    h.table() && h.table().editing);
  h.advance(2000); // feedback expires
  h.tap(54, 153); h.run(1000000); // Details...
  check('A: Details form opened', h.palm.activeForm.id === 1200,
    'form=' + h.palm.activeForm.id);
  check('A: no app errors (no ToDo.c:1729)',
    appErrors(h.palm).length === 0, JSON.stringify(appErrors(h.palm)));
}

// --- Scenario B: same state, Attach Note (CMD+A) instead of
// Details. No 2056/1896 pair.
{
  const h = launch();
  setupEditingList(h);
  h.palm.pressCommandButton(); h.run(600000);
  h.palm.queueKey('s'.charCodeAt(0)); h.run(400000);
  h.tap(155, 159); h.run(1000000);
  h.advance(2000);
  h.palm.pressCommandButton(); h.run(600000);
  h.palm.queueKey('a'.charCodeAt(0)); h.run(1000000); // CMD+A Attach Note
  check('B: Note form opened', h.palm.activeForm.id === 10950,
    'form=' + h.palm.activeForm.id);
  check('B: no app errors (no ToDo.c:2056/1896)',
    appErrors(h.palm).length === 0, JSON.stringify(appErrors(h.palm)));
}

// --- Scenario C (positive control): no command bar; the same
// scroll tap scrolls, and a following Details tap is the app's
// "select an item first" alert path, still error-free.
{
  const h = launch();
  setupEditingList(h);
  h.tap(155, 159); h.run(1000000);
  check('C: scroll tap scrolls without feedback',
    h.table() && h.table().rows[0].idClean > 0,
    h.table() && ('row0=' + h.table().rows[0].idClean));
  h.tap(54, 153); h.run(1000000);
  check('C: no app errors', appErrors(h.palm).length === 0,
    JSON.stringify(appErrors(h.palm)));
}

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
