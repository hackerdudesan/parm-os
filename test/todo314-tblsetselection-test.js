'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 314 (internal 298 pre-test): $A453 TblSetSelection
 * (surfaced once in Agenda during the 308/309 re-measurement
 * monkey, §4-409).
 *
 * Official prototype verified before implementation against the
 * Palm OS API Reference (Table Manager) and the SDK 5r4
 * CoreTraps.h (sysTrapTblSetSelection 0xA453, added 11/07/00
 * with the other OS 4 accessors TblGetNumberOfColumns $A451 /
 * TblGetTopRow $A452; the trap does not exist in SDK 3.5):
 *   void TblSetSelection(TableType *tableP,
 *                        Int16 row, Int16 column)
 *   Boolean TblGetSelection(const TableType *tableP,
 *                           Int16 *rowP, Int16 *columnP)
 *   void TblSelectItem(const TableType *tableP,
 *                      Int16 row, Int16 column)
 *   void TblUnhighlightSelection(const TableType *tableP)
 * TblSetSelection is the setter paired with TblGetSelection: it
 * records the current row/column only. Highlighting/drawing is
 * TblSelectItem's job, keyboard focus/editing is TblGrabFocus's.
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
palm._setScreenMode(1, false); // 1bpp for the pixel checks below
const SP = 0x8000;
const ROWP = 0x9000, COLP = 0x9004;

function call(trap, setup) {
  cpu.a[7] = SP;
  for (let i = 0; i < 64; i++) cpu.w8(SP + i, 0);
  if (setup) setup();
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}

// Synthetic 5-row x 3-column table with a real TableType struct.
const obj = {
  type: 3, id: 1001, bounds: { x: 0, y: 0, w: 120, h: 55 },
  numRows: 5, numColumns: 3, ptr: 0x5000, form: null,
};
const t = palm._tblState(obj);
palm._tblStructInit(obj); // obj.ptr becomes the struct base
palm.objByPtr = new Map([[obj.ptr, obj]]);
for (const r of t.rows) r.usable = true;
for (const row of t.items) for (const it of row) { it.style = 4; it.intVal = 7; }

const setSel = (row, col, ptr) => call(0xA453, () => {
  cpu.w32(SP, ptr === undefined ? obj.ptr : ptr);
  cpu.w16(SP + 4, row & 0xFFFF); cpu.w16(SP + 6, col & 0xFFFF);
});
const getSel = () => {
  cpu.w16(ROWP, 0x7777); cpu.w16(COLP, 0x7777);
  const ret = call(0xA1E1, () => {
    cpu.w32(SP, obj.ptr); cpu.w32(SP + 4, ROWP); cpu.w32(SP + 8, COLP);
  });
  const s16 = (a) => { const v = cpu.r16(a); return v & 0x8000 ? v - 0x10000 : v; };
  return { ret, row: s16(ROWP), col: s16(COLP) };
};
const dark = (b) => {
  let n = 0;
  for (let y = b.y; y < b.y + b.h; y++)
    for (let x = b.x; x < b.x + b.w; x++)
      if (cpu.r8(0xF00000 + ((y * 160 + x) >> 3)) & (0x80 >> (x & 7))) n++;
  return n;
};
const cellDark = (row, col) => dark(palm._tblItemBounds(obj, row, col));

check('TblSetSelection trap is implemented and named',
  typeof palm.traps[0xA453] === 'function' && trapName(0xA453) === 'TblSetSelection',
  trapName(0xA453));
check('TblGetNumberOfColumns/TblGetTopRow are named too',
  trapName(0xA451) === 'TblGetNumberOfColumns' && trapName(0xA452) === 'TblGetTopRow');
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);

// Initially no selection.
let s = getSel();
check('no selection initially (TblGetSelection false)', s.ret === 0, JSON.stringify(s));

// Set a selection: recorded, readable back, struct mirrored,
// but NOT highlighted/drawn and no edit started.
setSel(2, 1);
s = getSel();
check('TblSetSelection(2,1) then TblGetSelection returns true 2,1',
  s.ret === 1 && s.row === 2 && s.col === 1, JSON.stringify(s));
check('selection state recorded without highlight or editing',
  t.currentRow === 2 && t.currentColumn === 1 && t.highlighted === false && t.editing === false);
check('TableType struct currentRow/currentColumn mirrored',
  cpu.r16(t.sBase + 16) === 2 && cpu.r16(t.sBase + 18) === 1,
  cpu.r16(t.sBase + 16) + ',' + cpu.r16(t.sBase + 18));
check('set cell is not drawn inverted', cellDark(2, 1) < 100, 'dark=' + cellDark(2, 1));

// TblSelectItem highlights; TblSetSelection to another cell
// unhighlights the old cell and does not highlight the new one.
call(0xA1CE, () => { cpu.w32(SP, obj.ptr); cpu.w16(SP + 4, 1); cpu.w16(SP + 6, 0); });
check('TblSelectItem(1,0) highlights that cell',
  t.highlighted === true && t.currentRow === 1 && cellDark(1, 0) > 200,
  'dark=' + cellDark(1, 0));
setSel(3, 2);
s = getSel();
check('TblSetSelection(3,2) moves the selection', s.ret === 1 && s.row === 3 && s.col === 2,
  JSON.stringify(s));
check('old highlighted cell is redrawn unhighlighted',
  t.highlighted === false && cellDark(1, 0) < 100, 'dark=' + cellDark(1, 0));
check('new cell is not highlighted by TblSetSelection', cellDark(3, 2) < 100,
  'dark=' + cellDark(3, 2));

// Re-selecting the highlighted cell keeps the highlight.
call(0xA1CE, () => { cpu.w32(SP, obj.ptr); cpu.w16(SP + 4, 3); cpu.w16(SP + 6, 2); });
setSel(3, 2);
check('TblSetSelection on the highlighted cell keeps the highlight',
  t.highlighted === true && cellDark(3, 2) > 200, 'dark=' + cellDark(3, 2));

// -1 clears the selection (and unhighlights).
setSel(-1, -1);
s = getSel();
check('TblSetSelection(-1,-1) clears: TblGetSelection false', s.ret === 0, JSON.stringify(s));
check('cleared cell is redrawn unhighlighted',
  t.currentRow === -1 && t.currentColumn === -1 && t.highlighted === false && cellDark(3, 2) < 100,
  'dark=' + cellDark(3, 2));
check('struct currentRow/currentColumn back to 0xFFFF',
  cpu.r16(t.sBase + 16) === 0xFFFF && cpu.r16(t.sBase + 18) === 0xFFFF);

// A negative in either coordinate clears.
setSel(0, 0);
setSel(0, -1);
check('TblSetSelection(0,-1) also clears', getSel().ret === 0 && t.currentRow === -1);

// Positive out-of-range is ignored, keeping the previous selection.
setSel(4, 2);
setSel(5, 0);
s = getSel();
check('row out of range (5 of 5 rows) is ignored',
  s.ret === 1 && s.row === 4 && s.col === 2, JSON.stringify(s));
setSel(0, 3);
s = getSel();
check('column out of range (3 of 3 columns) is ignored',
  s.ret === 1 && s.row === 4 && s.col === 2, JSON.stringify(s));
setSel(1000, 1000);
check('far out-of-range is ignored', t.currentRow === 4 && t.currentColumn === 2);

// NULL / unknown tableP is a no-op (no crash, state untouched).
setSel(0, 0, 0);
setSel(0, 0, 0x1234);
check('NULL/unknown tableP is a no-op', t.currentRow === 4 && t.currentColumn === 2);

// While editing, TblSetSelection neither commits nor ends the
// edit; the edit field's bound cell follows the new current cell
// (same as an app's direct struct currentRow write, ToDo 116).
t.editing = true;
t.editField = { ptr: 0x6000, boundRow: 4, boundCol: 2, bounds: { x: 0, y: 0, w: 40, h: 11 } };
setSel(1, 1);
check('editing continues across TblSetSelection',
  t.editing === true && t.currentRow === 1 && t.currentColumn === 1);
check('edit field bound cell follows the selection',
  t.editField.boundRow === 1 && t.editField.boundCol === 1);
t.editing = false; t.editField = null;

// TblUnhighlightSelection still agrees with the state afterwards.
call(0xA1CE, () => { cpu.w32(SP, obj.ptr); cpu.w16(SP + 4, 2); cpu.w16(SP + 6, 2); });
call(0xA1D2, () => { cpu.w32(SP, obj.ptr); });
check('TblUnhighlightSelection after TblSetSelection/TblSelectItem unhighlights',
  cellDark(2, 2) < 100, 'dark=' + cellDark(2, 2));

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
