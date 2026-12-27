'use strict';
/*
 * ToDo 241: Date2 error mass-production in the PIM 1M
 * monkey run (Record not on day x16,853, Wrong record
 * x3,879) traced to deleted entries reviving in place:
 * the app attach-replaced (DmAttachRecord, oldHP != NULL)
 * over stale indices into the deleted region, and Parm's
 * replace path stripped the delete bit
 * (attr: (old.attr & 0x1F) | 0x40), leaving live date-0
 * records stranded among deleted ones and breaking the
 * sort order the day view binary-searches.
 *
 * Fix: the replace path keeps the entry identity whole --
 * unique ID, category, secret AND delete bit; only busy
 * is dropped and dirty set. (Reference-emulator probe of
 * this exact attribute handling could not be completed:
 * a raw-entry probe PRC faults on the real ROM before
 * reaching the Data Manager calls. The judgment is that
 * the delete bit belongs to the entry identity the
 * replace already preserves; see status §4-336.)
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
const SP = 0x8000, ATP = 0x9000, OLDHP = 0x9100;
cpu.a[7] = SP;
const db = { name: 'AttachTestDB', creator: palm._fourcc('test'),
  type: palm._fourcc('DATA'), resourceDb: false, records: [],
  resources: [], prc: null, openCount: 1, localId: palm._newLocalId() };
palm.databases.push(db);
const REF = 0xB000;
palm.openDbs.set(REF, db);
const mkRec = (attr) => {
  const hb = palm._newHandleBlock(8, true);
  const rec = { cell: hb.cell, uniqueID: ++palm._uidSeq, attr };
  if (attr & 0x80) rec.deleted = true;
  db.records.push(rec);
  return rec;
};
const attachReplace = (at) => {
  const hb = palm._newHandleBlock(8, true);
  cpu.w16(ATP, at);
  cpu.w32(SP, REF); cpu.w32(SP + 4, ATP);
  cpu.w32(SP + 8, hb.cell); cpu.w32(SP + 12, OLDHP);
  palm.traps[0xA052](palm); // DmAttachRecord
  return hb.cell;
};

// Deleted entry (chunk-less, as DmDeleteRecord leaves it)
const del = mkRec(0xC3); del.cell = 0;
const delUid = del.uniqueID;
attachReplace(0);
check('deleted entry stays deleted after attach-replace',
  (db.records[0].attr & 0x80) !== 0 && db.records[0].deleted === true,
  'attr=0x' + db.records[0].attr.toString(16));
check('uid/category/secret preserved, dirty set, busy clear',
  db.records[0].uniqueID === delUid &&
  (db.records[0].attr & 0x1F) === 0x03 &&
  (db.records[0].attr & 0x40) !== 0 &&
  (db.records[0].attr & 0x20) === 0);
check('oldH is NULL for chunk-less deleted entry',
  (cpu.r32(OLDHP) >>> 0) === 0);

// Archived entry (deleted bit + chunk retained)
const arc = mkRec(0xC1);
const arcCell = arc.cell, arcUid = arc.uniqueID;
attachReplace(1);
check('archived entry stays deleted, old chunk detached',
  (db.records[1].attr & 0x80) !== 0 &&
  db.records[1].uniqueID === arcUid &&
  (cpu.r32(OLDHP) >>> 0) === arcCell);

// Live entry: unchanged behaviour
const live = mkRec(0x22); // busy + category 2
const liveUid = live.uniqueID;
attachReplace(2);
check('live entry replace: dirty, category kept, busy dropped',
  db.records[2].attr === 0x42 && db.records[2].uniqueID === liveUid &&
  !db.records[2].deleted,
  'attr=0x' + db.records[2].attr.toString(16));

// Insert path (oldHP NULL): new live record, fresh uid
{
  const hb = palm._newHandleBlock(8, true);
  cpu.w16(ATP, 0);
  cpu.w32(SP, REF); cpu.w32(SP + 4, ATP);
  cpu.w32(SP + 8, hb.cell); cpu.w32(SP + 12, 0);
  palm.traps[0xA052](palm);
  check('insert path creates live dirty record',
    db.records[0].attr === 0x40 && !db.records[0].deleted &&
    db.records.length === 4);
}

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
