'use strict';
/* §4-189 (ToDo 125): Memo2 "invalid MemosInCategory"
 * (MemoMain.c:1904), once at input #886 of the PIM monkey test
 * (§4-185; seed 0xc13dcc).
 *
 * Root cause (general Data Manager path): the documented
 * prototypes (Palm OS SDK Reference, Data Manager) are
 *   Err DmRecordInfo(DmOpenRef dbP, UInt16 index, UInt16 *attrP,
 *                    UInt32 *uniqueIDP, LocalID *chunkIDP)
 *   Err DmSetRecordInfo(DmOpenRef dbP, UInt16 index,
 *                       UInt16 *attrP, UInt32 *uniqueIDP)
 * attrP points to a UInt16 whose low byte carries the record
 * attributes (delete/dirty/busy/secret + 4-bit category).
 * DmRecordInfo wrote that UInt16 correctly, but DmSetRecordInfo
 * read only the FIRST byte at attrP -- the high byte, normally
 * zero -- so every attribute update through it zeroed the
 * record's attributes. In the monkey run, Memo2 moved the
 * current memo to category 3 at input #873 (attr 0x63 =
 * dirty|busy|category 3); Parm stored attr 0, so
 * DmNumRecordsInCategory(3) returned 0 while the app believed
 * one memo was in the category. When that memo was then
 * archive-deleted and the list reloaded at input #886, the app
 * reported its category count as invalid. The deleted records
 * mixed into MemoDB were not the cause; the category assignment
 * itself was lost (a data-integrity bug: category/secret/dirty
 * bits set through DmSetRecordInfo never stuck).
 *
 * This test pins the documented UInt16 attrP semantics directly
 * through the trap ABI, with a deleted record mixed into the
 * database as in the monkey run.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const REAL = path.join(__dirname, '../bundleApp');
const SYS = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
let vnow = 0;
palm.nowFn = () => vnow;
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(REAL, 'MemoPad.prc'))),
  { systemBytes: SYS });
const run = (n) => {
  for (let i = 0; i < n && !cpu.error && !palm.appExited; i++) {
    cpu.step();
    if ((i & 16383) === 0) vnow += 10;
  }
};
run(3000000);
check('boots to memo list', palm.activeForm && palm.activeForm.id === 1000);
const db = palm.databases.find(d => d.name === 'MemoDB');
check('MemoDB open and empty', !!db && db.records.length === 0,
  db ? 'records=' + db.records.length : 'no MemoDB');
const dbRef = [...palm.openDbs.entries()].find(([, d]) => d === db)[0];

// Direct trap call through the 68k stack ABI: arguments are the
// packed 16-bit words exactly as compiled Palm code pushes them
// (UInt16 args one word, pointers/longs two words, big-endian).
function callTrap(word, words) {
  if (palm.timedWait && !palm.timedWait.done) vnow = Math.max(vnow, palm.timedWait.deadline + 1);
  for (let g = 0; cpu.suspended && g < 100; g++) cpu.step();
  const scratch = palm.heap.alloc(64);
  cpu.w16(scratch, word); cpu.w16(scratch + 2, 0x60FE); // trap + BRA-self
  words.forEach((w, i) => cpu.w16(scratch + 16 + i * 2, w & 0xFFFF));
  cpu.a[7] = scratch + 16; cpu.pc = scratch; cpu.d[0] = 0x5A5A;
  run(100000);
  return cpu.d[0] >>> 0;
}
const hi = (v) => (v >>> 16) & 0xFFFF, lo = (v) => v & 0xFFFF;
const attrP = palm.heap.alloc(4);
const uidP = palm.heap.alloc(4);
const indexP = palm.heap.alloc(4);

// Three records; the middle one is then deleted (chunk NULL,
// entry retained), as in the monkey run's mixed MemoDB.
for (let i = 0; i < 3; i++) {
  cpu.w16(indexP, 0xFFFF); // append
  const h = callTrap(0xA055, [hi(dbRef), lo(dbRef), hi(indexP), lo(indexP), 0, 4]); // DmNewRecord
  check('DmNewRecord #' + i + ' appends at index ' + i, h !== 0 && cpu.r16(indexP) === i,
    'h=0x' + h.toString(16) + ' index=' + cpu.r16(indexP));
}
check('DmDeleteRecord(1) succeeds',
  (callTrap(0xA057, [hi(dbRef), lo(dbRef), 1]) & 0xFFFF) === 0);
check('deleted middle entry retained chunk-less',
  db.records.length === 3 && (db.records[1].attr & 0x80) !== 0 && db.records[1].cell === 0,
  'attrs=' + db.records.map(r => r.attr.toString(16)).join(','));
const uid2 = db.records[2].uniqueID;

// DmRecordInfo reports attr as a UInt16 (busy bit from DmNewRecord).
cpu.w16(attrP, 0xBEEF); cpu.w32(uidP, 0);
check('DmRecordInfo(2) succeeds',
  (callTrap(0xA050, [hi(dbRef), lo(dbRef), 2, hi(attrP), lo(attrP), hi(uidP), lo(uidP), 0, 0]) & 0xFFFF) === 0);
check('DmRecordInfo attr is the UInt16 attribute value',
  cpu.r16(attrP) === db.records[2].attr && cpu.r32(uidP) === uid2,
  'attr=0x' + cpu.r16(attrP).toString(16) + ' recAttr=0x' + db.records[2].attr.toString(16));

// The monkey-run update: move record 2 to category 3, keeping
// dirty|busy (attr 0x63). Before the fix this stored attr 0.
cpu.w16(attrP, 0x0063);
check('DmSetRecordInfo(2, attr=0x0063) succeeds',
  (callTrap(0xA051, [hi(dbRef), lo(dbRef), 2, hi(attrP), lo(attrP), 0, 0]) & 0xFFFF) === 0);
check('category/dirty/busy bits stick (attr 0x63, unique ID kept)',
  db.records[2].attr === 0x63 && db.records[2].uniqueID === uid2,
  'attr=0x' + db.records[2].attr.toString(16));
check('DmNumRecordsInCategory(3) counts the moved record',
  (callTrap(0xA071, [hi(dbRef), lo(dbRef), 3]) & 0xFFFF) === 1);
check('DmNumRecordsInCategory(0) excludes moved + deleted records',
  (callTrap(0xA071, [hi(dbRef), lo(dbRef), 0]) & 0xFFFF) === 1);
check('DmPositionInCategory(2, 3) is 0',
  (callTrap(0xA072, [hi(dbRef), lo(dbRef), 2, 3]) & 0xFFFF) === 0);
cpu.w16(indexP, 0);
const qh = callTrap(0xA070, [hi(dbRef), lo(dbRef), hi(indexP), lo(indexP), 3]); // DmQueryNextInCategory
check('DmQueryNextInCategory(3) finds record 2 past the deleted entry',
  qh === db.records[2].cell && cpu.r16(indexP) === 2,
  'h=0x' + qh.toString(16) + ' index=' + cpu.r16(indexP));
cpu.w16(indexP, 0xFFFF);
const seekErr = callTrap(0xA073,
  [hi(dbRef), lo(dbRef), hi(indexP), lo(indexP), 10, 0xFFFF, 3]) & 0xFFFF; // seek back 10 in cat 3
check('DmSeekRecordInCategory back from end leaves index at the category record',
  seekErr === 0x0215 && cpu.r16(indexP) === 2,
  'err=0x' + seekErr.toString(16) + ' index=' + cpu.r16(indexP));

// Only the low byte of the UInt16 is the attribute byte: residue
// in the high byte must not leak into the stored attributes.
cpu.w16(attrP, 0xFF43); // dirty|category 3, high byte all ones
callTrap(0xA051, [hi(dbRef), lo(dbRef), 2, hi(attrP), lo(attrP), 0, 0]);
check('high byte of *attrP is ignored (attr 0x43 stored)',
  db.records[2].attr === 0x43, 'attr=0x' + db.records[2].attr.toString(16));
cpu.w16(attrP, 0xBEEF);
callTrap(0xA050, [hi(dbRef), lo(dbRef), 2, hi(attrP), lo(attrP), 0, 0, 0, 0]);
check('DmRecordInfo reads back 0x43', cpu.r16(attrP) === 0x43,
  'attr=0x' + cpu.r16(attrP).toString(16));
check('no unimplemented traps / cpu errors / app errors',
  palm.trapLog.length === 0 && !cpu.error && palm.errorLog.length === 0,
  JSON.stringify(palm.errorLog));

console.log(fails === 0 ? 'DM RECORD INFO ATTR ALL PASS' : 'DM RECORD INFO ATTR FAILURES: ' + fails);
process.exit(fails === 0 ? 0 : 1);
