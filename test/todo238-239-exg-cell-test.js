'use strict';
/*
 * ToDo 238/239: PIM 1M-input monkey (internal 262) confirmed
 * Parm bugs.
 *
 * 238: ExgSend retained every byte in the loopback buffer
 * until an ExgReceive drained it. Memo2 Send x49 with no
 * receiver accumulated 136 MB and crashed the host
 * (RangeError: Invalid array length at input #401716).
 * Fix: ExgPut/ExgGet/ExgDisconnect clear the buffer;
 * retention capped at 8 MiB, excess discarded while the
 * full len is still reported sent.
 *
 * 239: the master-pointer cell arena held 16,384 cells and
 * DmDeleteRecord/DmRemoveRecord leaked one cell per
 * deletion. Date2 (44,236 records) and Todo2 exhausted it
 * while both byte heaps were nearly empty, and snapshot
 * import silently dropped archived-record data past the
 * cap. Fix: arena widened to 131,072 cells
 * (0x180000..0x200000), provably-dead cells recycled on
 * the delete/remove paths, and import/image records that
 * cannot materialize keep their bytes for export and log
 * an error instead of vanishing.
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
const call = (word, args) => {
  args.forEach((v, i) => cpu.w32(SP + i * 4, v >>> 0));
  palm.traps[word](palm);
  return cpu.d[0] >>> 0;
};

// --- 238: Exg lifecycle ---
const BUF = 0x9000, ERRP = 0x9800;
for (let i = 0; i < 512; i++) cpu.w8(BUF + i, i & 0xFF);
check('ExgPut ok', call(0xA309, [0]) === 0);
check('ExgSend reports len', call(0xA30D, [0, BUF, 512, ERRP]) === 512);
check('ExgSend errNone', cpu.r16(ERRP) === 0);
check('buffer holds sent bytes', palm.exgBuffer.length === 512);
check('ExgReceive drains', call(0xA30E, [0, 0xA000, 512, ERRP]) === 512 &&
  cpu.r8(0xA000) === 0 && cpu.r8(0xA000 + 511) === 0xFF);
check('buffer empty after receive', palm.exgBuffer.length === 0);

// Repeated sends with no receiver: capped, never crashes.
call(0xA309, [0]);
let sent = 0;
for (let i = 0; i < 20000; i++) sent = call(0xA30D, [0, BUF, 512, ERRP]);
check('repeated ExgSend still reports len', sent === 512);
check('retention capped at 8 MiB', palm.exgBuffer.length === 0x800000,
  'len=' + palm.exgBuffer.length);
check('huge len returns immediately with full len',
  call(0xA30D, [0, BUF, 0xFFFFFFFF, ERRP]) === 0xFFFFFFFF);
check('cap holds after huge len', palm.exgBuffer.length === 0x800000);
call(0xA30C, [0, 0]); // ExgDisconnect
check('ExgDisconnect clears buffer', palm.exgBuffer.length === 0);
call(0xA30D, [0, BUF, 512, ERRP]);
call(0xA309, [0]); // new transfer
check('ExgPut clears previous transfer', palm.exgBuffer.length === 0);
call(0xA30D, [0, BUF, 512, ERRP]);
call(0xA30A, [0]); // ExgGet
check('ExgGet clears previous transfer', palm.exgBuffer.length === 0);

// --- 239: cell arena capacity + recycling ---
const cells = [];
let allocFail = 0;
for (let i = 0; i < 30000; i++) {
  const hb = palm._newHandleBlock(4, true);
  if (hb) cells.push(hb.cell); else allocFail++;
}
check('30000 live handle cells (past old 16384 cap)',
  allocFail === 0 && cells.length === 30000, 'fails=' + allocFail);
check('cells inside widened arena',
  cells.every(c => c >= 0x180000 && c < 0x200000));

// DmDeleteRecord / DmRemoveRecord recycle their cells.
const db = { name: 'CellTestDB', creator: palm._fourcc('test'),
  type: palm._fourcc('DATA'), resourceDb: false, records: [],
  resources: [], prc: null, openCount: 1, localId: palm._newLocalId() };
palm.databases.push(db);
const REF = 0xB000;
palm.openDbs.set(REF, db);
const mkRec = () => {
  const hb = palm._newHandleBlock(8, true);
  db.records.push({ cell: hb.cell, uniqueID: ++palm._uidSeq, attr: 0x40 });
  return hb.cell;
};
const freeBefore = palm.heap.freeCells.length;
const c1 = mkRec(); mkRec();
cpu.w32(SP, REF); cpu.w16(SP + 4, 0);
palm.traps[0xA057](palm); // DmDeleteRecord(ref, 0)
check('DmDeleteRecord nulls localChunkID', db.records[0].cell === 0);
check('DmDeleteRecord recycles cell',
  palm.heap.freeCells.includes(c1) &&
  palm.heap.freeCells.length === freeBefore + 1);
const c2 = db.records[1].cell;
cpu.w32(SP, REF); cpu.w16(SP + 4, 1);
palm.traps[0xA056](palm); // DmRemoveRecord(ref, 1)
check('DmRemoveRecord recycles cell', palm.heap.freeCells.includes(c2));
check('recycled cell is reused by next allocation',
  palm._newHandleBlock(4, true).cell === c2);

// Import failure preserves bytes + logs (force exhaustion by
// stubbing _newHandleBlock to fail for one record).
const palm2 = new PalmOS(new CPU68K());
const origNHB = palm2._newHandleBlock.bind(palm2);
let failOnce = true;
palm2._newHandleBlock = (...a) => {
  if (failOnce) { failOnce = false; return null; }
  return origNHB(...a);
};
const dataB64 = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]).toString('base64');
palm2.importDataDbs({ v: 1, prefs: {}, dbs: [{
  name: 'LossDB', type: 'DATA', creator: 'test', resourceDb: false,
  appInfo: null, sortInfo: null,
  records: [{ attr: 0xC0, uniqueID: 42, deleted: true, data: dataB64 }],
}] });
const lossDb = palm2.databases.find(d => d.name === 'LossDB');
check('unmaterialized archived record kept with bytes',
  !!lossDb && lossDb.records.length === 1 &&
  lossDb.records[0]._pendingDataB64 === dataB64);
// ToDo 599-7: detail is a catalog template {id, params}.
check('import failure logged',
  palm2.errorLog.some(e => e.detail && e.detail.id === 'os.errorLog.restoreRecordFailed' &&
    e.detail.params && e.detail.params.name === 'LossDB' && e.detail.params.uid === 42));
const snap = palm2.exportDataDbs();
const outDb = snap.dbs.find(d => d.name === 'LossDB');
check('export writes preserved bytes back',
  !!outDb && outDb.records[0].data === dataB64);

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
