'use strict';
/*
 * ToDo 139 (§4-208) — drag text selection in a table edit field.
 *
 * User phone report (v189): in Date/Todo-style dynamically sized
 * fields, text cannot be selected. §4-206 implemented drag
 * selection for ordinary form fields but left the table manager's
 * built-in edit field out.
 *
 * Official basis (Palm OS SDK Reference, Document 3003-002):
 * TblHandleEvent (pp.399-400) passes keyDown/fldEnter/menuCmdBarOpen
 * to the currently selected field, handles fldHeightChangedEvent
 * for dynamically sized fields by resizing the field/row, and on
 * penDown saves the previous table text field when focus changes;
 * tblEnter tracking yields tblSelect/tblExit. FldHandleEvent
 * (pp.213-214) handles penDown/keyDown/fldEnter in an editable
 * field and visually updates it. The table's current field is
 * therefore still a field for pen selection: dragging inside the
 * cell being edited must grow the highlighted selection that
 * FldGetSelection/FldCopy see, without committing or generating a
 * spurious table selection.
 *
 * ToDo 140 (§4-209) extends the Date Book half: beside a
 * multi-line edit, only the time label's own line is inverted.
 * The ROM reference inverts the current row's custom cells one
 * font line tall; inverting the whole row height painted the
 * entire time column black (user phone screenshot).
 *
 * Driven on the real To Do list table (dynamic-size edit field).
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const D = __dirname + '/../bundleApp/';
const PEN = 0xFF0000;
const FB = 0xF00000;
let fails = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
};

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm._setScreenMode(1, false); // 1bpp pixel checks below
palm.evtRateLimit = false;
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'ToDo.prc')),
  { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
const run = virtualRun(cpu, palm);
const setPen = (down, x, y) => { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
const tap = (x, y, s) => { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); };
const typeStr = (s) => { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(150000); } };
const px = (x, y) => (cpu.mem[FB + y * 20 + (x >> 3)] & (0x80 >> (x & 7))) !== 0;
function drag(x0, y0, x1, y1) {
  setPen(true, x0, y0); run(300000);
  for (let i = 1; i <= 8; i++) {
    setPen(true, Math.round(x0 + (x1 - x0) * i / 8), Math.round(y0 + (y1 - y0) * i / 8));
    run(200000);
  }
  setPen(false, x1, y1); run(500000);
}
const tableObj = () => palm.activeForm.objects.find(o => o.type === 3);
const tbl = () => tableObj().table;

run(20000000);
const newCtl = palm.activeForm.objects.find(o => o.type === 1 && o.text === 'New');
check('To Do list open', !!newCtl && !!tableObj());
tap(newCtl.bounds.x + (newCtl.bounds.w >> 1), newCtl.bounds.y + (newCtl.bounds.h >> 1), 400000);
run(800000);
typeStr('Hello world foo');
run(800000);
let t = tbl();
check('table edit in progress', t.editing && !!t.editField,
  `editing=${t.editing} row=${t.currentRow} col=${t.currentColumn}`);
check('edit field holds typed text', palm._fldText(t.editField) === 'Hello world foo',
  JSON.stringify(palm._fldText(t.editField)));

const ef = t.editField;
const y = ef.bounds.y + 5;
const wHello = palm._textWidth('Hello', undefined);
drag(ef.bounds.x + 1, y, ef.bounds.x + wHello, y);
t = tbl();
check('drag in table field selects "Hello" (0..5)',
  ef.selFirst === 0 && ef.selLast === 5,
  `sel=${ef.selFirst}..${ef.selLast} ins=${ef.insPt} editing=${t.editing}`);
let dark = 0, total = 0;
for (let yy = ef.bounds.y; yy < ef.bounds.y + 11; yy++)
  for (let xx = ef.bounds.x; xx < ef.bounds.x + wHello; xx++) { total++; if (px(xx, yy)) dark++; }
check('table selection is highlighted', dark > total / 2, `dark=${dark}/${total}`);
check('selection drag does not end the edit', t.editing === true);

// Typing replaces the table-field selection, as in a form field.
typeStr('there');
run(800000);
check('typing replaces table selection', palm._fldText(ef) === 'there world foo',
  JSON.stringify(palm._fldText(ef)));

// A plain tap inside the editing cell collapses the selection and
// leaves the edit live (no commit, no row change).
const rowBefore = t.currentRow;
tap(ef.bounds.x + 2, y, 300000);
run(500000);
check('tap collapses table selection', ef.selFirst === ef.selLast,
  `sel=${ef.selFirst}..${ef.selLast}`);
check('tap keeps same row editing', tbl().editing && tbl().currentRow === rowBefore,
  `editing=${tbl().editing} row=${tbl().currentRow}`);

// --- Date Book day view: same dynamic table field, narrowText cell --
{
  const cpu2 = new CPU68K();
  const palm2 = new PalmOS(cpu2);
  palm2._setScreenMode(1, false); // 1bpp pixel checks below
  palm2.evtRateLimit = false;
  launchApp(cpu2, palm2, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')),
    { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
  const run2 = virtualRun(cpu2, palm2);
  const setPen2 = (down, x, y) => { cpu2.w8(PEN, down ? 1 : 0); cpu2.w16(PEN + 2, x); cpu2.w16(PEN + 4, y); };
  const tap2 = (x, y, s) => { setPen2(true, x, y); run2(s || 300000); setPen2(false, x, y); run2(s || 300000); };
  const type2 = (s) => { for (const ch of s) { palm2.queueKey(ch.charCodeAt(0)); run2(150000); } };
  function drag2(x0, y0, x1, y1) {
    setPen2(true, x0, y0); run2(300000);
    for (let i = 1; i <= 8; i++) {
      setPen2(true, Math.round(x0 + (x1 - x0) * i / 8), Math.round(y0 + (y1 - y0) * i / 8));
      run2(200000);
    }
    setPen2(false, x1, y1); run2(500000);
  }
  run2(5000000);
  const tblObj2 = palm2.activeForm.objects.find(o => o.type === 3);
  check('Date Book day view open', !!tblObj2);
  // Tap an empty description slot to start the in-place edit.
  tap2(60, 23, 400000); run2(800000);
  let t2 = tblObj2.table;
  check('Date Book table edit in progress', t2.editing && !!t2.editField,
    `editing=${t2.editing} row=${t2.currentRow} col=${t2.currentColumn}`);
  type2('Hello beta gamma delta epsilon zeta eta theta iota kappa');
  run2(800000);
  const ef2 = t2.editField;
  check('Date Book edit field holds typed text',
    palm2._fldText(ef2) === 'Hello beta gamma delta epsilon zeta eta theta iota kappa',
    JSON.stringify(palm2._fldText(ef2)));
  check('Date Book edit row grew to two lines', ef2.bounds.h >= 22,
    `bounds=${JSON.stringify(ef2.bounds)}`);
  const px2 = (x, y) => (cpu2.mem[FB + y * 20 + (x >> 3)] & (0x80 >> (x & 7))) !== 0;
  const ink2 = (x, y, w, h) => {
    let n = 0;
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (px2(xx, yy)) n++;
    return n;
  };
  // The time cell sits left of the edit field; only its first
  // (label) line inverts while editing (§4-209).
  const timeX = ef2.bounds.x - 24;
  check('time label line inverted beside multi-line edit',
    ink2(timeX, ef2.bounds.y, 22, 11) >= 180,
    'ink=' + ink2(timeX, ef2.bounds.y, 22, 11));
  check('time column continuation line stays plain',
    ink2(timeX, ef2.bounds.y + 11, 22, 11) < 100,
    'ink=' + ink2(timeX, ef2.bounds.y + 11, 22, 11));
  const y2 = ef2.bounds.y + 5;
  const w2 = palm2._textWidth('Hello');
  drag2(ef2.bounds.x + 1, y2, ef2.bounds.x + w2, y2);
  check('drag in Date Book table field selects "Hello" (0..5)',
    ef2.selFirst === 0 && ef2.selLast === 5,
    `sel=${ef2.selFirst}..${ef2.selLast} editing=${tblObj2.table.editing}`);
  check('time column continuation line plain after selection',
    ink2(timeX, ef2.bounds.y + 11, 22, 11) < 100,
    'ink=' + ink2(timeX, ef2.bounds.y + 11, 22, 11));
}

console.log(fails ? `FAILURES: ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
