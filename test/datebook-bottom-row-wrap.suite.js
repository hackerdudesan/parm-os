'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('bundleApp/Datebook.prc');
/*
 * ToDo 116 (§4-180): the §4-58 error pair (DateDay.c:5223 "Error
 * saving appointment" + Datebook.c:964 "Invalid index") reproduced
 * under random UI input alone, long after §4-170/§4-176 had closed
 * the repeating-appointment reading of it.
 *
 * Root cause, measured headlessly and against the reference
 * emulator (OS 3.5 ROM, same binary): editing the BOTTOM day-view
 * slot (17:00, row 9) and making the description two lines (a
 * linefeed, or wrapping) makes Date Book's layout drop an empty
 * slot above and shift the edited entry up to row 8. The app then
 * writes the entry's new row directly into the TableType struct's
 * currentRow field -- on hardware that struct field IS the table's
 * current row, so the save proc is called with row 8. Parm kept its
 * JS-side currentRow at 9 (the struct mirror deliberately never
 * synced currentRow out, and nothing imported app writes), so the
 * save proc ran for row 9 -- by then the empty 18:00 slot, record
 * index 0xFFFF -- and the app logged the pair while the record
 * itself stayed dirty. The screen showed the same divergence: the
 * second line rendered in the 18:00 row with that row inverted,
 * where the reference keeps both lines in the 17:00 row.
 *
 * Fix (general path, parmos.js): _tblSyncAll imports app writes to
 * the struct's currentRow/currentColumn (shadow-compared, like the
 * row attr words), and TblGetSelection reads columnP at its
 * documented stack offset (@8 for
 *   Boolean TblGetSelection(const TableType *tableP,
 *                           Int16 *rowP, Int16 *columnP)
 * -- SDK Reference, Tables; it read @6 and wrote the column to a
 * garbage address).
 *
 * This test pins the bottom-slot two-line save: no error pair, the
 * record is saved with its two-line description, and the edit
 * field sits in the shifted-up row. A middle-slot control and a
 * wrap-without-linefeed case pin the same save path.
 *
 * Residual (same ToDo, monkey input #14): after the two-line entry
 * was committed, tapping its time column opened SelectTime, keys
 * typed during the modal were retained, Cancel closed it, and the
 * retained keys became appointment text -- then the save tap hit
 * the same error pair through a different row. Two general-path
 * divergences, both measured against the reference (OS 3.5 ROM):
 * (1) text keys typed while SelectTime is up are consumed by the
 * dialog's event loop on hardware and leave no trace after Cancel;
 * Parm queued them and delivered them to the app afterwards.
 * (2) With no current table row (SelectTime's open path unhighlights
 * the selection), a printable key belongs to the form handler,
 * which creates a new untimed appointment; Parm's FrmHandleEvent
 * fell back to editing the first usable text row, appending the
 * keys to the 8:00 entry and leaving the app's layout to write a
 * stale row into tableP->currentRow for the save proc. The cases
 * below pin both: keys in the modal are discarded, and keys after
 * Cancel create an untimed record without touching 8:00.
 *
 * ToDo 122 (§4-186): the same pair through a stale current row.
 * Edit the 15:00 row, release focus by tapping elsewhere (the
 * table's currentRow stays 7), move a week back, then type "P":
 * Parm's FrmHandleEvent auto-started an edit of the stale current
 * row, creating a dirty 15:00 record the app had no state for; a
 * further week change overwrote its row data and the save proc ran
 * with record index 0xFFFF. Measured against the reference
 * (OS 3.5 ROM): the key belongs to the form handler, which creates
 * a new untimed appointment -- a printable key never starts a
 * table edit by itself (SDK Reference, FrmHandleEvent /
 * TblHandleEvent: keyDown goes to the focused object's handler;
 * starting an edit is TblGrabFocus's job). The auto-start is
 * removed; the case below pins the minimized sequence.
 *
 * ToDo 128 (§4-195): the same pair through a rebuilt edited row.
 * Edit an appointment, delete it via Details (or, in the monkey
 * run, return from its note after the record left the day view):
 * the rebuild rebinds the edited row to an empty slot with
 * TblSetRowData(row, 0). On hardware the edit does not survive
 * that -- typing afterwards creates a new untimed appointment
 * (reference, OS 3.5 ROM) -- while a Details Cancel / Note Done
 * round trip that leaves the row's data untouched keeps the edit
 * alive. Parm kept the stale edit field either way, appended the
 * keys to it, and saved through the empty slot. TblSetRowData now
 * ends an in-progress edit without a save when it replaces a
 * non-zero row data value with a different one; binding data to a
 * row that had none (a just-created record) keeps the edit.
 *
 * ToDo 169 (§4-241): the five long-standing failures in this file
 * were all the same wrong expectation -- that a saved record's
 * dmRecAttrDirty bit (0x40) is clear. It is not: the dirty bit is
 * set whenever a record is updated and stays set until the next
 * HotSync (Palm OS Programmer's Companion, Files and Databases;
 * DataMgr.h: dmRecAttrDirty 0x40, dmRecAttrBusy 0x20, and
 *   Err DmReleaseRecord(DmOpenRef dbP, UInt16 index, Boolean dirty)
 * marks the record dirty when dirty is true). Measured here, Date
 * Book creates the appointment with DmAttachRecord and commits it
 * with DmSetRecordInfo(attr=0x40) explicitly. The checks below
 * originally passed only because Parm's DmSetRecordInfo read the
 * high byte of *attrP and zeroed the attributes -- the bug fixed
 * in §4-189 (ToDo 125), after which these five checks started
 * failing. They now pin the documented state instead: dirty set
 * (modified since sync), busy and delete bits clear.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp } = require(path.join(BASE, 'prcloader.js'));
const { virtualRun } = require('./vclock.js');
const REAL = path.join(BASE, 'bundleApp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const APP_FILES = ['Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/Launcher.prc')));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(REAL, f))))];
const PEN = 0xFF0000;
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' : '') + (extra !== undefined ? extra : '')); if (!cond) fails++; }
// A newly saved record is dirty (0x40, modified since last sync)
// and neither busy (0x20) nor deleted (0x80). See ToDo 169 above.
const savedAttr = (r) => !!r && ((r.attr || 0) & 0xE0) === 0x40;

function boot() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(REAL, 'Datebook.prc'))), { systemBytes, installedApps: installed });
  const api = { cpu, palm };
  api.run = virtualRun(cpu, palm);
  api.setPen = (x, y, down) => { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  api.tap = (x, y) => { api.setPen(x, y, true); api.run(400000); api.setPen(x, y, false); api.run(400000); };
  api.key = (k) => { palm.queueKey(k); api.run(200000); };
  api.type = (s) => { for (const ch of s) api.key(ch.charCodeAt(0)); };
  api.db = () => palm.databases.find(d => d.name === 'DatebookDB');
  api.recAt = (hour) => api.db().records.find(r => cpu.r8(cpu.r32(r.cell)) === hour);
  api.recText = (r) => { const a = cpu.r32(r.cell); const n = palm.heap.logicalSizeOf(a); let s = ''; for (let i = 0; i < n; i++) { const c = cpu.r8(a + i); s += (c >= 32 && c < 127) ? String.fromCharCode(c) : (c === 10 ? '\n' : '.'); } return s; };
  api.table = () => palm.activeForm.objects.find(o => o.table).table;
  api.appErrs = () => palm.errorLog.filter(e => e.kind === 'app').map(e => e.detail.replace(/^.*\//, ''));
  api.run(3000000);
  return api;
}

// ---- bottom slot, linefeed makes the description two lines ----
{
  const a = boot();
  a.tap(80, 118); // 17:00, the bottom day-view slot (row 9)
  a.type('A'); a.key(10); a.type('B');
  const t = a.table();
  check('bottom slot: edited entry shifted up to row 8', t.currentRow === 8, 'curRow=' + t.currentRow);
  check('bottom slot: edit field covers both lines in row 8',
    t.editField.bounds.y === 106 && t.editField.bounds.h === 22, JSON.stringify(t.editField.bounds));
  a.tap(80, 59); // commit by tapping another slot
  const rec = a.recAt(17);
  check('bottom slot: 17:00 record saved with two-line description',
    !!rec && a.recText(rec).includes('A\nB'), rec && a.recText(rec));
  check('bottom slot: record saved dirty, not busy/deleted', savedAttr(rec),
    rec && ('attr=0x' + (rec.attr || 0).toString(16)));
  check('bottom slot: no §4-58 error pair', a.appErrs().length === 0, JSON.stringify(a.appErrs()));
  check('bottom slot: no unimplemented traps', a.palm.trapLog.length === 0, JSON.stringify(a.palm.trapLog));
}

// ---- bottom slot, wrapping without a linefeed ----
{
  const a = boot();
  a.tap(80, 118);
  a.type('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'); // wraps to two lines
  a.tap(80, 59);
  const rec = a.recAt(17);
  check('bottom wrap: record saved dirty, not busy/deleted', savedAttr(rec) && a.recText(rec).includes('AAAAAAAA'),
    rec && ('attr=0x' + (rec.attr || 0).toString(16)));
  check('bottom wrap: no §4-58 error pair', a.appErrs().length === 0, JSON.stringify(a.appErrs()));
}

// ---- middle slot control ----
{
  const a = boot();
  a.tap(80, 44); // 10:00
  a.type('A'); a.key(10); a.type('B');
  a.tap(80, 80);
  const rec = a.recAt(10);
  check('middle slot: record saved dirty with two-line description',
    savedAttr(rec) && a.recText(rec).includes('A\nB'),
    rec && ('attr=0x' + (rec.attr || 0).toString(16)));
  check('middle slot: no app reports', a.appErrs().length === 0, JSON.stringify(a.appErrs()));
  check('middle slot: app still running', !a.palm.appExited && !a.cpu.error, String(a.cpu.error || ''));
}

// ---- residual: keys after SelectTime Cancel create an untimed record ----
// 8:00 entry present, so a first-row table edit would append to it;
// the reference instead creates a new untimed appointment.
{
  const a = boot();
  a.tap(80, 23); a.type('X'); // 8:00 entry
  a.tap(80, 118); a.type('A'); a.key(10); a.type('B'); // bottom two-line
  a.tap(80, 59); // commit
  a.tap(13, 112); // time column of the 17:00 entry: SelectTime
  check('cancel case: SelectTime opened', !!a.palm.selTime);
  a.tap(64, 149); // Cancel
  a.type('Km');
  a.tap(128, 55); // save tap
  const untimed = a.recAt(255);
  check('cancel case: Km is a saved untimed record',
    savedAttr(untimed) && a.recText(untimed).includes('Km'),
    untimed && a.recText(untimed));
  const eight = a.recAt(8);
  check('cancel case: 8:00 entry untouched',
    !!eight && a.recText(eight).includes('X') && !a.recText(eight).includes('Km'),
    eight && a.recText(eight));
  check('cancel case: no §4-58 error pair', a.appErrs().length === 0, JSON.stringify(a.appErrs()));
}

// ---- residual: keys typed during SelectTime are discarded ----
{
  const a = boot();
  a.tap(80, 118); a.type('A'); a.key(10); a.type('B');
  a.tap(80, 59);
  a.tap(13, 112); // SelectTime
  check('modal keys: SelectTime opened', !!a.palm.selTime);
  a.type('Km'); // typed while the modal is up
  a.tap(64, 149); // Cancel
  a.tap(128, 55); // save tap
  const km = a.db().records.find(r => a.recText(r).includes('Km'));
  check('modal keys: no Km record after Cancel', !km, km && a.recText(km));
  check('modal keys: no §4-58 error pair', a.appErrs().length === 0, JSON.stringify(a.appErrs()));
  check('modal keys: app still running', !a.palm.appExited && !a.cpu.error, String(a.cpu.error || ''));
}

// ---- ToDo 122: key after focus release + week change is the handler's ----
// Minimized from the PIM monkey test (seed 0xc11edd, input #34):
// stale currentRow 7, key "P" must create an untimed appointment,
// not re-enter row 7; a further week change, key "x", and a tap on
// row 8 must not log the §4-58 pair or leave a dirty text record.
{
  const a = boot();
  const desc = (r) => { const addr = a.cpu.r32(r.cell); let s = ''; for (let i = 8; i < a.palm.heap.logicalSizeOf(addr); i++) { const c = a.cpu.r8(addr + i); if (!c) break; s += String.fromCharCode(c); } return s; };
  a.tap(78, 100); a.type('Q'); // edit 15:00 row 7
  a.tap(66, 152); // release focus; currentRow stays 7
  a.tap(64, 6); // previous week
  a.type('P');
  const untimedP = a.db().records.find(r => a.cpu.r8(a.cpu.r32(r.cell)) === 255 && desc(r) === 'P');
  check('stale row: key P creates an untimed appointment', !!untimedP,
    a.db().records.map(r => desc(r)).join(','));
  check('stale row: no 15:00 record carries P',
    !a.db().records.some(r => a.cpu.r8(a.cpu.r32(r.cell)) === 15 && desc(r).includes('P')),
    a.db().records.map(r => desc(r)).join(','));
  a.tap(70, 11); // previous week again (arrow edge)
  a.type('x');
  a.tap(78, 108); // row 8: commit + new empty slot record
  check('stale row: no §4-58 error pair', a.appErrs().length === 0, JSON.stringify(a.appErrs()));
  // (the handler-created appointment auto-capitalizes: "x" -> "X",
  // as on the reference)
  check('stale row: P and X records saved dirty, not busy/deleted',
    a.db().records.filter(r => desc(r) === 'P' || desc(r) === 'X').every(savedAttr) &&
    a.db().records.some(r => desc(r) === 'X'),
    a.db().records.map(r => desc(r) + ':' + (r.attr || 0).toString(16)).join(','));
  check('stale row: app still running', !a.palm.appExited && !a.cpu.error, String(a.cpu.error || ''));
}

// ---- ToDo 128: deleting the edited appointment ends the edit ----
// Minimized from the PIM monkey test (seed 0xc11edd, input #1205):
// edit a day-view appointment, delete it via Details, then type.
// The day-view rebuild rebinds the edited row to an empty slot
// (TblSetRowData row -> 0); on hardware (reference, OS 3.5 ROM) the
// edit is gone by then and typing creates a new untimed
// appointment. Parm kept the stale edit field, appended the keys
// to it, and the next row tap saved through the empty slot --
// record index 0xFFFF, the §4-58 pair. A Details Cancel round trip
// leaves the row untouched and the edit alive (also measured).
{
  const a = boot();
  const desc = (r) => { const addr = a.cpu.r32(r.cell); let s = ''; for (let i = 8; i < a.palm.heap.logicalSizeOf(addr); i++) { const c = a.cpu.r8(addr + i); if (!c) break; s += String.fromCharCode(c); } return s; };
  a.tap(80, 44); a.type('A'); // edit the 10:00 appointment
  a.tap(90, 148); // Details
  a.tap(99, 147); // Delete...
  a.tap(25, 147); // OK
  a.type('wY');
  check('delete edited: typing starts a new untimed edit', a.table().currentRow === 0,
    'curRow=' + a.table().currentRow);
  a.tap(98, 120); // commit + start another slot
  const untimed = a.db().records.find(r => a.cpu.r8(a.cpu.r32(r.cell)) === 255 && desc(r) === 'WY');
  check('delete edited: wY is an untimed appointment', !!untimed,
    a.db().records.map(r => desc(r) + ':' + (r.attr || 0).toString(16)).join(','));
  check('delete edited: no §4-58 error pair', a.appErrs().length === 0, JSON.stringify(a.appErrs()));
  check('delete edited: app still running', !a.palm.appExited && !a.cpu.error, String(a.cpu.error || ''));
}
{
  const a = boot();
  const desc = (r) => { const addr = a.cpu.r32(r.cell); let s = ''; for (let i = 8; i < a.palm.heap.logicalSizeOf(addr); i++) { const c = a.cpu.r8(addr + i); if (!c) break; s += String.fromCharCode(c); } return s; };
  a.tap(80, 44); a.type('A');
  a.tap(90, 148); // Details
  a.tap(55, 147); // Cancel: row untouched, edit survives
  a.type('X');
  a.tap(98, 120);
  const rec = a.recAt(10);
  check('details cancel: X went into the edited appointment',
    !!rec && desc(rec).length === 2 && desc(rec).includes('A') && desc(rec).includes('X'),
    rec && desc(rec));
  check('details cancel: no §4-58 error pair', a.appErrs().length === 0, JSON.stringify(a.appErrs()));
}

console.log(fails === 0 ? 'DATEBOOK-BOTTOM-ROW-WRAP ALL PASS' : 'FAILURES: ' + fails);
process.exit(fails === 0 ? 0 : 1);
