'use strict';
/*
 * §4-86: TblGetRowID ($A1DD) serves the clean UInt16 row ID for
 * EVERY app. Until §4-85 the clean value (idClean, the word at
 * TblSetRowID's stack slot) was gated to the four PIM creators
 * (todo/addr/date/memo); all other apps got the raw 32-bit slot
 * value, whose low word is stack residue. The user ordered the
 * gate removed: the return is a UInt16 (SDK Table.h), so the
 * hardware semantics apply uniformly. The TableType struct sync
 * (_tblSyncAll) had the same gate and was unified the same way.
 *
 * Verification is synthetic (testapp/rowidtest.asm, creator
 * 'RWID' -- not a PIM): the app plants a known residue word
 * ($BEEF / $00AA) in the word following the id argument, so the
 * raw slot value is id<<16|residue, then reads the IDs back.
 * TblGetRowID must return the bare UInt16 (0x1234 / 0x0007), and
 * after TblDrawTable the synced TableType struct must carry the
 * same clean IDs in its row-attr array. Under the old gated code
 * this app received 0x1234BEEF / 0x000700AA and failed.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp, APP_BASE } = require('../prcloader.js');
const { assembleWithSymbols } = require('../asm68k.js');
const { wrapPrc } = require('../testapp/make-prc.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

check('trap $A1DD is named TblGetRowID', trapName(0xA1DD) === 'TblGetRowID', trapName(0xA1DD));

// Real-format tFRM 1000 with a single table object (id 1010,
// 1 column x 2 rows), laid out like the ROM apps' resources:
// 74-byte TableType template header, TableColumnAttrType[18],
// TableRowAttrType[12] per row, TableItemType[8] per cell.
function buildFormResource() {
  const tbl = new Uint8Array(74 + 18 * 1 + 12 * 2 + 8 * 2 * 1);
  const TW = (o, v) => { tbl[o] = (v >> 8) & 0xFF; tbl[o + 1] = v & 0xFF; };
  TW(0, 1010);                 // object id
  TW(2, 2); TW(4, 16); TW(6, 156); TW(8, 120); // bounds
  TW(10, 0x4000);              // attr: editable
  TW(12, 1); TW(14, 2);        // numColumns, numRows
  TW(74, 153); TW(78, 0);      // column width / spacing
  const headerLen = 68 + 6 * 1;
  const out = new Uint8Array(headerLen + tbl.length);
  const W16 = (o, v) => { out[o] = (v >> 8) & 0xFF; out[o + 1] = v & 0xFF; };
  const W32 = (o, v) => { out[o] = (v >>> 24) & 0xFF; out[o + 1] = (v >>> 16) & 0xFF; out[o + 2] = (v >>> 8) & 0xFF; out[o + 3] = v & 0xFF; };
  W16(10, 0); W16(12, 0); W16(14, 160); W16(16, 160); // form bounds
  W16(40, 1000);               // formId
  W16(62, 1);                  // numObjects
  out[68] = 3; out[69] = 0; W32(70, headerLen);       // directory: table object
  out.set(tbl, headerLen);
  return out;
}

const src = fs.readFileSync(path.join(__dirname, '../testapp/rowidtest.asm'), 'utf8');
const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('RowIdTest', 'RWID', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
  { type: 'tFRM', id: 1000, data: buildFormResource() },
]);

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.evtRateLimit = false;
launchApp(cpu, palm, prcBytes);
check('running app is NOT a PIM (creator RWID)', !!palm.resources && palm.resources.creator === 'RWID',
  palm.resources && palm.resources.creator);
let steps = 0;
while (!cpu.halted && steps < 2000000) { cpu.step(); steps++; }
check('app exits cleanly', palm.appExited === true && !cpu.error, cpu.error || '');
check('app completed (RWOK magic)', cpu.r32(0x52008) === 0x52574F4B,
  'magic=0x' + cpu.r32(0x52008).toString(16));
check('TblSetRowID called twice', (palm.callCounts.get(0xA1DE) || 0) === 2,
  'calls=' + (palm.callCounts.get(0xA1DE) || 0));
check('TblGetRowID called twice', (palm.callCounts.get(0xA1DD) || 0) === 2,
  'calls=' + (palm.callCounts.get(0xA1DD) || 0));
check('row 0: GetRowID returns the clean UInt16 0x1234 (not 0x1234BEEF)',
  cpu.r32(0x52000) === 0x1234, 'got=0x' + (cpu.r32(0x52000) >>> 0).toString(16));
check('row 1: GetRowID returns the clean UInt16 0x0007 (not 0x000700AA)',
  cpu.r32(0x52004) === 0x0007, 'got=0x' + (cpu.r32(0x52004) >>> 0).toString(16));
// The TableType struct sync writes the same clean IDs (row attrs
// are 12 bytes each starting at t.sRow; the ID is the first word).
const form = palm._formById(1000);
const tblObj = form && form.objects.find(o => o.type === 3);
const t = tblObj ? palm._tblState(tblObj) : null;
check('table struct present', !!t && t.sRow !== undefined, t ? 'sRow=0x' + t.sRow.toString(16) : 'no table');
if (t) {
  check('struct row 0 ID is the clean 0x1234', cpu.r16(t.sRow) === 0x1234,
    'got=0x' + cpu.r16(t.sRow).toString(16));
  check('struct row 1 ID is the clean 0x0007', cpu.r16(t.sRow + 12) === 0x0007,
    'got=0x' + cpu.r16(t.sRow + 12).toString(16));
}
check('no unimplemented traps logged', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
check('no errors logged', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));

console.log(fails === 0 ? 'ROWID-UNIFORM ALL PASS' : ('ROWID-UNIFORM FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
