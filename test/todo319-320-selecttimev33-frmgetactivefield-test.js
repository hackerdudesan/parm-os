'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDos 319/320 (internal 300 pre-test):
 *  319 $A25B SelectTimeV33 (HappyDays, 1 call in the formal
 *      internal 299 monkey test, §4-421)
 *  320 $A445 FrmGetActiveField (Agenda, 1 call, same run)
 *
 * Official prototypes verified before implementation against
 * the Palm OS SDK Reference (Date and Time Selector; the
 * Compatibility appendix notes that in Palm OS 3.5 the old
 * SelectTime was renamed SelectTimeV33) and the SDK headers
 * (sysTrapSelectTimeV33 0xA25B in SDK 3.5 CoreTraps.h;
 * sysTrapFrmGetActiveField 0xA445 in SDK 5r4 CoreTraps.h,
 * absent from SDK 3.5):
 *   Boolean SelectTimeV33(TimeType *startTimeP,
 *                         TimeType *EndTimeP,
 *                         Boolean untimed, Char *title,
 *                         Int16 startOfDay)
 *   FieldType *FrmGetActiveField(void)
 * SelectTimeV33 shows start/end times for selection; OK
 * writes the selected values back and returns true, Cancel
 * returns false, and choosing no time writes noTime (-1,
 * word 0xFFFF) to both pointers. startOfDay (0-12) is the
 * hour at the top of the hour list. The old form has no
 * endOfDay/startOfDisplay arguments.
 * FrmGetActiveField returns the field with the focus in the
 * active form (a table's built-in edit field while editing),
 * or NULL when no field is active.
 *
 * Same-kind check while verifying 319: SelectOneTime's
 * official prototype is
 *   Boolean SelectOneTime(Int16 *hour, Int16 *minute,
 *                         const Char *titleP)
 * -- the packed-TimeType form implemented for ToDo 291 was
 * the wrong ABI and is corrected in this change (its test
 * is updated in todo291-296-...-test.js).
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install();
const SP = 0x8000;
const PEN = 0xFF0000;
const START = 0x9000, END = 0x9002, TITLE = 0x9100;

function call(trap, setup) {
  cpu.a[7] = SP;
  for (let i = 0; i < 64; i++) cpu.w8(SP + i, 0);
  if (setup) setup();
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}
function setStr(addr, s) {
  for (let i = 0; i < s.length; i++) cpu.w8(addr + i, s.charCodeAt(i));
  cpu.w8(addr + s.length, 0);
}
function tap(x, y) {
  const setPen = (down) => {
    cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  };
  palm.selTime.phase = 'waitDown';
  setPen(true); palm._pollSelectTime();
  setPen(false); palm._pollSelectTime();
}
const v33Args = (untimed, startOfDay) => () => {
  cpu.w32(SP, START); cpu.w32(SP + 4, END);
  cpu.w8(SP + 8, untimed ? 1 : 0); // Boolean in the HIGH byte
  cpu.w8(SP + 9, 0x5A);            // junk low byte must be ignored
  cpu.w32(SP + 10, TITLE);
  cpu.w16(SP + 14, startOfDay & 0xFFFF);
};

check('SelectTimeV33 trap is implemented and named',
  typeof palm.traps[0xA25B] === 'function' && trapName(0xA25B) === 'SelectTimeV33',
  trapName(0xA25B));
check('FrmGetActiveField trap is implemented and named',
  typeof palm.traps[0xA445] === 'function' && trapName(0xA445) === 'FrmGetActiveField',
  trapName(0xA445));
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);

// ---------- 319: SelectTimeV33 ----------
{
  cpu.w16(START, 0x0905); cpu.w16(END, 0x0A05); // 9:05-10:05
  setStr(TITLE, 'Alarm');
  cpu.w8(PEN, 0);
  call(0xA25B, v33Args(false, 8));
  check('V33 opens the start/end dialog with caller times/title',
    !!palm.selTime && palm.selTime.v33 === true && !palm.selTime.oneTime &&
    palm.selTime.start.h === 9 && palm.selTime.start.m === 5 &&
    palm.selTime.end.h === 10 && palm.selTime.end.m === 5 &&
    palm.selTime.title === 'Alarm');
  check('V33 hour list top is startOfDay',
    palm.selTime.hourTop === 8, 'top=' + palm.selTime.hourTop);
  check('V33 All Day ends at the standard 18:00 day end',
    palm.selTime.startOfDay === 8 && palm.selTime.endOfDay === 18);
  // Pick hour row 3 (11) for start, then OK.
  tap(105, 20 + 33);
  tap(25, 146); // OK
  const ret = call(0xA25B, v33Args(false, 8));
  check('V33 OK returns true and writes back 11:05-10:05',
    ret === 1 && cpu.r16(START) === 0x0B05 && cpu.r16(END) === 0x0A05,
    ret + '/0x' + cpu.r16(START).toString(16) + '/0x' + cpu.r16(END).toString(16));
  check('V33 dialog dismissed after OK', palm.selTime === null);
}
{
  cpu.w16(START, 0x0900); cpu.w16(END, 0x0A00);
  cpu.w8(PEN, 0);
  call(0xA25B, v33Args(false, 8));
  tap(105, 20);  // change working start hour
  tap(68, 146);  // Cancel
  const ret = call(0xA25B, v33Args(false, 8));
  check('V33 Cancel returns false and writes nothing',
    ret === 0 && cpu.r16(START) === 0x0900 && cpu.r16(END) === 0x0A00,
    ret + '/0x' + cpu.r16(START).toString(16));
}
{
  cpu.w16(START, 0x0900); cpu.w16(END, 0x0A00);
  cpu.w8(PEN, 0);
  call(0xA25B, v33Args(true, 8)); // untimed
  check('V33 untimed opens with no active time box',
    palm.selTime.untimed === true && palm.selTime.activeBox === null);
  tap(37, 123); // No Time
  const ret = call(0xA25B, v33Args(true, 8));
  check('V33 No Time returns true and writes noTime to both',
    ret === 1 && cpu.r16(START) === 0xFFFF && cpu.r16(END) === 0xFFFF,
    ret + '/0x' + cpu.r16(START).toString(16) + '/0x' + cpu.r16(END).toString(16));
}
{
  cpu.w16(START, 0xFFFF); cpu.w16(END, 0xFFFF);
  cpu.w8(PEN, 0);
  call(0xA25B, v33Args(true, 8));
  tap(37, 103); // All Day: resolves immediately
  const ret = call(0xA25B, v33Args(true, 8));
  check('V33 All Day returns true with startOfDay:00-18:00',
    ret === 1 && cpu.r16(START) === 0x0800 && cpu.r16(END) === 0x1200,
    ret + '/0x' + cpu.r16(START).toString(16) + '/0x' + cpu.r16(END).toString(16));
}
{
  // startOfDay past 18: All Day end caps at 23:00, list top
  // still follows startOfDay (clamped viewport rule).
  cpu.w16(START, 0x1400); cpu.w16(END, 0x1500);
  cpu.w8(PEN, 0);
  call(0xA25B, v33Args(false, 20));
  check('V33 startOfDay=20: All Day end is 23:00',
    palm.selTime.endOfDay === 23);
  tap(37, 103); // All Day
  const ret = call(0xA25B, v33Args(false, 20));
  check('V33 All Day with startOfDay=20 writes 20:00-23:00',
    ret === 1 && cpu.r16(START) === 0x1400 && cpu.r16(END) === 0x1700,
    ret + '/0x' + cpu.r16(START).toString(16) + '/0x' + cpu.r16(END).toString(16));
}
{
  // The newer SelectTime still resolves through its own path
  // (variant separation in the shared finish handler).
  cpu.w16(START, 0x0900); cpu.w16(END, 0x0A00);
  cpu.w8(PEN, 0);
  const args = () => {
    cpu.w32(SP, START); cpu.w32(SP + 4, END);
    cpu.w8(SP + 8, 0); cpu.w32(SP + 10, TITLE);
    cpu.w16(SP + 14, 8); cpu.w16(SP + 16, 18); cpu.w16(SP + 18, 8);
  };
  call(0xA3C6, args);
  check('SelectTime (new) opens as the non-V33 variant',
    !!palm.selTime && !palm.selTime.v33 && !palm.selTime.oneTime);
  tap(25, 146); // OK
  const ret = call(0xA3C6, args);
  check('SelectTime (new) OK still writes back and returns true',
    ret === 1 && cpu.r16(START) === 0x0900 && cpu.r16(END) === 0x0A00);
}

// ---------- 320: FrmGetActiveField ----------
{
  const field = { type: 0, id: 1001, ptr: 0x5000, bounds: { x: 0, y: 0, w: 80, h: 12 } };
  const button = { type: 1, id: 1002, ptr: 0x5100, bounds: { x: 0, y: 20, w: 40, h: 12 } };
  const table = {
    type: 3, id: 1003, ptr: 0x5200, bounds: { x: 0, y: 40, w: 120, h: 55 },
    numRows: 5, numColumns: 3,
  };
  const form = {
    id: 1000, ptr: 0x4F00, objects: [field, button, table],
    focusObj: null, focusIndex: -1, drawn: true,
  };
  field.form = button.form = table.form = form;
  palm.formsByPtr.set(form.ptr, form);
  const active = () => call(0xA445);
  const getFocus = () => call(0xA178, () => cpu.w32(SP, form.ptr));

  palm.activeForm = null;
  check('no active form -> NULL', active() === 0);
  palm.activeForm = form;
  check('no focus -> NULL', active() === 0);

  palm._setFocusObj(form, field);
  check('focused field -> its FieldType pointer',
    active() === field.ptr, '0x' + active().toString(16));
  check('FrmGetFocus agrees (field index 0)', getFocus() === 0);

  palm._setFocusObj(form, button);
  check('focused button (non-field) -> NULL', active() === 0);

  palm._setFocusObj(form, table);
  check('focused non-editing table -> NULL', active() === 0);

  const t = palm._tblState(table);
  const editField = { type: 0, id: 0, ptr: 0x5300, bounds: { x: 0, y: 40, w: 40, h: 11 }, form, isTblField: true };
  table.table = t;
  t.editing = true; t.editField = editField;
  palm._setFocusObj(form, editField);
  check('table editing -> the table edit field pointer',
    active() === editField.ptr, '0x' + active().toString(16));
  check('FrmGetFocus still reports the owning table index',
    getFocus() === 2, 'focus=' + getFocus());

  // Focus recorded only as an index (no focusObj) still works.
  form.focusObj = null; form.focusIndex = 0;
  check('index-only focus on the field -> its pointer',
    active() === field.ptr);
  form.focusObj = null; form.focusIndex = 2;
  check('index-only focus on the editing table -> edit field',
    active() === editField.ptr);
  t.editing = false;
  check('index-only focus on the non-editing table -> NULL',
    active() === 0);

  // OS modal overlay over a form with a focused field: the
  // overlay has no field of its own, so NULL while unresolved.
  palm._setFocusObj(form, field);
  palm.alert = { result: null };
  check('unresolved alert overlay -> NULL', active() === 0);
  palm.alert = { result: 0 };
  check('resolved alert -> field again', active() === field.ptr);
  palm.alert = null;
  palm.selTime = { result: null };
  check('unresolved SelectTime overlay -> NULL', active() === 0);
  palm.selTime = null;
  check('overlay gone -> field again', active() === field.ptr);

  // FrmDoDialog makes the dialog the active form: its field.
  const dlgField = { type: 0, id: 2001, ptr: 0x5400, bounds: { x: 0, y: 0, w: 80, h: 12 } };
  const dlg = {
    id: 2000, ptr: 0x4E00, objects: [dlgField],
    focusObj: dlgField, focusIndex: 0, drawn: true,
  };
  dlgField.form = dlg;
  palm.activeForm = dlg;
  check('dialog active form -> the dialog field',
    active() === dlgField.ptr);
  palm.activeForm = form;
  palm._setFocusObj(form, null);
  check('focus cleared -> NULL', active() === 0);
  palm.activeForm = null;
}

check('no unimplemented traps logged', palm.trapLog.length === 0,
  JSON.stringify(palm.trapLog));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails ? 1 : 0);
