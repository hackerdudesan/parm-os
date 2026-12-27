'use strict';
/* §4-181 (ToDo 117): Address2 "Addr bsearch: data somehow missing"
 * (AddressDB.c:1406) after deleting a contact.
 *
 * Found by the 2026-12-07 monkey test (§4-178; ErrDisplay at inputs
 * #82 and #112, app kept running). Reconstructed monkey driver
 * (mulberry32, seed = 0xC0FFEE + appIndex*7919, tap 60% / key 25% /
 * drag 10% / long-press 5%, 120k steps per input) reproduces it
 * readily -- e.g. appIndex 0 at input #46: create a contact, delete
 * it WITHOUT "Save archive copy on PC", return to the list, then
 * press a letter key. The list's Look Up binary search walks
 * DmNumRecords + DmQueryRecord over every entry, including the
 * deleted one.
 *
 * Root cause (general Data Manager path, documented semantics):
 *   Err DmDeleteRecord(DmOpenRef dbP, UInt16 index)
 * "Marks the delete bit ... and disposes of the record's data
 * chunk. Does not remove the record entry from the database
 * header, but simply sets the localChunkID of the record entry to
 * NULL." (Palm OS SDK Reference, Data Manager)
 * Parm kept the dead handle cell, so DmQueryRecord returned a
 * non-NULL handle whose MemHandleLock returned NULL, and the app
 * reported the missing data. The fix clears the entry's chunk ID
 * (cell 0), makes DmQueryRecord/DmGetRecord return NULL for a
 * chunk-less entry, treats deleted records as greater than any
 * other in DmFindSortPosition (documented), places deleted
 * records last in DmQuickSort/DmInsertionSort (documented), and
 * restores deleted entries chunk-less across export/import.
 *
 * This test drives the real Address2 UI: create two contacts,
 * delete one without archiving, Look Up by key, add another
 * contact (must insert before the deleted tail), archive-delete
 * another, and round-trip the database through export/import
 * (including an all-deleted database, whose AppInfo must survive).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');
const REAL = path.join(__dirname, '../bundleApp');
const SYS = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const PEN = 0xFF0000;
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

function makeEnv(seed) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  if (seed) palm.importDataDbs(JSON.parse(JSON.stringify(seed)));
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(REAL, 'AddressBook.prc'))), { systemBytes: SYS });
  const run = virtualRun(cpu, palm, { base: 0 });
  const setPen = (x, y, d) => { cpu.mem[PEN] = d ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  const tap = (x, y, s) => { setPen(x, y, true); run(s || 300000); setPen(x, y, false); run(s || 300000); };
  const type = (str) => { for (const ch of str) { palm.queueKey(ch.charCodeAt(0)); run(200000); } };
  const ctl = (text) => palm.activeForm && palm.activeForm.objects.find(o => o.type === 1 && (o.text || '') === text);
  const tapCtl = (text) => { const o = ctl(text); if (o) tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1)); return !!o; };
  const db = () => palm.databases.find(d => d.name === 'AddressDB');
  const recName = (r) => {
    const blk = r.cell && palm.heap.blockForCell(r.cell);
    if (!blk) return '';
    let s = '';
    for (let k = 9; k < blk.size; k++) { const b = cpu.r8(blk.addr + k); if (!b) break; s += String.fromCharCode(b); }
    return s;
  };
  const state = () => db().records.map(r => (r.attr & 0x80 ? 'DEL:' : '') + (recName(r) || ('uid' + r.uniqueID))).join('|');
  const errCount = () => palm.errorLog.reduce((t, e) => t + (e.count || 1), 0);
  const env = { comparAddr: 0 };
  const origFindSort = palm.traps[0xA2F2];
  palm.traps[0xA2F2] = (os) => { env.comparAddr = os.a32(12); return origFindSort(os); };
  run(3000000);
  return Object.assign(env, {
    cpu, palm, run, tap, type, tapCtl, db, state, errCount,
    addContact(last, first, company) {
      tapCtl('New');
      const tbl = palm.activeForm.objects.find(o => o.type === 3);
      const row = (r, val) => { if (!val) return; tap(tbl.bounds.x + 100, tbl.bounds.y + r * 15 + 5); type(val); };
      row(0, last); row(1, first); row(2, company);
      tapCtl('Done');
    },
    // Delete the contact shown in list row `rowIdx` through
    // View -> Edit -> Details... -> Delete... -> OK.
    deleteRow(rowIdx, archive) {
      tap(60, 23 + rowIdx * 11); // list row -> View (1700)
      tapCtl('Edit');
      tapCtl('Details...');
      tapCtl('Delete...');
      // "Save archive copy on PC" checkbox (1604) remembers its
      // previous state; toggle only when it differs from `archive`.
      const cb = palm.activeForm.objects.find(o => o.type === 1 && o.id === 1604);
      if (!!cb.value !== !!archive) tap(21, 122);
      tapCtl('OK');
    },
    lookupKeys(str) { for (const ch of str) { palm.queueKey(ch.charCodeAt(0)); run(300000); } },
    // Direct trap call through the 68k stack ABI (trap word + BRA-self),
    // as in category-edit-test Part C. Args are 32-bit stack slots.
    callTrap(word, args) {
      run.unpark();
      for (let g = 0; cpu.suspended && g < 100; g++) cpu.step();
      const scratch = palm.heap.alloc(64);
      cpu.w16(scratch, word); cpu.w16(scratch + 2, 0x60FE);
      args.forEach((a, i) => cpu.w32(scratch + 16 + i * 4, a >>> 0));
      cpu.a[7] = scratch + 16; cpu.pc = scratch; cpu.d[0] = 0x5A5A;
      run(100000);
      return cpu.d[0] >>> 0;
    },
    dbRef() { return [...palm.openDbs.entries()].find(([, d]) => d === db())[0]; },
  });
}

// ---------- 1. delete without archiving, then Look Up ----------
const e = makeEnv(null);
check('boots to list form', e.palm.activeForm && e.palm.activeForm.id === 1000);
e.addContact('Abe', 'Jiro', 'Zeta');
e.addContact('Suzuki', 'Hana', 'Midco');
check('two contacts stored sorted', e.state() === 'Abe|Suzuki', e.state());
const abeUid = e.db().records[0].uniqueID;
e.deleteRow(0, false);
check('back on list after delete', e.palm.activeForm && e.palm.activeForm.id === 1000,
  'form=' + (e.palm.activeForm && e.palm.activeForm.id));
check('deleted entry remains, live record intact', e.state() === 'Suzuki|DEL:uid' + abeUid, e.state());
const delRec = e.db().records.find(r => r.attr & 0x80);
check('deleted entry keeps unique ID, chunk ID is NULL (cell 0)',
  !!delRec && delRec.uniqueID === abeUid && delRec.cell === 0,
  delRec && ('uid=' + delRec.uniqueID + ' cell=' + delRec.cell + ' attr=0x' + delRec.attr.toString(16)));
const errsBefore = e.errCount();
e.lookupKeys('gas');
check('Look Up keys after delete: no ErrDisplay', e.errCount() === errsBefore && !e.palm.lastError,
  JSON.stringify(e.palm.errorLog));

// ---------- 2. adding after a delete inserts before the deleted tail ----------
e.addContact('Yamada', 'Taro', 'Acme');
check('new contact inserts before deleted tail (DmFindSortPosition)',
  e.state() === 'Suzuki|Yamada|DEL:uid' + abeUid, e.state());
e.lookupKeys('y');
check('Look Up still clean after re-add', e.errCount() === errsBefore, JSON.stringify(e.palm.errorLog));

// ---------- 3. archive-delete keeps the chunk; lookup stays clean ----------
e.deleteRow(0, true); // Suzuki, archive copy checked (default)
const arcRec = e.db().records.find(r => (r.attr & 0x80) && r.cell);
check('archived entry retains its chunk', !!arcRec && !!e.palm.heap.blockForCell(arcRec.cell), e.state());
e.lookupKeys('sy');
check('Look Up clean with archived + deleted entries', e.errCount() === errsBefore,
  JSON.stringify(e.palm.errorLog));

// ---------- 3b. direct trap semantics (hijacks the CPU; UI done) ----------
{
  const delIdx = e.db().records.indexOf(delRec);
  check('DmQueryRecord(deleted) returns NULL',
    e.callTrap(0xA05B, [e.dbRef(), delIdx << 16]) === 0);
  check('DmGetRecord(deleted) returns NULL and does not mark busy',
    e.callTrap(0xA05C, [e.dbRef(), delIdx << 16]) === 0 && !(delRec.attr & 0x20),
    'attr=0x' + delRec.attr.toString(16));
  check('DmQueryRecord(archived) returns its handle',
    !!arcRec && e.callTrap(0xA05B, [e.dbRef(), e.db().records.indexOf(arcRec) << 16]) === arcRec.cell);
  const liveIdx = e.db().records.findIndex(r => !(r.attr & 0x80));
  check('DmQueryRecord(live) still returns its handle',
    e.callTrap(0xA05B, [e.dbRef(), liveIdx << 16]) === e.db().records[liveIdx].cell);
  // DmQuickSort places deleted records last even if one sits in
  // front. The comparator is the app's own, captured from its
  // DmFindSortPosition call during the adds above.
  const recs = e.db().records;
  const delPos = recs.indexOf(delRec);
  recs.unshift(recs.splice(delPos, 1)[0]); // deleted entry to the front, by hand
  check('setup: deleted entry forced to front', (recs[0].attr & 0x80) !== 0, e.state());
  const err = e.callTrap(0xA06F, [e.dbRef(), e.comparAddr, 0]); // DmQuickSort(dbP, compar, other=0)
  const sorted = e.db().records;
  check('DmQuickSort returns errNone and puts deleted/archived last',
    (err & 0xFFFF) === 0 && !(sorted[0].attr & 0x80) &&
    sorted.slice(1).every(r => (r.attr & 0x80) !== 0),
    'err=0x' + err.toString(16) + ' ' + e.state());
}

// ---------- 4. export/import round-trip ----------
const snap = JSON.parse(JSON.stringify(e.palm.exportDataDbs()));
const e2 = makeEnv(snap);
check('reloaded list boots', e2.palm.activeForm && e2.palm.activeForm.id === 1000);
check('reloaded records preserved incl. deleted/archived', e2.state() === e.state(),
  e2.state() + ' vs ' + e.state());
const del2 = e2.db().records.find(r => (r.attr & 0x80) && !r.cell);
check('deleted entry restored chunk-less (no dummy chunk)', !!del2, e2.state());
e2.lookupKeys('gas');
check('Look Up clean after reload', e2.errCount() === 0 && !e2.palm.lastError,
  JSON.stringify(e2.palm.errorLog));

// ---------- 5. all-deleted database survives export/import ----------
const e3 = makeEnv(null);
e3.addContact('Abe', 'Jiro', 'Zeta');
e3.deleteRow(0, false);
check('only a deleted entry remains', e3.state().startsWith('DEL:'), e3.state());
const snap3 = JSON.parse(JSON.stringify(e3.palm.exportDataDbs()));
const e4 = makeEnv(snap3);
check('all-deleted AddressDB is imported (AppInfo preserved)',
  !!e4.db() && !!e4.db().appInfoCell && e4.db().records.length === 1 &&
  (e4.db().records[0].attr & 0x80) !== 0 && e4.db().records[0].cell === 0,
  e4.db() ? e4.state() : 'no AddressDB');
e4.lookupKeys('a');
check('Look Up clean in all-deleted database', e4.errCount() === 0 && !e4.palm.lastError,
  JSON.stringify(e4.palm.errorLog));
check('no unimplemented traps / cpu errors',
  e.palm.trapLog.length === 0 && e2.palm.trapLog.length === 0 && e4.palm.trapLog.length === 0 &&
  !e.cpu.error && !e2.cpu.error && !e4.cpu.error);

console.log(fails === 0 ? 'ADDRESS DELETED LOOKUP ALL PASS' : 'ADDRESS DELETED LOOKUP FAILURES: ' + fails);
process.exit(fails === 0 ? 0 : 1);
