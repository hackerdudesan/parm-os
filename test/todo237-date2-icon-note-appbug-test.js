'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
/*
 * ToDo 237: the last Date2 app error after ToDo 236
 * (internal 262 PIM monkey, 100,000 inputs: DateDay.c:4448
 * "Record not on day" x1 at input #63264).
 *
 * Deterministic replay + A5-global watch (display date at
 * A5-0x1E8, CurrentRecord at A5-0x1DC) showed the monkey
 * opened Event Details by tapping the right edge of the
 * occurrence's day-view row (the icon column, x=154), not
 * via row tap + Details button. In Details the date was
 * moved before the series start (Dec 6 occurrence of a
 * Daily series starting Dec 4, changed to Dec 1), then
 * Note -> Current -> Ok. On that entry path Date Book
 * returns to the day view WITHOUT updating the display
 * date to the saved record's date, so the day view finds
 * CurrentRecord is not on the displayed day and reports
 * "Record not on day". The Details-button entry path
 * updates the display date and is clean.
 *
 * This is a bug in the original Date Book application
 * itself, not a Parm bug: the
 * reference emulator (CloudpilotEmu, PalmVx + OS 3.5 ROM,
 * same Datebook.prc, tools/compare scenario
 * compare-icon-note.json) shows a Fatal Alert
 * "DateDay.c, Line:4448, Record not on day" for the exact
 * same sequence. Parm only records it in the error log and
 * stays on the old day, which is strictly more forgiving.
 * No product change; this test pins the characterization
 * so the error is not re-investigated as a Parm regression
 * and so a future event-delivery change that alters either
 * path is noticed.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

// Pin the wall clock to 2026-12-14: the scenario below navigates
// by relative page keys from "today" but asserts absolute dates
// (Dec 4 series start, Dec 6 occurrence, Dec 1 move target), so
// it only holds when today is 2026-12-14. TimGetSeconds derives
// "today" from Date.now() directly (parmos.js _palmNowSecs), not
// from palm.nowFn, so virtualRun's base alone cannot pin it.
// Offset form (fixed base plus real elapsed time, as in
// datebook-db-integrity.suite.js / todo201) keeps key-pulse
// expiry and other Date.now() consumers advancing; only the
// calendar reading is fixed. Noon UTC is 21:00 JST, keeping
// the date on Dec 14 under Parm's factory UTC+09:00 timezone
// (ToDo 272).
{
  const realNow = Date.now;
  const start = realNow();
  const pinned = Date.UTC(2026, 11, 14, 12, 0, 0);
  Date.now = () => pinned + (realNow() - start);
}

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const D = __dirname + '/../bundleApp/';
const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const installed = ['Launcher.prc', 'Datebook.prc', 'MemoPad.prc',
  'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'].map(f =>
  new Uint8Array(fs.readFileSync(
    D + f)));
const PEN = 0xFF0000;

function scenario(iconEntry) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const run = virtualRun(cpu, palm, { base: Date.now() });
  launchApp(cpu, palm, installed[1],
    { systemBytes, installedApps: installed });
  run(3000000);
  const setPen = (x, y, d) => {
    cpu.mem[PEN] = d ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  };
  const tap = (x, y) => {
    setPen(x, y, true); run(400000);
    setPen(x, y, false); run(400000); run(1000000);
  };
  const key = c => { palm.queueKey(c); run(600000); };
  const obj = (f, id) => palm._formById(f).objects.find(o => o.id === id);
  const tapObj = (f, id) => {
    const o = obj(f, id);
    tap(o.bounds.x + o.bounds.w / 2, o.bounds.y + o.bounds.h / 2);
  };
  // 2026-12-14 (pinned wall clock) -> Dec 4, create a Daily
  // appointment, then move to the Dec 6 occurrence.
  for (let i = 0; i < 10; i++) key(0x0B); // chrPageUp
  tap(80, 42);
  for (const c of 'Alpha') key(c.charCodeAt(0));
  tapObj(1000, 1016); // Details
  tapObj(1300, 1313); // Repeat
  tapObj(1400, 1403); // Day
  tapObj(1400, 1430); // repeat OK
  tapObj(1300, 1316); // Details OK
  for (let i = 0; i < 2; i++) key(0x0C); // chrPageDown -> Dec 6
  if (iconEntry) {
    tap(154, 42); // row icon column: opens Details directly
  } else {
    tap(80, 42);
    tapObj(1000, 1016); // Details button
  }
  const detailsDate = obj(1300, 1305).text;
  tapObj(1300, 1305); // date selector -> SelectDay
  const cell = palm._selDayLayout().days.find(d => d.day === 1);
  tap(cell.x + cell.w / 2, cell.y + cell.h / 2); // Dec 1
  tapObj(1300, 1319); // Note -> Repeating Event dialog
  if (palm.activeForm.id === 2100) tapObj(2100, 2103); // Current
  tapObj(10950, 10902); // Note Ok
  return {
    detailsDate,
    form: palm.activeForm && palm.activeForm.id,
    title: obj(1000, 0).text,
    errors: palm.errorLog.map(e => e.detail + ' x' + e.count),
  };
}

const icon = scenario(true);
check('icon entry: Details shows the Dec 6 occurrence',
  icon.detailsDate === '\x93\xfa' + ', 12/6/26', icon.detailsDate);
check('icon entry: app bug reproduces (Record not on day, ' +
  'display date stays Dec 6) — Fatal Alert on the reference',
  icon.form === 1000 && icon.title === '12\x8c\x8e' + ' 6, 26' &&
  icon.errors.some(e => e.includes('Record not on day')),
  JSON.stringify(icon));

const btn = scenario(false);
check('Details-button entry: clean, display date follows ' +
  'the saved record to Dec 1',
  btn.form === 1000 && btn.title === '12\x8c\x8e' + ' 1, 26' &&
  btn.errors.length === 0,
  JSON.stringify(btn));

console.log(fails === 0
  ? 'TODO237-DATE2-ICON-NOTE-APPBUG ALL PASS'
  : 'TODO237-DATE2-ICON-NOTE-APPBUG FAILURES: ' + fails);
process.exit(fails === 0 ? 0 : 1);
