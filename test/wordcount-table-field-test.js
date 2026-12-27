'use strict';
/*
 * ToDo 163 (§4-234) — acWord Count sometimes said "No Text." in
 * Date2 / Todo2 while working in Memo2 (user phone screenshots:
 * Memo "Japanese:6 chars / Total:12 bytes", ToDo2 "No Text.").
 *
 * Measured detection path of the real DA: FrmGetActiveFormID,
 * FrmGetFocus, FrmGetObjectType, then FrmGetObjectPtr for a field
 * or TblGetCurrentField for a table, then FldGetTextLength /
 * FldGetTextPtr. Freshly started table edits worked because the
 * app had FrmSetFocus'ed the table; tapping inside the cell being
 * edited routed a synthetic penDown into the table's built-in
 * edit field, whose focus bookkeeping stored
 * objects.indexOf(editField) === -1 (the field is deliberately
 * outside the form object list). FrmGetFocus then reported
 * noFocus and the DA concluded there was no text.
 *
 * Official basis (Palm OS SDK Reference, Document 3003-002):
 * "UInt16 FrmGetFocus (const FormType *formP)" returns the index
 * of the focused object or noFocus (p.265); "void FrmSetFocus
 * (FormType *formP, UInt16 fieldIndex)" focuses a field or table
 * object (p.290); "FieldPtr TblGetCurrentField (const TableType
 * *tableP)" returns the field being edited or NULL (p.392);
 * TblGrabFocus's sequence is FrmSetFocus(table) -> TblGrabFocus
 * -> FldGrabFocus(TblGetCurrentField) (pp.398-399). So while a
 * table cell is edited, the table is the focused form object.
 *
 * Driven with the bundled DA Launcher + acWord Count and the same
 * 6-character / 12-byte Japanese text in Memo2, Todo2 and Date2,
 * including a tap inside the editing cell and a drag selection.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

const ROOT = path.join(__dirname, '..');
const SYS = fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'));
const PEN = 0xFF0000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const EMBEDDED_FILES = [
  'bundleApp/Launcher.prc', 'bundleApp/Datebook.prc',
  'bundleApp/MemoPad.prc', 'bundleApp/ToDo.prc',
  'bundleApp/AddressBook.prc', 'bundleApp/Snakey.prc',
  'bundleApp/Preferences.prc', 'bundleApp/AmidaDeGoColor.prc',
  'bundleApp/JDocReaderJ.prc', 'bundleApp/DALauncher.prc',
  'bundleApp/AcWordCount.prc',
];
const embedded = EMBEDDED_FILES.map(f => fs.readFileSync(path.join(ROOT, f)));
const [DATE, MEMO, TODO, DA] = [embedded[1], embedded[2], embedded[3], embedded[9]];

function boot(bytes, opts) {
  opts = opts || {};
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const vrun = virtualRun(cpu, palm, { base: 0 });
  if (opts.seed) palm.importDataDbs(opts.seed);
  launchApp(cpu, palm, bytes, {
    systemBytes: SYS, installedApps: embedded, embeddedApps: embedded,
  });
  if (opts.features) palm.importFeatures(opts.features);
  if (opts.regs) palm.importNotifyRegs(opts.regs);
  if (opts.openRes) palm.importOpenResDbs(opts.openRes);
  const s = {
    cpu, palm,
    run: vrun,
    setPen(down, x, y) {
      cpu.mem[PEN] = down ? 1 : 0;
      cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
    },
    tap(x, y) {
      s.setPen(true, x, y); s.run(600000);
      s.setPen(false, x, y); s.run(600000);
    },
    drag(x0, y0, x1, y1) {
      s.setPen(true, x0, y0); s.run(300000);
      for (let i = 1; i <= 8; i++) {
        s.setPen(true,
          Math.round(x0 + (x1 - x0) * i / 8),
          Math.round(y0 + (y1 - y0) * i / 8));
        s.run(200000);
      }
      s.setPen(false, x1, y1); s.run(600000);
    },
    tapObj(id) {
      const o = palm.activeForm.objects.find(q => q.id === id);
      s.tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1));
    },
    typeBytes(bs) {
      for (const b of bs) { palm.queueKey(b); s.run(120000); }
      s.run(1000000);
    },
  };
  s.run(12000000);
  return s;
}

// DA Launcher Running; carry its resident state into each app.
const da = boot(DA);
da.tapObj(1201); // Running
const base = {
  seed: da.palm.exportDataDbs(),
  features: da.palm.exportFeatures(),
  regs: da.palm.exportNotifyRegs(),
  openRes: da.palm.exportOpenResDbs(),
};
check('DA Launcher Running registers notifications', base.regs.length > 0,
  'regs=' + base.regs.length);

// あいうえおか in Shift_JIS: 6 characters, 12 bytes, as in the
// user's Memo screenshot.
const JP = [0x82, 0xa0, 0x82, 0xa2, 0x82, 0xa4, 0x82, 0xa6, 0x82, 0xa8, 0x82, 0xa9];
const STATS = ['English:0 chars', 'Japanese:6 chars', 'Total:12 bytes', '0 lines'];

function invokeWordCount(label, s) {
  const painted = [];
  const orig = s.palm._drawTextColor.bind(s.palm);
  s.palm._drawTextColor = (x, y, str, opts) => {
    painted.push(str);
    return orig(x, y, str, opts);
  };
  s.palm.pressCommandButton();
  s.run(3000000);
  s.tap(150, 152); // DA Launcher icon (rightmost command-bar slot)
  s.run(3000000);
  const list = s.palm.activeForm;
  const lst = list && list.objects.find(o => o.items);
  const row = lst ? lst.items.indexOf('acWord Count') : -1;
  check(label + ': DA list offers acWord Count', row >= 0,
    JSON.stringify(lst && lst.items));
  if (lst && row >= 0)
    s.tap(lst.bounds.x + 27, lst.bounds.y + row * 11 + 5);
  s.run(3000000);
  s.palm._drawTextColor = orig;
  check(label + ': acWord Count counts the Japanese text',
    JSON.stringify([...painted].sort()) === JSON.stringify([...STATS].sort()),
    JSON.stringify(painted));
  check(label + ': no errors', s.palm.errorLog.length === 0 &&
    s.palm.trapLog.length === 0, JSON.stringify(s.palm.errorLog));
  if (s.palm.activeForm && s.palm.activeForm.id === 9000) {
    s.tapObj(9001); // OK
    s.run(3000000);
  }
}

function tableState(s) {
  const form = s.palm.activeForm;
  const idx = form.objects.findIndex(o => o.type === 3);
  const table = form.objects[idx];
  return { form, idx, table, ef: table && table.table.editField };
}

// Memo2: ordinary form field (the working case in the report).
{
  const s = boot(MEMO, base);
  const nw = s.palm.activeForm.objects.find(o => o.type === 1 && o.text === 'New');
  s.tap(nw.bounds.x + (nw.bounds.w >> 1), nw.bounds.y + (nw.bounds.h >> 1));
  s.run(1000000);
  const fld = s.palm.activeForm.objects.find(o => o.type === 0);
  s.tap(fld.bounds.x + 20, fld.bounds.y + 5);
  s.typeBytes(JP);
  check('Memo2: focus index is the field object',
    s.palm.activeForm.focusIndex === s.palm.activeForm.objects.indexOf(fld),
    'focusIndex=' + s.palm.activeForm.focusIndex);
  invokeWordCount('Memo2', s);
}

// Todo2: tap inside the editing cell (the failing condition),
// then drag-select and invoke again.
{
  const s = boot(TODO, base);
  const nw = s.palm.activeForm.objects.find(o => o.type === 1 && o.text === 'New');
  s.tap(nw.bounds.x + (nw.bounds.w >> 1), nw.bounds.y + (nw.bounds.h >> 1));
  s.run(1000000);
  s.typeBytes(JP);
  let st = tableState(s);
  check('Todo2: table edit in progress with the Japanese text',
    st.table.table.editing && s.palm._fldText(st.ef).length === 12,
    'editing=' + st.table.table.editing +
    ' len=' + s.palm._fldText(st.ef).length);
  s.tap(st.ef.bounds.x + 5, st.ef.bounds.y + 5);
  st = tableState(s);
  check('Todo2: tap inside editing cell keeps table focus index',
    st.form.focusIndex === st.idx && st.form.focusObj === st.ef,
    'focusIndex=' + st.form.focusIndex + ' tableIndex=' + st.idx);
  invokeWordCount('Todo2 tap-inside', s);
  st = tableState(s);
  s.drag(st.ef.bounds.x + 1, st.ef.bounds.y + 5,
    st.ef.bounds.x + 25, st.ef.bounds.y + 5);
  st = tableState(s);
  check('Todo2: drag selection keeps table focus index',
    st.form.focusIndex === st.idx && st.ef.selLast > st.ef.selFirst,
    'focusIndex=' + st.form.focusIndex + ' tableIndex=' + st.idx +
    ' sel=' + st.ef.selFirst + '..' + st.ef.selLast);
  invokeWordCount('Todo2 selection', s);
}

// Date2: same tap-inside condition in the day-view table.
{
  const s = boot(DATE, base);
  s.tap(60, 23); // empty description slot: starts the in-place edit
  s.run(1000000);
  s.typeBytes(JP);
  let st = tableState(s);
  check('Date2: table edit in progress with the Japanese text',
    st.table.table.editing && s.palm._fldText(st.ef).length === 12,
    'editing=' + st.table.table.editing +
    ' len=' + s.palm._fldText(st.ef).length);
  s.tap(st.ef.bounds.x + 5, st.ef.bounds.y + 5);
  st = tableState(s);
  check('Date2: tap inside editing cell keeps table focus index',
    st.form.focusIndex === st.idx && st.form.focusObj === st.ef,
    'focusIndex=' + st.form.focusIndex + ' tableIndex=' + st.idx);
  invokeWordCount('Date2 tap-inside', s);
}

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
