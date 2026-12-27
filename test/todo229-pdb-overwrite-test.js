'use strict';
/*
 * ToDo 229: installing a .pdb whose name matches an existing
 * database overwrites that database (user order 2026-12-13:
 * 「同じ名前をインストールしたら、既存のものを上書きするようにして」).
 *
 * Before the fix, a runtime database restored from the
 * parmos.dbs.v1 snapshot (AddressDB / ToDoDB on the user's phone)
 * permanently shadowed the installed .pdb: _registerPdbDb only
 * replaced a database that already carried an _imageKey, so the
 * file registered as a no-op at every launch and the old PIM data
 * always won.
 *
 * Pinned here:
 *   - a .pdb registered over a snapshot-restored runtime DB
 *     replaces records AND AppInfo/sortInfo (parseDbImage used to
 *     drop AppInfo/sortInfo entirely)
 *   - the overwritten DB stays snapshot-persisted (fileBacked
 *     false) and exports its _imageKey, so re-registering the
 *     same file at the next launch does NOT clobber edits made
 *     after the install
 *   - an explicit install of the same file again (installPdbDb)
 *     does overwrite those edits
 *   - a different .pdb with the same name replaces via plain
 *     registration
 *   - a .pdb with no existing database keeps the old file-backed
 *     behaviour (host persists the file, snapshot skips it)
 *   - a .pdb named like a preferences database does not clobber it
 *   - resetBlockers no longer forces recreation for a closed
 *     runtime DB that an installed .pdb will overwrite
 *   - template.html applies a data-database install to the live
 *     PalmOS immediately
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { parseDbImage } = require('../prcloader.js');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const bytes = (s) => Uint8Array.from([...s].map(c => c.charCodeAt(0)));

// Synthetic .pdb with AppInfo + sortInfo blocks between the
// record directory and the record data, as a real PIM .pdb has.
function makePdb(name, type, creator, records, appInfo, sortInfo) {
  const header = 78, entry = 8;
  const dirEnd = header + entry * records.length;
  const appOff = appInfo ? dirEnd : 0;
  const sortOff = sortInfo ? dirEnd + (appInfo ? appInfo.length : 0) : 0;
  const dataOff = dirEnd + (appInfo ? appInfo.length : 0) +
    (sortInfo ? sortInfo.length : 0);
  let total = dataOff;
  for (const r of records) total += r.length;
  const b = new Uint8Array(total);
  for (let i = 0; i < name.length && i < 31; i++)
    b[i] = name.charCodeAt(i);
  b[0x23] = 1; // version
  const put32 = (off, v) => {
    b[off] = (v >>> 24) & 0xFF; b[off + 1] = (v >>> 16) & 0xFF;
    b[off + 2] = (v >>> 8) & 0xFF; b[off + 3] = v & 0xFF;
  };
  const put4 = (off, s) => {
    for (let i = 0; i < 4; i++) b[off + i] = s.charCodeAt(i);
  };
  put32(52, appOff); put32(56, sortOff);
  put4(0x3C, type); put4(0x40, creator);
  b[0x4C] = (records.length >> 8) & 0xFF;
  b[0x4D] = records.length & 0xFF;
  if (appInfo) b.set(appInfo, appOff);
  if (sortInfo) b.set(sortInfo, sortOff);
  let off = dataOff;
  records.forEach((r, i) => {
    const e = header + i * entry;
    put32(e, off);
    b[e + 4] = 0x40; // dirty
    b[e + 7] = i + 1; // uniqueID
    b.set(r, off);
    off += r.length;
  });
  return b;
}
function recText(palm, db, i) {
  const rec = db.records[i];
  if (!rec || !rec.cell) return null;
  const blk = palm.heap.blockForCell(rec.cell);
  if (!blk) return null;
  let s = '';
  for (let j = 0; j < palm.heap.logicalSize(blk); j++)
    s += String.fromCharCode(palm.cpu.r8(blk.addr + j));
  return s;
}
function chunkText(palm, cell) {
  if (!cell) return null;
  const blk = palm.heap.blockForCell(cell);
  if (!blk) return null;
  let s = '';
  for (let j = 0; j < palm.heap.logicalSize(blk); j++)
    s += String.fromCharCode(palm.cpu.r8(blk.addr + j));
  return s;
}
function runtimeSnapshot() {
  return { v: 1, prefs: {}, dbs: [{
    name: 'AddressDB', type: 'DATA', creator: 'addr',
    resourceDb: false, appInfo: b64(bytes('OLD-APPINFO')),
    sortInfo: null,
    records: [{ attr: 0x40, uniqueID: 1, data: b64(bytes('old-record')) }],
  }] };
}
const pdbV1 = makePdb('AddressDB', 'DATA', 'addr',
  [bytes('new-one'), bytes('new-two')],
  bytes('NEW-APPINFO!'), bytes('SORT'));

// ---- parse: AppInfo / sortInfo are extracted ----
{
  const parsed = parseDbImage(pdbV1);
  check('parseDbImage extracts AppInfo',
    !!parsed.appInfo && Buffer.from(parsed.appInfo).toString() === 'NEW-APPINFO!');
  check('parseDbImage extracts sortInfo',
    !!parsed.sortInfo && Buffer.from(parsed.sortInfo).toString() === 'SORT');
}

// ---- registration over a snapshot-restored runtime DB overwrites ----
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.importDataDbs(JSON.parse(JSON.stringify(runtimeSnapshot())));
let db = palm.databases.find(d => d.name === 'AddressDB');
check('runtime AddressDB restored from snapshot',
  !!db && db.records.length === 1 && recText(palm, db, 0) === 'old-record');
const blockers = palm.resetBlockers({ installedPrCs: [parseDbImage(pdbV1)] });
check('resetBlockers allows the persistent path for a closed runtime DB',
  !blockers.some(r => r.startsWith('db-image-collision')),
  blockers.join(','));
db = palm.registerInstalledDb(parseDbImage(pdbV1), false);
check('installed .pdb overwrites the existing database records',
  db.records.length === 2 && recText(palm, db, 0) === 'new-one' &&
  recText(palm, db, 1) === 'new-two',
  'records=' + db.records.length + ' first=' + recText(palm, db, 0));
check('overwrite replaces AppInfo and sortInfo',
  chunkText(palm, db.appInfoCell) === 'NEW-APPINFO!' &&
  chunkText(palm, db.sortInfoCell) === 'SORT',
  'appInfo=' + chunkText(palm, db.appInfoCell) +
  ' sortInfo=' + chunkText(palm, db.sortInfoCell));
check('overwritten DB stays snapshot-persisted (not file-backed)',
  db.fileBacked === false);
const snap = JSON.parse(JSON.stringify(palm.exportDataDbs()));
const snapDb = snap.dbs.find(d => d.name === 'AddressDB');
check('snapshot exports the overwritten DB with its image key',
  !!snapDb && snapDb.records.length === 2 && !!snapDb.imageKey,
  snapDb ? 'records=' + snapDb.records.length : 'missing');

// ---- edits after install survive re-registration at next launch ----
{
  // Simulate an in-app edit of the first record, then a reload:
  // snapshot import first, installed .pdb registration second
  // (the recreate path order in template.html).
  const blk = palm.heap.blockForCell(db.records[0].cell);
  palm.cpu.w8(blk.addr, 'N'.charCodeAt(0)); // new-one -> New-one
  const snap2 = JSON.parse(JSON.stringify(palm.exportDataDbs()));
  const cpu2 = new CPU68K();
  const palm2 = new PalmOS(cpu2);
  palm2.importDataDbs(snap2);
  const db2 = palm2.registerInstalledDb(parseDbImage(pdbV1), false);
  check('re-registering the same .pdb keeps post-install edits',
    db2.records.length === 2 && recText(palm2, db2, 0) === 'New-one',
    'first=' + recText(palm2, db2, 0));

  // An explicit install of the very same file overwrites again.
  check('installPdbDb exists', typeof palm2.installPdbDb === 'function');
  if (typeof palm2.installPdbDb === 'function') {
    const db3 = palm2.installPdbDb(parseDbImage(pdbV1));
    check('explicit install of the same .pdb overwrites edits',
      db3.records.length === 2 && recText(palm2, db3, 0) === 'new-one',
      'first=' + recText(palm2, db3, 0));
  }

  // A different .pdb with the same name replaces via registration.
  const pdbV2 = makePdb('AddressDB', 'DATA', 'addr',
    [bytes('v2-record')], bytes('V2-APPINFO'), null);
  const db4 = palm2.registerInstalledDb(parseDbImage(pdbV2), false);
  check('a different same-name .pdb replaces via registration',
    db4.records.length === 1 && recText(palm2, db4, 0) === 'v2-record' &&
    chunkText(palm2, db4.appInfoCell) === 'V2-APPINFO' &&
    !db4.sortInfoCell,
    'records=' + db4.records.length + ' first=' + recText(palm2, db4, 0));
}

// ---- no existing database: old file-backed behaviour kept ----
{
  const cpu3 = new CPU68K();
  const palm3 = new PalmOS(cpu3);
  const doc = makePdb('SomeDoc', 'TEXt', 'REAd', [bytes('doc-data')],
    null, null);
  const dbDoc = palm3.registerInstalledDb(parseDbImage(doc), false);
  check('fresh .pdb registers file-backed with its records',
    dbDoc.fileBacked === true && dbDoc.records.length === 1 &&
    recText(palm3, dbDoc, 0) === 'doc-data');
  const snap3 = palm3.exportDataDbs();
  check('file-backed .pdb stays out of the snapshot',
    !snap3.dbs.some(d => d.name === 'SomeDoc'));
}

// ---- preferences databases are not clobbered ----
{
  const cpu4 = new CPU68K();
  const palm4 = new PalmOS(cpu4);
  palm4._ensurePrefsDbs();
  const before = palm4.databases.find(d => d.name === 'Saved Preferences');
  const evil = makePdb('Saved Preferences', 'DATA', 'addr',
    [bytes('evil')], null, null);
  const after = palm4.registerInstalledDb(parseDbImage(evil), false);
  check('.pdb does not clobber the Saved Preferences database',
    after === before && after._prefsDb === true &&
    after.records.length === 0 && !after._installedManaged);
}

// ---- template wiring: install applies to the live instance ----
{
  const template = fs.readFileSync(
    path.join(__dirname, '..', 'template.html'), 'utf8');
  check('template applies a data-database install immediately',
    template.includes('palm.installPdbDb(parseDbImage(bytes))'));
}

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
