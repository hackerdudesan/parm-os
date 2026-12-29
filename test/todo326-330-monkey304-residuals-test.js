'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
/*
 * ToDos 326-330: residuals of the internal 304 1M-input monkey
 * run, investigated 2026-12-20.
 *
 * ToDo 326 (DayNotez abnormal exits x12): Parm bug. The long
 * DateFormatType values were shifted by one and spelled the
 * month out in full, so DateToAscii format 10
 * (dfDMYLongNoDay, "Dec 1995" per the official SDK 3.5
 * DateTime.h enum) returned "20. December 2026" and overflowed
 * DayNotez's 16-byte title buffer (longDateStrLength is 15
 * including the NUL). Prototypes (DateTime.h):
 *   void DateToAscii(UInt8 months, UInt8 days, UInt16 years,
 *                    DateFormatType dateFormat, Char *pString)
 *   void DateToDOWDMFormat(UInt8 months, UInt8 days,
 *                    UInt16 years, DateFormatType dateFormat,
 *                    Char *pString)
 *
 * ToDo 327 (WikiDB-PtWk callback errors x33): Parm bug. A list
 * stroke tracked on penDown was completed in a different
 * form's FrmHandleEvent after a DA list took over, calling the
 * first app's custom draw function while the DA's code occupied
 * CODE1. Every pen-tracked object (list/gadget/control/field/
 * scroll bar, like the table of ToDo 308) now discards its
 * stroke when penMove/penUp reaches another form, and
 * _deleteForm clears them all.
 *
 * ToDos 328-330 (Progect callback x4, Agenda/Date2 app errors
 * x3, TimeFlow known x1,958): app-side, verified by seed
 * replay; the monkey driver now classifies them known by
 * (app name, detail) pair. That classification lives in
 * test/monkey-multi-app.js and is not exercised here.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install();
const SP = 0xF0000;
const OUT = 0x9000;

// ---------- ToDo 326: DateToAscii / DateToDOWDMFormat ----------
// Byte args (month/day/format) sit in the high byte of their
// word slot; year is a UInt16; resultP is a pointer.
function dateTrap(word, month, day, year, format) {
  cpu.a[7] = SP;
  cpu.w8(SP, month); cpu.w8(SP + 1, 0);
  cpu.w8(SP + 2, day); cpu.w8(SP + 3, 0);
  cpu.w16(SP + 4, year);
  cpu.w8(SP + 6, format); cpu.w8(SP + 7, 0);
  cpu.w32(SP + 8, OUT);
  for (let i = 0; i < 40; i++) cpu.w8(OUT + i, 0xEE);
  palm.traps[word](palm);
  return palm.readStr(OUT);
}
// 2026-12-20 was a Sunday.
const EXPECTED = [
  '12/20/26',        // 0 dfMDYWithSlashes
  '20/12/26',        // 1 dfDMYWithSlashes
  '20.12.26',        // 2 dfDMYWithDots
  '20-12-26',        // 3 dfDMYWithDashes
  '26/12/20',        // 4 dfYMDWithSlashes
  '26.12.20',        // 5 dfYMDWithDots
  '26-12-20',        // 6 dfYMDWithDashes
  '12\x8c\x8e' + ' 20, 2026',    // 7 dfMDYLongWithComma
  '20 ' + '12\x8c\x8e' + ' 2026',     // 8 dfDMYLong
  '20. ' + '12\x8c\x8e' + ' 2026',    // 9 dfDMYLongWithDot
  '12\x8c\x8e' + ' 2026',        // 10 dfDMYLongNoDay (DayNotez month title)
  '20 ' + '12\x8c\x8e' + ', 2026',    // 11 dfDMYLongWithComma
  '2026.12.20',      // 12 dfYMDLongWithDot
  '2026 ' + '12\x8c\x8e' + ' 20',     // 13 dfYMDLongWithSpace
  '12\x8c\x8e' + " '26",         // 14 dfMYMed
  '12\x8c\x8e' + ' 26',          // 15 dfMYMedNoPost
];
EXPECTED.forEach((want, format) => {
  const got = dateTrap(0xA266, 12, 20, 2026, format);
  check('DateToAscii format ' + format + ' = "' + want + '"',
    got === want, JSON.stringify(got));
  check('DateToAscii format ' + format + ' fits longDateStrLength 15',
    got.length + 1 <= 15, got.length + 1);
});
// Worst case: September, two-digit day/year edges.
for (let format = 0; format <= 15; format++) {
  const got = dateTrap(0xA266, 9, 30, 1995, format);
  check('DateToAscii Sep format ' + format + ' fits 15 with NUL',
    got.length + 1 <= 15, JSON.stringify(got));
}
check('DateToDOWDMFormat format 7 = "Sun, Dec 20, 2026"',
  dateTrap(0xA267, 12, 20, 2026, 7) === '\x93\xfa' + ', ' + '12\x8c\x8e' + ' 20, 2026',
  JSON.stringify(dateTrap(0xA267, 12, 20, 2026, 7)));
check('DateToDOWDMFormat format 10 = "Sun, Dec 2026"',
  dateTrap(0xA267, 12, 20, 2026, 10) === '\x93\xfa' + ', ' + '12\x8c\x8e' + ' 2026');
cpu.a[7] = SP; cpu.w8(SP, 3); cpu.w8(SP + 1, 0); // choice 3 = longDateFormat
palm.traps[0xA2D1](palm); // PrefGetPreference
check('longDateFormat factory default is 7 (dfMDYLongWithComma)',
  (cpu.d[0] >>> 0) === 7, cpu.d[0] >>> 0);

// ---------- ToDo 327: pen-tracked stroke form guards ----------
const EVADDR = 0x9100;
function penEvent(eType, x, y) {
  cpu.w16(EVADDR, eType); cpu.w8(EVADDR + 2, 0);
  cpu.w16(EVADDR + 4, x); cpu.w16(EVADDR + 6, y);
  cpu.w16(EVADDR + 8, 0); cpu.w32(EVADDR + 10, 0);
  return EVADDR;
}
const formA = { id: 1300, objects: [] };
const formB = { id: 9900, objects: [] };

// List: penUp in another form must discard, not redraw/select.
let drawCalls = 0;
const lst = { form: formA, id: 1301, pendingItem: 2, highlightItem: 2,
  selection: 0, topItem: 0, bounds: { x: 0, y: 15, w: 160, h: 121 },
  items: ['a', 'b', 'c'], drawFn: 0x10061c };
palm._drawListItems = () => { drawCalls++; };
palm.pendingLst = lst;
palm._frmHandleEvent(formB, penEvent(2, 139, 45)); // penUp
check('stale list stroke discarded on penUp in another form',
  palm.pendingLst === null && lst.pendingItem === undefined &&
  lst.highlightItem === undefined);
check('stale list stroke does not redraw (no drawFn call path)',
  drawCalls === 0, drawCalls);

// Gadget / control / field / scroll bar: same discard.
const gadget = { form: formA, id: 1400 };
palm.pendingGadget = gadget;
palm._frmHandleEvent(formB, penEvent(3, 10, 10)); // penMove
check('stale gadget stroke discarded', palm.pendingGadget === null);

const ctl = { form: formA, id: 1500, state: 1, _invTrack: true,
  _invShown: true, bounds: { x: 0, y: 0, w: 20, h: 10 } };
palm.pendingCtl = ctl;
palm._frmHandleEvent(formB, penEvent(2, 10, 5));
check('stale control stroke discarded and state reset',
  palm.pendingCtl === null && ctl.state === 0 && !ctl._invTrack);

palm.pendingFld = { obj: { form: formA }, form: formA, anchor: 0 };
palm._frmHandleEvent(formB, penEvent(3, 10, 10));
check('stale field stroke discarded', palm.pendingFld === null);

palm.pendingScl = { obj: { form: formA }, form: formA };
palm._frmHandleEvent(formB, penEvent(2, 10, 10));
check('stale scroll-bar stroke discarded', palm.pendingScl === null);

// Same-form strokes are untouched by the guard: a list penUp in
// its own form still selects.
const lst2 = { form: formA, id: 1301, pendingItem: 1, highlightItem: 1,
  selection: 0, topItem: 0, bounds: { x: 0, y: 15, w: 160, h: 121 },
  items: ['a', 'b', 'c'] };
palm.pendingLst = lst2;
const queued = [];
palm._queueEvent = (t, o) => queued.push([t, o]);
palm._frmHandleEvent(formA, penEvent(2, 10, 15 + 11)); // item 1
check('same-form list penUp still selects item 1',
  lst2.selection === 1 && queued.length === 1,
  JSON.stringify([lst2.selection, queued.length]));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
