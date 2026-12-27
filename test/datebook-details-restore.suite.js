'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
// Parm OS regression test (2026-11-25, §4-32): closing a popup /
// dialog form must restore the screen underneath BIT-EXACTLY.
// User report: Date Book > Details (form 1300, FrmPopupForm) > Cancel
// left the whole dialog painted over the day view (only the strip
// above the dialog showed the day view; the Place field had garbage
// text over it). Root causes found, all in the general form paths:
//  1. FrmReturnToForm never removed the popup from the screen.
//     Hardware dialog windows are save-behind: the OS restores the
//     bits the window covered. Datebook's Cancel path calls only
//     FrmReturnToForm (no FrmEraseForm), and its day view does not
//     repaint the covered area on frmUpdateEvent, so the dialog
//     stayed. Fix: modal forms save the bits under their window
//     (bounds + the 2px frame outset) on first draw and
//     FrmReturnToForm / FrmGotoForm restore them; without a save,
//     FrmReturnToForm erases the full window.
//  2. FrmEraseForm erased only the form bounds, leaving a modal
//     form's 2px frame outset behind (Datebook's Details OK path
//     erases the form itself, then returns -- the frame survived).
//  3. "Modal" was a per-navigation flag, cleared by FrmGotoForm /
//     FrmReturnToForm / FrmCloseAllForms / _endDoDialog. Datebook
//     reaches the Repeat dialog (1400) by FrmGotoForm and comes
//     back the same way; the re-shown Details had lost its frame,
//     its title band and its save-behind. Modal is now a property
//     of the form, fixed at creation (explicit popup/dialog use, or
//     bounds that do not cover the whole screen).
//  4. FrmSetControlGroupSelection (and FrmUpdateScrollers) redrew
//     controls on the ACTIVE form without checking it was DRAWN.
//     A dialog's frmOpen init (Repeat selecting its "None" push
//     button) painted the button onto the form underneath, and the
//     dialog's save-behind then captured the stray button, so it
//     reappeared when the dialog closed. State setters now redraw
//     only on a drawn form, like CtlSetValue already did.
// The bug was NOT depth-dependent: it reproduced identically at the
// old 1bpp default and at the 8bpp color default (§4-31), and every
// save/restore case below is pixel-exact (0 differing pixels).
// Also covered: To Do Item Details (FrmDoDialog) Cancel/OK, the
// Delete confirmation over Details (returns to the day view by the
// app's own design), and the full-screen Note editor round trip.
// Known separate quirk (pre-existing, reproduced on the pre-fix
// build too, NOT part of this fix): after a Delete-confirmation
// CANCEL, Datebook's day view loses its current-record tracking and
// a Details tap answers with its "Select Item" alert until the view
// is re-entered. The delete-OK case therefore runs on its own
// instance, before any confirmation cancel.
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const D = __dirname + '/../bundleApp/';
const PEN = 0xFF0000;
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const launcherBytes = new Uint8Array(fs.readFileSync(__dirname + '/../bundleApp/Launcher.prc'));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(D + f)))];

function boot(appFile, depth, seed) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  if (depth) palm._setScreenMode(depth, depth > 1);
  if (seed) palm.importDataDbs(seed);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + appFile)),
    { systemBytes, installedApps: installed });
  const api = { cpu, palm };
  api.run = virtualRun(cpu, palm);
  api.setPen = (x, y, down) => { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  api.tap = (x, y, s) => { api.setPen(x, y, true); api.run(s || 300000); api.setPen(x, y, false); api.run(s || 300000); };
  api.typeStr = (s) => { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); api.run(120000); } };
  api.objById = (fid, oid) => { const f = palm._formById(fid); return f ? f.objects.find(o => o.id === oid) : null; };
  api.tapObj = (fid, oid) => {
    const o = api.objById(fid, oid);
    if (!o) return false;
    api.tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), 400000); api.run(1000000);
    return true;
  };
  api.fid = () => palm.activeForm ? palm.activeForm.id : null;
  api.snap = () => {
    const t = palm._screenTarget();
    const out = new Uint8Array(160 * 160);
    for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) out[y * 160 + x] = palm._getVal(t, x, y);
    return out;
  };
  api.noTraps = (label) => {
    check(label + ': zero unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
    const ours = palm.errorLog.filter(e => e.kind !== 'app');
    check(label + ': no trap/callback errors', ours.length === 0, JSON.stringify(ours.map(e => e.kind + ':' + (e.detail || e.message))));
    check(label + ': app still running', !palm.appExited && !cpu.error, String(cpu.error || ''));
  };
  return api;
}
function diffN(a, b, yFrom) {
  let n = 0;
  for (let y = yFrom || 0; y < 160; y++) for (let x = 0; x < 160; x++) if (a[y * 160 + x] !== b[y * 160 + x]) n++;
  return n;
}
function makeAppt(api, text) {
  api.run(5000000);
  api.tap(55, 153, 400000); api.run(2000000); // New
  if (api.palm.selTime) { api.tap(25, 146, 400000); api.run(1500000); }
  api.typeStr(text); api.run(500000);
  api.tap(80, 23, 400000); api.run(800000); // commit / select the row
}

// ================= Date Book, default depth (8bpp color) =================
{
  const api = boot('Datebook.prc');
  makeAppt(api, 'RestoreTest');
  check('day view with the appointment (1000)', api.fid() === 1000, 'form=' + api.fid());
  const A = api.snap();

  // Details -> Cancel: the reported bug.
  api.tapObj(1000, 1016);
  check('details opens (1300)', api.fid() === 1300, 'form=' + api.fid());
  api.tapObj(1300, 1317); // Cancel
  check('cancel returns to the day view', api.fid() === 1000, 'form=' + api.fid());
  check('screen restored bit-exactly after Details Cancel', diffN(A, api.snap()) === 0,
    'diff=' + diffN(A, api.snap()));

  // Details -> OK (the app erases the form itself on this path; the
  // modal frame outset must go too).
  api.tapObj(1000, 1016);
  api.tapObj(1300, 1316); // OK
  check('screen restored bit-exactly after Details OK', diffN(A, api.snap()) === 0,
    'diff=' + diffN(A, api.snap()));

  // Details -> Repeat (FrmGotoForm both ways) -> Cancel -> Details
  // must be the identical dialog again (frame, band, contents), and
  // Details -> Cancel must restore the day view.
  api.tapObj(1000, 1016);
  const B = api.snap();
  api.tapObj(1300, 1313); // Repeat selector
  check('repeat dialog opens (1400)', api.fid() === 1400, 'form=' + api.fid());
  api.tapObj(1400, 1431); // Repeat Cancel
  check('repeat cancel returns to details', api.fid() === 1300, 'form=' + api.fid());
  check('details restored bit-exactly after Repeat Cancel', diffN(B, api.snap()) === 0,
    'diff=' + diffN(B, api.snap()));
  api.tapObj(1300, 1317);
  check('day view restored after the nested round trip', diffN(A, api.snap()) === 0,
    'diff=' + diffN(A, api.snap()));

  // Details -> Note -> Done: full-screen note editor, back to the day.
  api.tapObj(1000, 1016);
  api.tapObj(1300, 1319); // Note
  check('note editor opens (10950)', api.fid() === 10950, 'form=' + api.fid());
  api.tapObj(10950, 10902); // Done
  check('note done returns to the day view', api.fid() === 1000, 'form=' + api.fid());
  check('day view restored after the note round trip', diffN(A, api.snap()) === 0,
    'diff=' + diffN(A, api.snap()));

  // Details -> Delete... -> confirmation Cancel: the app closes
  // Details itself before FrmDoDialog, so this lands on the day view,
  // which FrmDoDialog's end REDRAWS (no save/restore on that path).
  // The dialog region (rows >= 37) must match A exactly, and so
  // must the rows between the appointment row and the dialog
  // (29..36). Within the appointment row (18..28) the only
  // tolerated difference is the text cursor: A captures it at the
  // end of the typed text (x76..77), while the redrawn view has
  // it at the field start (the round trips reset the insertion
  // point to 0; x25..26). The cursor is 2 px wide and a full font
  // line tall (measured on the ROM reference), so the two
  // footprints total at most ~44 px; measured 35 (the start
  // footprint's right column overlaps the text on most rows).
  // History: the tolerance here was 26 and the diff measured 24
  // until the ToDo 57 caret-residue fix -- snapshot A itself used
  // to carry the stale empty-field caret column at x25 (the
  // residue that fix removes), which cancelled the redrawn
  // view's start-position caret in this diff. A-vs-A across the
  // fix differs in exactly those 11 px; the redrawn view B is
  // byte-identical before and after the fix.
  api.tapObj(1000, 1016);
  api.tapObj(1300, 1318); // Delete...
  check('delete confirmation opens via FrmDoDialog (1600)', api.fid() === 1600 && !!api.palm.doDialog,
    'form=' + api.fid());
  api.tapObj(1600, 1607); // Cancel
  check('confirmation cancel returns to the day view', api.fid() === 1000, 'form=' + api.fid());
  check('no dialog remnants after confirmation cancel (rows >= 37)',
    diffN(A, api.snap(), 37) === 0, 'diff=' + diffN(A, api.snap(), 37));
  check('rows between the appointment row and the dialog match after confirmation cancel',
    diffN(A, api.snap(), 29) - diffN(A, api.snap(), 37) === 0,
    'diff=' + (diffN(A, api.snap(), 29) - diffN(A, api.snap(), 37)));
  check('only cursor-scale differences above the dialog region after confirmation cancel',
    diffN(A, api.snap()) <= 44, 'diff=' + diffN(A, api.snap()));
  api.noTraps('datebook 8bpp');
}

// ============ Date Book: Delete confirmation OK (own instance) ============
{
  const api = boot('Datebook.prc');
  makeAppt(api, 'DeleteTest');
  const empty = boot('Datebook.prc');
  empty.run(5000000);
  const E = empty.snap();
  api.tapObj(1000, 1016);
  api.tapObj(1300, 1318); // Delete...
  api.tapObj(1600, 1606); // OK (delete)
  api.run(1000000);
  check('delete OK returns to the day view', api.fid() === 1000, 'form=' + api.fid());
  const db = api.palm.databases.find(d => d.name === 'DatebookDB');
  check('record deleted (kept with the delete bit)', !!db && db.records.some(r => r.deleted),
    'records=' + (db ? db.records.length : '?'));
  check('no dialog remnants after delete OK (rows >= 37 match an empty day)',
    diffN(E, api.snap(), 37) === 0, 'diff=' + diffN(E, api.snap(), 37));
  api.noTraps('datebook delete');
}

// ================= Date Book at 1bpp (the pre-§4-31 default) =================
{
  const api = boot('Datebook.prc', 1);
  makeAppt(api, 'MonoTest');
  const A = api.snap();
  api.tapObj(1000, 1016);
  api.tapObj(1300, 1317); // Cancel
  check('1bpp: screen restored bit-exactly after Details Cancel', diffN(A, api.snap()) === 0,
    'diff=' + diffN(A, api.snap()));
  api.tapObj(1000, 1016);
  api.tapObj(1300, 1316); // OK
  check('1bpp: screen restored bit-exactly after Details OK', diffN(A, api.snap()) === 0,
    'diff=' + diffN(A, api.snap()));
  api.noTraps('datebook 1bpp');
}

// ================= To Do Item Details (FrmDoDialog) =================
{
  const strBytes = (s) => [...s].map(c => c.charCodeAt(0));
  const b64 = (arr) => Buffer.from(arr).toString('base64');
  const todoRec = [0xFF, 0xFF, 0x01, ...strBytes("Don't forget to register!"), 0, ...strBytes('Register your handheld.'), 0];
  const seed = { v: 1, prefs: {}, dbs: [{ name: 'ToDoDB', type: 'DATA', creator: 'todo', resourceDb: false, appInfo: null, sortInfo: null, records: [{ attr: 0, uniqueID: 1, data: b64(todoRec) }] }] };
  const api = boot('ToDo.prc', 0, seed);
  api.run(5000000);
  api.tap(60, 25, 400000); api.run(1000000); // select the item
  const A = api.snap();
  api.tapObj(1000, 1006); // Details...
  check('todo details opens (1200)', api.fid() === 1200, 'form=' + api.fid());
  api.tapObj(1200, 1219); // Cancel
  check('todo details cancel returns to the list', api.fid() === 1000, 'form=' + api.fid());
  check('todo list restored bit-exactly after Details Cancel', diffN(A, api.snap()) === 0,
    'diff=' + diffN(A, api.snap()));
  // First OK commits the record (the app normalizes it on save); a
  // second, no-change OK round trip must restore the list exactly.
  api.tapObj(1000, 1006);
  api.tapObj(1200, 1218); // OK
  api.run(1000000);
  const A2 = api.snap();
  api.tapObj(1000, 1006);
  api.tapObj(1200, 1218); // OK again
  check('todo list restored bit-exactly after a no-change Details OK', diffN(A2, api.snap()) === 0,
    'diff=' + diffN(A2, api.snap()));
  api.noTraps('todo');
}

console.log(fails === 0 ? 'DETAILS RESTORE ALL PASS' : ('DETAILS RESTORE FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
