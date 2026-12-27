'use strict';
/*
 * ToDo 347: persistence asymmetry.
 *
 * State that used to vanish across a page reload while
 * everything around it persisted:
 *   1. Unsaved Preferences -- decided to KEEP persisting them
 *      exactly as before; pinned here so the asymmetry work
 *      does not "fix" them away.
 *   2. The alarm table / display queue / notification enable
 *      state -- resident across app switches, now also in the
 *      exportDataDbs snapshot (procedure alarms excluded: their
 *      dbID is a code pointer). Import stashes them pending and
 *      the owner database's registration applies them.
 *   3. Edits to an installed .pdb -- exportInstalledFileImages
 *      hands the host the current image (file-backed and
 *      .pdb-overwritten runtime databases alike) so template.html
 *      can write it back to the stored file, matched by the
 *      installed name after an in-device rename.
 *   4. Edits to a .prc-backed database -- a snapshot overlay
 *      (runtime resources, removed image resources, edited
 *      resource copies, hdrAttrs, AppInfo/sortInfo) bound to the
 *      exact imageKey; a different image or a builtin owner
 *      discards it, and re-registration does not apply it twice.
 *   5. Backup slots gain sysprefs/depth fields (template.html
 *      wiring pinned by source checks; the page tests run
 *      against the built index.html, so they cannot see this
 *      until the next build).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { parseDbImage } = require('../prcloader.js');
const { wrapPrc } = require('../testapp/make-prc.js');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const bytes = (s) => Uint8Array.from([...s].map(c => c.charCodeAt(0)));
const b64 = (b) => Buffer.from(b).toString('base64');
const viaStorage = (snap) => JSON.parse(JSON.stringify(snap));

const SCR = 0x60000;
function call(palm, trap, setup) {
  const cpu = palm.cpu;
  cpu.a[7] = SCR;
  for (let i = 0; i < 64; i++) cpu.w8(SCR + i, 0);
  if (setup) setup(cpu);
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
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
function makeOwnerPrc(tstr1000) {
  return wrapPrc('AlarmOwner', 'ALOW', [
    { type: 'code', id: 0, data: new Uint8Array(16) },
    { type: 'code', id: 1, data: Uint8Array.from([0x4E, 0x75]) },
    { type: 'tSTR', id: 1000, data: bytes(tstr1000 || 'hello') },
    { type: 'tSTR', id: 1001, data: bytes('remove-me') },
  ]);
}
// Fresh parse per registration: parseDbImage caches by byte-array
// identity, and DmRemoveResource splices the parsed resource
// list, so reusing one array would mask a missing overlay replay.
const freshParse = (b) => parseDbImage(b.slice());

// ---------- 1. Unsaved Preferences keep persisting (pin) ----------
{
  const palm = new PalmOS(new CPU68K());
  const setPref = (saved, text, version) => call(palm, 0xA2D4, (cpu) => {
    cpu.w32(SCR, palm._fourcc('TEST'));
    cpu.w16(SCR + 4, 7);
    cpu.w16(SCR + 6, version);
    cpu.w32(SCR + 8, SCR + 64);
    cpu.w16(SCR + 12, text.length);
    cpu.w8(SCR + 14, saved ? 1 : 0); // Boolean: high byte of the slot
    for (let i = 0; i < text.length; i++)
      cpu.w8(SCR + 64 + i, text.charCodeAt(i));
  });
  setPref(false, 'unsaved-value', 3);
  setPref(true, 'saved-value', 4);
  const snap = viaStorage(palm.exportDataDbs());
  const keys = Object.keys(snap.prefs);
  check('unsaved prefs are in the snapshot under the /u key',
    keys.some(k => k.endsWith('/u')) && keys.some(k => k.endsWith('/s')),
    keys.join(','));
  const palm2 = new PalmOS(new CPU68K());
  palm2.importDataDbs(snap);
  const getPref = (saved) => {
    const version = call(palm2, 0xA2D3, (cpu) => {
      cpu.w32(SCR, palm2._fourcc('TEST'));
      cpu.w16(SCR + 4, 7);
      cpu.w32(SCR + 6, SCR + 64);
      cpu.w32(SCR + 10, SCR + 128);
      cpu.w16(SCR + 128, 64);
      cpu.w8(SCR + 14, saved ? 1 : 0);
    });
    let s = '';
    const n = palm2.cpu.r16(SCR + 128);
    for (let i = 0; i < n; i++)
      s += String.fromCharCode(palm2.cpu.r8(SCR + 64 + i));
    return { version, s };
  };
  check('unsaved prefs survive the reload, distinct from saved',
    JSON.stringify(getPref(false)) ===
      JSON.stringify({ version: 3, s: 'unsaved-value' }) &&
    JSON.stringify(getPref(true)) ===
      JSON.stringify({ version: 4, s: 'saved-value' }),
    JSON.stringify([getPref(false), getPref(true)]));
}

// ---------- 2. Alarm table / display queue persistence ----------
function setAlarm(palm, cardNo, dbID, ref, secs) {
  return call(palm, 0xA238, (cpu) => {
    cpu.w16(SCR, cardNo);
    cpu.w32(SCR + 2, dbID);
    cpu.w32(SCR + 6, ref);
    cpu.w32(SCR + 10, secs);
    cpu.w16(SCR + 14, 0);
  });
}
{
  const palm = new PalmOS(new CPU68K());
  const owner = palm.registerInstalledDb(freshParse(makeOwnerPrc()), false);
  let rev = palm._dataRev;
  setAlarm(palm, 0, owner.localId, 42, 3900000000);
  check('AlmSetAlarm bumps the data revision', palm._dataRev > rev);
  setAlarm(palm, 0x8000, 0x100000, 99, 3900000000); // procedure alarm
  const entry = [...palm.alarms.values()].find(a => a.ref === 42);
  palm._alarmQueueDisplay({ ...entry, ref: 43, secs: 3899999900 });
  rev = palm._dataRev;
  call(palm, 0xA23B, (cpu) => cpu.w16(SCR, 0)); // disable notifications
  check('AlmEnableNotification bumps the data revision',
    palm._dataRev > rev);
  const snap = viaStorage(palm.exportDataDbs());
  check('snapshot carries the app alarm, not the procedure alarm',
    snap.alarms.length === 1 && snap.alarms[0].ref === 42 &&
    snap.alarms[0].dbName === 'AlarmOwner' &&
    snap.alarms[0].dbType === 'appl' &&
    snap.alarms[0].dbCreator === 'ALOW',
    JSON.stringify(snap.alarms));
  check('snapshot carries the display queue and enable state',
    snap.alarmDisplayQueue.length === 1 &&
    snap.alarmDisplayQueue[0].ref === 43 &&
    snap.alarmNotificationsEnabled === false &&
    snap.alarmSeq >= 2,
    JSON.stringify(snap.alarmDisplayQueue));

  const palm2 = new PalmOS(new CPU68K());
  palm2.importDataDbs(snap);
  check('alarms wait pending until the owner registers',
    palm2.alarms.size === 0 &&
    palm2._alarmNotificationsEnabled === false);
  check('pending alarms re-export instead of vanishing',
    palm2.exportDataDbs().alarms.length === 1 &&
    palm2.exportDataDbs().alarmDisplayQueue.length === 1);
  const owner2 = palm2.registerInstalledDb(
    freshParse(makeOwnerPrc()), false);
  const restored = [...palm2.alarms.values()];
  check('owner registration applies the pending alarm',
    restored.length === 1 && restored[0].ref === 42 &&
    restored[0].secs === 3900000000 &&
    restored[0].dbID === (owner2.localId >>> 0) &&
    palm2._alarmDisplayQueue.length === 1 &&
    palm2._alarmDisplayQueue[0].ref === 43,
    JSON.stringify(restored));

  rev = palm2._dataRev;
  setAlarm(palm2, 0, owner2.localId, 0, 0); // cancel
  check('cancelling an alarm bumps the revision and the snapshot',
    palm2._dataRev > rev && palm2.alarms.size === 0 &&
    palm2.exportDataDbs().alarms.length === 0);
  rev = palm2._dataRev;
  call(palm2, 0xA236, () => {}); // AlmCancelAll
  check('AlmCancelAll clears the queue and bumps the revision',
    palm2._dataRev > rev && palm2._alarmDisplayQueue.length === 0 &&
    palm2.exportDataDbs().alarmDisplayQueue.length === 0);
}
{
  // A fired (here: dropped, owner has no code 1) alarm leaves
  // the table and bumps the revision, so the next save cannot
  // resurrect it after a reload.
  const palm = new PalmOS(new CPU68K());
  const owner = palm.registerInstalledDb(freshParse(wrapPrc(
    'NoCode', 'NOCO', [{ type: 'tSTR', id: 1000, data: bytes('x') }])),
    false);
  setAlarm(palm, 0, owner.localId, 7, 3899999900);
  const rev = palm._dataRev;
  palm._fireDueAlarms(3900000000);
  check('firing removes the alarm and bumps the revision',
    palm.alarms.size === 0 && palm._dataRev > rev);
}
{
  // Old snapshot without the new fields imports as before.
  const palm = new PalmOS(new CPU68K());
  palm.importDataDbs({ v: 1, dbs: [], prefs: {} });
  check('old snapshot without alarm/overlay fields imports cleanly',
    palm.alarms.size === 0 && palm._alarmNotificationsEnabled === true &&
    palm.exportDataDbs().overlays.length === 0);
}

// ---------- 3. Installed .pdb edits write back to the file ----------
function makePdb(name, type, creator, records, appInfo) {
  const header = 78, entry = 8;
  const dirEnd = header + entry * records.length;
  const appOff = appInfo ? dirEnd : 0;
  const dataOff = dirEnd + (appInfo ? appInfo.length : 0);
  let total = dataOff;
  for (const r of records) total += r.length;
  const b = new Uint8Array(total);
  for (let i = 0; i < name.length && i < 31; i++) b[i] = name.charCodeAt(i);
  b[0x23] = 1;
  const put32 = (off, v) => {
    b[off] = (v >>> 24) & 0xFF; b[off + 1] = (v >>> 16) & 0xFF;
    b[off + 2] = (v >>> 8) & 0xFF; b[off + 3] = v & 0xFF;
  };
  const put4 = (off, s) => {
    for (let i = 0; i < 4; i++) b[off + i] = s.charCodeAt(i);
  };
  put32(52, appOff);
  put4(0x3C, type); put4(0x40, creator);
  b[0x4C] = (records.length >> 8) & 0xFF;
  b[0x4D] = records.length & 0xFF;
  if (appInfo) b.set(appInfo, appOff);
  let off = dataOff;
  records.forEach((r, i) => {
    const e = header + i * entry;
    put32(e, off);
    b[e + 4] = 0x40;
    b[e + 7] = i + 1;
    b.set(r, off);
    off += r.length;
  });
  return b;
}
{
  const palm = new PalmOS(new CPU68K());
  const pdb = makePdb('DocDB', 'TEXt', 'REAd',
    [bytes('record-one'), bytes('record-two')], bytes('APPINFO!'));
  const db = palm.registerInstalledDb(freshParse(pdb), false);
  check('fresh .pdb registers file-backed', db.fileBacked === true);
  let images = palm.exportInstalledFileImages();
  check('unedited installed file needs no write-back',
    images.length === 1 && images[0].bytes === null &&
    images[0].imageKey === images[0].prevImageKey &&
    images[0].installedName === 'DocDB',
    JSON.stringify(images.map(i => [i.name, i.imageKey, i.prevImageKey])));

  // Edit a record and rename the database in-device.
  const blk = palm.heap.blockForCell(db.records[0].cell);
  palm.cpu.w8(blk.addr, 'R'.charCodeAt(0));
  call(palm, 0xA047, (cpu) => { // DmSetDatabaseInfo rename
    cpu.w32(SCR + 2, db.localId);
    cpu.w32(SCR + 6, SCR + 64);
    const name = 'DocDB2';
    for (let i = 0; i < name.length; i++)
      cpu.w8(SCR + 64 + i, name.charCodeAt(i));
    cpu.w8(SCR + 64 + name.length, 0);
  });
  palm.noteDataChange();
  images = palm.exportInstalledFileImages();
  const img = images[0];
  check('edited .pdb exports a changed image under the installed name',
    !!img && !!img.bytes && img.name === 'DocDB2' &&
    img.installedName === 'DocDB' &&
    img.imageKey !== img.prevImageKey,
    JSON.stringify(img && [img.name, img.installedName]));
  const parsed = parseDbImage(img.bytes.slice());
  check('written-back image carries the edit and the rename',
    parsed.name === 'DocDB2' && parsed.records.length === 2 &&
    Buffer.from(parsed.records[0].data).toString() === 'Record-one' &&
    Buffer.from(parsed.appInfo).toString() === 'APPINFO!',
    parsed.name + ' ' +
      Buffer.from(parsed.records[0].data).toString());
  // Template sync acknowledgement: re-point the record at the
  // synced fingerprint/name; the next export is a no-op.
  db._imageKey = img.imageKey;
  db._installedName = img.name;
  db._installedCreator = img.creator;
  check('after sync acknowledgement the image is unchanged',
    palm.exportInstalledFileImages()[0].bytes === null);
  // And the synced file registers as the edited database.
  const palm2 = new PalmOS(new CPU68K());
  const db2 = palm2.registerInstalledDb(freshParse(img.bytes), false);
  check('synced file re-registers with the edits',
    db2.name === 'DocDB2' &&
    chunkText(palm2, db2.records[0].cell) === 'Record-one');
}
{
  // Runtime database overwritten by an installed .pdb
  // (fileBacked false, snapshot-persisted) is still file-backed
  // for write-back purposes.
  const palm = new PalmOS(new CPU68K());
  palm.importDataDbs({ v: 1, prefs: {}, dbs: [{
    name: 'AddressDB', type: 'DATA', creator: 'addr',
    resourceDb: false, appInfo: null, sortInfo: null,
    records: [{ attr: 0x40, uniqueID: 1, data: b64(bytes('old-record')) }],
  }] });
  const pdb = makePdb('AddressDB', 'DATA', 'addr',
    [bytes('new-record')], null);
  const db = palm.registerInstalledDb(freshParse(pdb), false);
  check('.pdb-overwritten runtime DB stays snapshot-persisted',
    db.fileBacked === false && !!db._imageKey);
  const blk = palm.heap.blockForCell(db.records[0].cell);
  palm.cpu.w8(blk.addr, 'N'.charCodeAt(0));
  palm.noteDataChange();
  const images = palm.exportInstalledFileImages();
  check('overwritten runtime DB exports its file image too',
    images.length === 1 && !!images[0].bytes &&
    images[0].installedName === 'AddressDB' &&
    Buffer.from(parseDbImage(images[0].bytes.slice())
      .records[0].data).toString() === 'New-record',
    JSON.stringify(images.map(i => i.name)));
}

// ---------- 4. .prc-backed database overlay ----------
function mutateOwner(palm, db) {
  const ref = palm._openDb(db);
  // Runtime-created resource.
  const cell = call(palm, 0xA06C, (cpu) => { // DmNewResource
    cpu.w32(SCR, ref);
    cpu.w32(SCR + 4, palm._fourcc('XTRA'));
    cpu.w16(SCR + 8, 2000);
    cpu.w32(SCR + 10, 8);
  });
  const blk = palm.heap.blockForCell(cell);
  const data = 'runtime!';
  for (let i = 0; i < data.length; i++)
    palm.cpu.w8(blk.addr + i, data.charCodeAt(i));
  palm.noteDataChange();
  // Remove an image resource (index 3: code0, code1, tSTR1000,
  // tSTR1001; the runtime resource appends after them).
  const err = call(palm, 0xA06D, (cpu) => { // DmRemoveResource
    cpu.w32(SCR, ref);
    cpu.w16(SCR + 4, 3);
  });
  // Edit a resource copy in place, growing it.
  const resCell = call(palm, 0xA05F, (cpu) => { // DmGetResource
    cpu.w32(SCR, palm._fourcc('tSTR'));
    cpu.w16(SCR + 4, 1000);
  });
  call(palm, 0xA062, (cpu) => { // DmResizeResource
    cpu.w32(SCR, resCell);
    cpu.w32(SCR + 4, 11);
  });
  const resBlk = palm.heap.blockForCell(resCell);
  const text = 'hello world';
  for (let i = 0; i < text.length; i++)
    palm.cpu.w8(resBlk.addr + i, text.charCodeAt(i));
  palm.noteDataChange();
  // Header attributes + AppInfo/sortInfo.
  const mkChunk = (s) => {
    const hb = palm._newHandleBlock(s.length, true);
    for (let i = 0; i < s.length; i++)
      palm.cpu.w8(hb.addr + i, s.charCodeAt(i));
    return hb.cell;
  };
  const aiCell = mkChunk('APPINFO!');
  const siCell = mkChunk('SORTINFO');
  call(palm, 0xA047, (cpu) => { // DmSetDatabaseInfo
    cpu.w32(SCR + 2, db.localId);
    cpu.w32(SCR + 10, SCR + 64);
    cpu.w16(SCR + 64, 0x0009); // resDB | backup
    cpu.w32(SCR + 34, SCR + 66);
    cpu.w32(SCR + 66, aiCell);
    cpu.w32(SCR + 38, SCR + 70);
    cpu.w32(SCR + 70, siCell);
  });
  return { ref, err };
}
{
  const palm = new PalmOS(new CPU68K());
  const db = palm.registerInstalledDb(freshParse(makeOwnerPrc()), false);
  const { err } = mutateOwner(palm, db);
  check('DmRemoveResource on the image resource succeeds', err === 0);
  const snap = viaStorage(palm.exportDataDbs());
  check('snapshot carries one overlay for the edited .prc DB',
    snap.overlays.length === 1 &&
    snap.overlays[0].name === 'AlarmOwner' &&
    snap.overlays[0].runtimeRes.length === 1 &&
    snap.overlays[0].removedRes.length === 1 &&
    snap.overlays[0].removedRes[0].id === 1001 &&
    snap.overlays[0].resCache.length === 1 &&
    snap.overlays[0].hdrAttrs === 0x0009 &&
    !!snap.overlays[0].appInfo && !!snap.overlays[0].sortInfo &&
    !!snap.overlays[0].imageKey,
    JSON.stringify(snap.overlays));

  const palm2 = new PalmOS(new CPU68K());
  palm2.importDataDbs(snap);
  check('overlay waits pending until the owner registers',
    palm2._pendingOverlays.length === 1);
  const db2 = palm2.registerInstalledDb(freshParse(makeOwnerPrc()), false);
  const rt = (db2.runtimeRes || []).find(r => r.type === 'XTRA');
  check('overlay runtime resource is restored',
    !!rt && chunkText(palm2, rt.cell) === 'runtime!');
  check('overlay removed resource stays removed',
    !db2.prc.find('tSTR', 1001) &&
    !db2.resources.some(r => r.type === 'tSTR' && r.id === 1001));
  const ref2 = palm2._openDb(db2);
  const resCell2 = call(palm2, 0xA05F, (cpu) => {
    cpu.w32(SCR, palm2._fourcc('tSTR'));
    cpu.w16(SCR + 4, 1000);
  });
  check('overlay edited resource copy is restored',
    chunkText(palm2, resCell2) === 'hello world',
    chunkText(palm2, resCell2));
  check('overlay hdrAttrs/AppInfo/sortInfo are restored',
    db2.hdrAttrs === 0x0009 &&
    chunkText(palm2, db2.appInfoCell) === 'APPINFO!' &&
    chunkText(palm2, db2.sortInfoCell) === 'SORTINFO');
  check('restored overlay re-exports (round-trip stable)',
    palm2.exportDataDbs().overlays.length === 1);
  // Re-registration with a fresh parse of the same image must
  // neither duplicate the runtime resource nor resurrect the
  // removed one, and must keep the header attributes.
  const db2b = palm2.registerInstalledDb(freshParse(makeOwnerPrc()), false);
  check('re-registration does not apply the overlay twice',
    db2b === db2 && db2.runtimeRes.length === 1 &&
    !db2.prc.find('tSTR', 1001) && db2.hdrAttrs === 0x0009 &&
    chunkText(palm2, db2.appInfoCell) === 'APPINFO!');

  // A persistent app switch (resetAppSession) evicts pristine
  // resource copies, but an edited copy is overlay content and
  // must survive, or the next snapshot export would lose it.
  const reset = palm2.resetAppSession();
  check('edited resource copy survives a session reset',
    reset.ok &&
    chunkText(palm2, db2.resCache.get('tSTR/1000')) === 'hello world' &&
    palm2.exportDataDbs().overlays[0].resCache.length === 1,
    JSON.stringify(reset.reasons));

  // A different image with the same identity discards the overlay.
  const palm3 = new PalmOS(new CPU68K());
  palm3.importDataDbs(viaStorage(snap));
  const db3 = palm3.registerInstalledDb(
    freshParse(makeOwnerPrc('changed!')), false);
  check('imageKey mismatch discards the overlay',
    palm3._pendingOverlays.length === 0 &&
    !(db3.runtimeRes || []).length &&
    !!db3.prc.find('tSTR', 1001) && db3.hdrAttrs === 1 &&
    palm3.exportDataDbs().overlays.length === 0);
}
{
  // Builtin databases take no overlay, in either direction.
  const palm = new PalmOS(new CPU68K());
  const db = palm.registerInstalledDb(freshParse(makeOwnerPrc()), true);
  mutateOwner(palm, db);
  check('builtin DB exports no overlay',
    palm.exportDataDbs().overlays.length === 0);

  const palmA = new PalmOS(new CPU68K());
  const dbA = palmA.registerInstalledDb(freshParse(makeOwnerPrc()), false);
  mutateOwner(palmA, dbA);
  const snap = viaStorage(palmA.exportDataDbs());
  const palmB = new PalmOS(new CPU68K());
  palmB.importDataDbs(snap);
  const dbB = palmB.registerInstalledDb(freshParse(makeOwnerPrc()), true);
  check('pending overlay is discarded for a builtin owner',
    palmB._pendingOverlays.length === 0 &&
    !(dbB.runtimeRes || []).length && !!dbB.prc.find('tSTR', 1001));
}

// ---------- 5. template.html wiring ----------
{
  const template = fs.readFileSync(
    path.join(__dirname, '..', 'template.html'), 'utf8');
  check('template syncs installed files before snapshot saves',
    template.includes('function syncInstalledFiles()') &&
    (template.match(/syncInstalledFiles\(\); saveDbs\(\)/g) || [])
      .length >= 3);
  check('template backup slot carries sysprefs and depth',
    template.includes('sysprefs: bkRaw(LS_SYSPREFS_KEY)') &&
    template.includes('depth: bkRaw(LS_DEPTH_KEY)'));
  check('template restore leaves old-slot sysprefs/depth untouched',
    template.includes("hasOwnProperty.call(rec, 'sysprefs')") &&
    template.includes("hasOwnProperty.call(rec, 'depth')"));
  check('template freezes sysprefs saving during a restore',
    template.includes('if (wipePending || restorePending) return;'));
  // Internal 319 Export flush fix: only the installed-file sync
  // runs at export, and only when the stored snapshot is intact
  // (raw-bytes / read-only contract for corrupt storage).
  check('template export flushes first but cannot be stopped by it',
    template.includes('if (intact) syncInstalledFiles();'));
  check('template backup flushes sysprefs before reading the slot',
    /syncInstalledFiles\(\);\s*\n\s*saveDbs\(\);\s*\n\s*saveSysPrefs\(\);/
      .test(template));
}

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
