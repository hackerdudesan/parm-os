'use strict';
/*
 * ToDo 253: cell-arena repair defense (§4-363 proposal,
 * implemented 2026-12-17).
 *
 * Background: Todo2's 13 integrity errors in the focus-32
 * monkey run traced to a runaway app stomping the
 * master-pointer cell arena (0x180000..). The record chunks
 * were intact, but their cells no longer pointed at them, so
 * DmQueryRecord returned NULL and the fallback-switch
 * export/import fixed the loss in place as 4-byte zero
 * records. The main cause (temporary trap-patch leak) was
 * fixed in internal 269; this is the additional defense:
 * Heap.blockForCell, on a miss, reverse-looks-up the live
 * chunk that owns the cell (b.cell, maintained JS-side on
 * every allocation / moving resize), repairs the cell
 * contents, and returns the chunk.
 *
 * Pinned here:
 *   - a cell stomped with garbage / zero / another live
 *     chunk's address still resolves to its own chunk, and
 *     the cell contents are repaired;
 *   - DmQueryRecord returns the handle and exportDataDbs
 *     returns the original record bytes after the stomp
 *     (the exact loss path from the investigation);
 *   - AppInfo cells repair the same way;
 *   - a cell no live chunk owns stays dead (NULL), a
 *     recycled cell is never resurrected, and alias handles
 *     (a second cell naming the same chunk) keep resolving.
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
const SP = 0x8000;
cpu.a[7] = SP;

// A runtime data DB with one record + AppInfo, as export sees it.
const db = {
  name: 'CellRepairDB', creator: palm._fourcc('test'),
  type: palm._fourcc('DATA'), resourceDb: false, records: [],
  resources: [], prc: null, openCount: 1, localId: palm._newLocalId(),
};
palm.databases.push(db);
const REF = 0xB000;
palm.openDbs.set(REF, db);

const recBytes = Buffer.from('original record bytes\0', 'latin1');
const hb = palm._newHandleBlock(recBytes.length, true);
recBytes.copy(cpu.mem, hb.addr);
db.records.push({ cell: hb.cell, uniqueID: ++palm._uidSeq, attr: 0x40 });

const aiBytes = Buffer.from('appinfo-bytes\0', 'latin1');
const ai = palm._newHandleBlock(aiBytes.length, true);
aiBytes.copy(cpu.mem, ai.addr);
db.appInfoCell = ai.cell;

// A second live chunk, to stomp cells with a valid-but-wrong
// address (the runaway wrote heap text, but a wrong live
// pointer is the hardest case: it resolves, to the wrong data).
const other = palm._newHandleBlock(16, true);
cpu.mem.fill(0x5A, other.addr, other.addr + 16);

const exportedRecord = () => {
  const out = palm.exportDataDbs();
  const d = out.dbs.find(x => x.name === 'CellRepairDB');
  return d && d.records[0] && d.records[0].data
    ? Buffer.from(d.records[0].data, 'base64') : null;
};
const queryRecord = () => {
  cpu.w32(SP, REF); cpu.w16(SP + 4, 0);
  palm.traps[0xA05B](palm); // DmQueryRecord(ref, 0)
  return cpu.d[0] >>> 0;
};

// Sanity before any damage.
check('baseline: DmQueryRecord returns the handle', queryRecord() === hb.cell);
check('baseline: export returns the record bytes',
  exportedRecord() && exportedRecord().equals(recBytes));

// 1. Cell stomped with wild garbage (the monkey-run shape:
//    PC 0x23232444 was heap text executed as code).
cpu.w32(hb.cell, 0x23232444);
check('garbage-stomped cell: DmQueryRecord still returns the handle',
  queryRecord() === hb.cell);
check('garbage-stomped cell: contents repaired to the chunk',
  cpu.r32(hb.cell) === hb.addr,
  'cell=0x' + cpu.r32(hb.cell).toString(16));
check('garbage-stomped cell: export returns the original bytes',
  exportedRecord() && exportedRecord().equals(recBytes));

// 2. Cell zeroed.
cpu.w32(hb.cell, 0);
const blk = palm.heap.blockForCell(hb.cell);
check('zeroed cell: blockForCell returns the chunk',
  !!blk && blk.addr === hb.addr);
check('zeroed cell: contents repaired', cpu.r32(hb.cell) === hb.addr);

// 3. Cell stomped with another live chunk's address: must
//    resolve to its OWN chunk, not the wrong one.
cpu.w32(hb.cell, other.addr);
const blk3 = palm.heap.blockForCell(hb.cell);
check('wrong-chunk cell: resolves to its own chunk, not the other',
  !!blk3 && blk3.addr === hb.addr);
check('wrong-chunk cell: contents repaired', cpu.r32(hb.cell) === hb.addr);
check('wrong-chunk cell: export still returns the original bytes',
  exportedRecord() && exportedRecord().equals(recBytes));

// 4. AppInfo cell stomped: export carries the original bytes.
cpu.w32(ai.cell, 0xDEADBEEF);
{
  const out = palm.exportDataDbs();
  const d = out.dbs.find(x => x.name === 'CellRepairDB');
  const got = d && d.appInfo ? Buffer.from(d.appInfo, 'base64') : null;
  check('stomped AppInfo cell: export returns the original bytes',
    !!got && got.equals(aiBytes));
  check('stomped AppInfo cell: contents repaired',
    cpu.r32(ai.cell) === ai.addr);
}

// 5. Dynamic-heap handle (MemHandleNew shape) repairs too.
const dyn = palm._newHandleBlock(8, false);
cpu.w32(dyn.cell, 0x11111111);
const blk5 = palm.heap.blockForCell(dyn.cell);
check('dynamic handle: stomped cell repairs',
  !!blk5 && blk5.addr === dyn.addr && cpu.r32(dyn.cell) === dyn.addr);

// 6. A cell no live chunk owns stays dead: no resurrection,
//    no write-through.
const orphan = palm.heap.newCell();
cpu.w32(orphan, 0x23232444);
check('orphan cell: blockForCell returns null',
  palm.heap.blockForCell(orphan) === null);
check('orphan cell: contents untouched',
  cpu.r32(orphan) === 0x23232444);

// 7. A recycled cell (destroyed handle) is never resurrected,
//    even if garbage is written into it afterwards.
const dead = palm._newHandleBlock(8, false);
palm.heap.free(dead.addr);
palm.heap.recycleCell(dead.cell);
cpu.w32(dead.cell, other.addr);
check('recycled cell: blockForCell returns null',
  palm.heap.blockForCell(dead.cell) === null);

// 8. Alias handle: a second cell naming the same chunk (the
//    moving-resize paths keep both cells pointing at the
//    chunk while b.cell records one) keeps resolving to it.
const alias = palm.heap.newCell();
cpu.w32(alias, hb.addr);
const blk8 = palm.heap.blockForCell(alias);
check('alias cell: still resolves to the chunk',
  !!blk8 && blk8.addr === hb.addr);
check('alias cell: contents untouched', cpu.r32(alias) === hb.addr);

// 9. Non-arena pointer arguments keep legacy resolution
//    (MemChunkFree / MemLocalIDToGlobal name a chunk by its
//    data pointer; blockForCell must not write through them).
const before = cpu.r32(hb.addr);
palm.heap.blockForCell(hb.addr);
check('data-pointer argument: memory untouched',
  cpu.r32(hb.addr) === before);

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
