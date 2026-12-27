'use strict';
/*
 * Plan C stage 5 (ToDo 168): live resetAppSession() app switch.
 * PalmOS and CPU/RAM persist across a normal switch; only the
 * app session ends. Pinned here:
 *   - shadow comparison of the outgoing plan against the same
 *     instance after reset + next launch: no resident-omission,
 *     no session-leak, no expected-recreate (LocalIDs persist)
 *   - session chunks/refs/forms/windows/modal/drawing/display/
 *     diagnostic state clears; resident trap patch (ToDo 218), feature,
 *     clipboard, notification, alarm, deferred notification,
 *     held hard key and carried open resource DB keep; the UI
 *     color table reloads to the defaults (ToDo 263)
 *   - a carried open resource DB opened by the session converts
 *     to exactly one resident ref behind the next app
 *   - resident-owned UI chunks (DA form) are torn down, while
 *     DB-attached chunks and valid _savedA5/resCache keep;
 *     a non-resident DB's resource copies evict at exit (ToDo 186)
 *   - fallback blockers (modal, untracked ref, callback,
 *     parked callback, image replacement / installed removal
 *     while resident-open) refuse without mutating
 *   - same-identity PRC/PDB image replacement syncs when closed
 *   - template.html wires normal switches to the persistent
 *     path and keeps reset/restore/wipe on recreation
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp, parsePrc, parseDbImage, registerDeviceDatabases } =
  require('../prcloader.js');

const ROOT = path.join(__dirname, '..');
const SYS = fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'));
const MEMO = fs.readFileSync(path.join(ROOT, 'bundleApp/MemoPad.prc'));
const TODO = fs.readFileSync(path.join(ROOT, 'bundleApp/ToDo.prc'));
const DA = fs.readFileSync(path.join(ROOT, 'bundleApp/DALauncher.prc'));
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const OPTS = {
  systemBytes: SYS, installedApps: [MEMO, TODO, DA],
  embeddedApps: [MEMO, TODO],
};
const SCR = 0x60000;
function call(palm, trap, setup) {
  const cpu = palm.cpu;
  cpu.a[7] = SCR;
  for (let i = 0; i < 32; i++) cpu.w8(SCR + i, 0);
  if (setup) setup(cpu);
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}
const vruns = new WeakMap();
function run(cpu, palm, n) {
  let r = vruns.get(palm);
  if (!r) { r = virtualRun(cpu, palm, { base: 0 }); vruns.set(palm, r); }
  r(n);
}
function makePdb(name, records) {
  const header = 78, entry = 8;
  const dataOff = header + entry * records.length;
  let total = dataOff;
  for (const r of records) total += r.length;
  const b = new Uint8Array(total);
  for (let i = 0; i < name.length && i < 31; i++)
    b[i] = name.charCodeAt(i);
  b[0x22] = 0; b[0x23] = 1; // version
  const put4 = (off, s) => {
    for (let i = 0; i < 4; i++) b[off + i] = s.charCodeAt(i);
  };
  put4(0x3C, 'DATA'); put4(0x40, 'test');
  b[0x4C] = (records.length >> 8) & 0xFF;
  b[0x4D] = records.length & 0xFF;
  let off = dataOff;
  records.forEach((r, i) => {
    const e = header + i * entry;
    b[e] = (off >>> 24) & 0xFF; b[e + 1] = (off >>> 16) & 0xFF;
    b[e + 2] = (off >>> 8) & 0xFF; b[e + 3] = off & 0xFF;
    b[e + 4] = 0x40; // dirty
    b[e + 7] = i + 1; // uniqueID
    b.set(r, off);
    off += r.length;
  });
  return b;
}

// ---- outgoing Memo session with resident + session state ----
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.importFeatures({
  values: [{ key: '1234/1', value: 0xABCD }], deleted: [],
  ptrs: [{ key: '1234/7', size: 4, bytes: [9, 8, 7, 6] }],
});
launchApp(cpu, palm, MEMO, OPTS);
run(cpu, palm, 12000000);
check('Memo session is up before the switch',
  !!palm.activeForm && palm.sessionId === 1 && !cpu.error,
  'form=' + (palm.activeForm && palm.activeForm.id) +
  ' err=' + cpu.error);
const memoDb = palm.appDb;
const daDb = palm.databases.find(d => d.name === 'DA Launcher');
const memoLocalId = memoDb.localId;
const daLocalId = daDb.localId;

palm.clipboard = new Map([[0, [104, 105]]]);
palm.pendingNotifications =
  [{ type: 0x74657374, bytes: new Uint8Array(4) }];
palm.uiColorTable[22] = [12, 34, 56];
palm.notifyRegs.push({
  cardNo: 0, dbID: daDb.localId >>> 0, type: 0x6D636262, cb: 0,
  prio: 0, userData: 0,
  dbName: daDb.name, dbType: daDb.type, dbCreator: daDb.creator,
});
palm.alarms = new Map();
palm.alarms.set('0/' + (daDb.localId >>> 0), {
  ref: 7, secs: 3900000000, // future: delivery must not consume it cardNo: 0, dbID: daDb.localId >>> 0,
  dbName: daDb.name, dbType: daDb.type, dbCreator: daDb.creator,
});

// Carried open resource DB: opened twice by the session, the
// way DA Launcher leaves its Temp DB open. Reset must convert
// it to exactly one resident ref.
const daRef1 = call(palm, 0xA075, (c) => { // DmOpenDatabaseByTypeCreator
  c.w32(SCR, daDb.type); c.w32(SCR + 4, daDb.creator); c.w16(SCR + 8, 1);
});
const daRef2 = palm._openDb(daDb, { provenance: 'dm-open-ref' });
check('carried DB starts with two session refs',
  daRef1 !== 0 && daRef2 !== 0 && daDb.openCount === 2 &&
  palm.openDbOwners.get(daRef1).ownerKind === 'session',
  'refs=' + daRef1 + ',' + daRef2 + ' openCount=' + daDb.openCount);

// Session data DB with a storage record, a DB-attached session
// chunk, and a session open ref.
const dataDb = palm._createDb('LiveSwitchDB', 0x74657374, 0x44415441, false);
const recBlock = palm._newHandleBlock(16, true, palm._storageTags(dataDb));
dataDb.records.push({ cell: recBlock.cell, uniqueID: 1, attr: 0x60 });
const attached = palm._newHandleBlock(16); // session chunk
dataDb.records.push({ cell: attached.cell, uniqueID: 2, attr: 0x20 });
const dataRef = palm._openDb(dataDb, { provenance: 'dm-open-ref' });

// Valid resident _savedA5 (A5 inside its globals chunk) and a
// valid storage resCache copy keep; invalid ones clear.
const globals = palm.heap.alloc(64, {
  ownerKind: 'resident', ownerDb: palm._dbIdentity(daDb),
  provenance: 'resident-globals',
});
daDb._savedA5 = globals + 32;
const resCopy = palm._newHandleBlock(24, true,
  palm._storageTags(daDb, 'resource-copy'));
daDb.resCache.set('tFRM/1200', resCopy.cell);
palm._resCells.add(resCopy.cell);
const badCache = palm._newHandleBlock(24); // session copy: invalid
memoDb.resCache.set('tFRM/1000', badCache.cell);
palm._resCells.add(badCache.cell);
// Valid storage resource copy of the outgoing (non-resident)
// app: evicted at exit so visited apps' copies do not eat the
// dynamic heap forever (ToDo 186).
const memoResCopy = palm._newHandleBlock(4096, true,
  palm._storageTags(memoDb, 'resource-copy'));
memoDb.resCache.set('code/2', memoResCopy.cell);
palm._resCells.add(memoResCopy.cell);
const badGlobals = palm.heap.alloc(32); // session chunk
memoDb._savedA5 = badGlobals + 16;

// Resident-owned UI chunks: a DA form built by resident code.
const residentTags = {
  ownerKind: 'resident', ownerDb: palm._dbIdentity(daDb),
  provenance: 'resident-ui',
};
const daFormPtr = palm.heap.alloc(64, residentTags);
const daObjPtr = palm.heap.alloc(64, residentTags);
const daTextPtr = palm.heap.alloc(16, residentTags);
const daField = palm._newHandleBlock(16, false, residentTags);
const daForm = {
  id: 1999, ptr: daFormPtr, bounds: { x: 0, y: 0, w: 160, h: 160 },
  objects: [{
    id: 1, type: 0, ptr: daObjPtr, textPtr: daTextPtr,
    fieldHandle: daField.cell, bounds: { x: 0, y: 0, w: 10, h: 10 },
  }],
  handler: 0, drawn: false, ownerDb: daDb,
};
palm.forms.set(palm._formKey(daForm.ownerDb, daForm.id), daForm);
palm.formsByPtr.set(daFormPtr, daForm);
palm.objByPtr.set(daObjPtr, daForm.objects[0]);

// Session state that must clear.
const sessionChunk = palm.heap.alloc(64);
const pbp = palm.materializeLaunchCmdPBP({
  cmd: 0, cmdPBPBytes: [1, 2, 3, 4], goToDb: null,
});
palm.eventQueue.push(new Uint8Array(16));
palm._trapOverrides.set(0xA000, resCopy.addr);
palm._trapPatchOwners.set(0xA000, {
  ownerDb: palm._dbIdentity(daDb), installerDb: palm._dbIdentity(memoDb),
  sessionId: palm.sessionId, proc: resCopy.addr, originalProc: resCopy.addr,
  source: { kind: 'resource', resType: 'tFRM', resId: 1200,
            offset: 0, chunkAddr: resCopy.addr, cell: resCopy.cell, size: 24 },
  a5: 0,
});
palm._setScreenMode(4, false);
palm._sysPalettes[4] = [[1, 2, 3]];
palm.callCounts.set(0xA000, 5);
palm.trapLog.push({ trap: 0xA000, name: 'MemInit' });
palm._heapFullLogged = true;
palm.homeDown = true;
palm.setKeyState(0x0204, true); // physically held Hard1
palm.queueKey(0x0205);          // synthetic Hard2 pulse
const enumRef = palm._enumRefForDb(daDb);
const planBefore = palm.planResetAppSession();
const resetOpts = {
  installedPrCs: OPTS.installedApps.map(b => parseDbImage(new Uint8Array(b))),
  nextPrc: parsePrc(new Uint8Array(TODO)),
  systemPrc: parsePrc(new Uint8Array(SYS)),
};
check('live switch is not blocked',
  palm.canResetAppSession(resetOpts).ok,
  JSON.stringify(palm.resetBlockers(resetOpts)));

// ---- the live switch: reset + register + begin, same instance ----
const reset = palm.resetAppSession(resetOpts);
check('resetAppSession succeeds on the persistent instance',
  reset.ok === true, JSON.stringify(reset.reasons));
check('session fields return to defaults',
  palm.sessionId === 0 && palm.forms.size === 0 &&
  palm.windows.size === 0 && palm.eventQueue.length === 0 &&
  palm.activeForm === null && palm.appDb === null &&
  palm.screenDepth === 8 && palm.screenColor === true &&
  Object.keys(palm._sysPalettes).length === 0 &&
  palm.callCounts.size === 0 && palm.trapLog.length === 0 &&
  palm._heapFullLogged === false && palm.homeDown === false);
check('trap patch stays resident across the switch (ToDo 218)',
  palm._trapOverrides.get(0xA000) === resCopy.addr &&
  palm._trapPatchOwners.get(0xA000).ownerDb.name === 'DA Launcher');
check('session and launch-bound chunks freed, resident kept',
  palm.heap.tagsOf(sessionChunk) === null &&
  palm.heap.tagsOf(pbp) === null &&
  palm.heap.tagsOf(badCache.addr) === null &&
  palm.heap.tagsOf(globals) !== null &&
  palm.heap.tagsOf(resCopy.addr) !== null);
check('resident UI chunks torn down with the session',
  palm.heap.tagsOf(daFormPtr) === null &&
  palm.heap.tagsOf(daObjPtr) === null &&
  palm.heap.tagsOf(daTextPtr) === null &&
  palm.heap.tagsOf(daField.addr) === null);
check('DB-attached session chunk retagged storage and kept',
  palm.heap.tagsOf(attached.addr).ownerKind === 'storage' &&
  palm.heap.tagsOf(recBlock.addr).ownerKind === 'storage' &&
  dataDb.records[0].attr === 0x40 && // busy bit cleared, dirty kept
  dataDb.records[1].attr === 0);
check('invalid _savedA5/resCache clear, valid ones keep',
  memoDb._savedA5 === 0 && !memoDb.resCache.has('tFRM/1000') &&
  daDb._savedA5 === globals + 32 &&
  daDb.resCache.get('tFRM/1200') === resCopy.cell);
check('non-resident resource copies evict at exit (ToDo 186)',
  !memoDb.resCache.has('code/2') &&
  // The freed chunk may be reused at once (the reset's display
  // window lands on it since ToDo 530); eviction is the resCache
  // / resCells removal, not the address staying free.
  (palm.heap.tagsOf(memoResCopy.addr) === null ||
   palm.heap.tagsOf(memoResCopy.addr).provenance === 'display-window') &&
  !palm._resCells.has(memoResCopy.cell));
check('carried DB converted to one resident ref, session refs closed',
  daDb.openCount === 1 && palm.openDbs.has(daRef1) &&
  !palm.openDbs.has(daRef2) && !palm.openDbs.has(dataRef) &&
  palm.openDbOwners.get(daRef1).ownerKind === 'resident' &&
  palm.openDbOwners.get(daRef1).provenance ===
    'carried-open-resource-db' &&
  palm.heap.tagsOf(daRef1).ownerKind === 'resident' &&
  palm.openDbs.has(enumRef) && memoDb.openCount === 0);
check('held hard key carries, pulse clears',
  (palm.keyBits & 0x0008) !== 0 && (palm.keyBits & 0x0010) === 0 &&
  palm.keyBitExpiry.size === 0);

launchApp(cpu, palm, TODO, OPTS);
check('next app begins session 2 on the same instance',
  palm.sessionId === 2 && palm.appDb.name !== memoDb.name &&
  memoDb.localId === memoLocalId && daDb.localId === daLocalId);
const shadow = palm.shadowResetAppSession(palm, planBefore);
check('shadow: no resident-omission / session-leak / recreate',
  shadow.differences.length === 0,
  JSON.stringify(shadow.differences));
const openOrder = [...palm.openDbs.keys()];
check('carried ref sits behind the next app in open order',
  openOrder.indexOf(daRef1) < openOrder.indexOf(palm.appDbRef) &&
  palm._openResChain().includes(daDb),
  openOrder.join(','));
run(cpu, palm, 12000000);
check('next app runs after the live switch',
  !!palm.activeForm && !cpu.error && palm.errorLog.length === 0,
  'form=' + (palm.activeForm && palm.activeForm.id) +
  ' err=' + cpu.error + ' log=' + JSON.stringify(palm.errorLog));
check('resident state survives the live switch',
  palm.features.get('1234/1') === 0xABCD &&
  palm.ftrPtrs.get('1234/7').addr !== 0 &&
  palm.clipboard.get(0).join(',') === '104,105' &&
  palm.notifyRegs.length === 1 && palm.alarms.size === 1 &&
  palm.pendingNotifications.length === 0 && // delivered at EvtGetEvent
  palm.uiColorTable[22].join(',') === '255,255,255' && // ToDo 263: reloaded
  daDb.openCount === 1,
  JSON.stringify({
    feat: palm.features.get('1234/1'),
    clip: palm.clipboard.get(0),
    notify: palm.notifyRegs.length, alarms: palm.alarms.size,
    pending: palm.pendingNotifications.length,
    ui: palm.uiColorTable[22], daOpen: daDb.openCount,
  }));

// Switch back: repeated live switches do not accumulate.
const usedBefore = palm.heap.blocks.filter(b => b.used).length;
cpu.mem.fill(0x5A, 0xF00000, 0xF00000 + 160 * 160); // previous screen
const reset2 = palm.resetAppSession({
  installedPrCs: resetOpts.installedPrCs,
  nextPrc: parsePrc(new Uint8Array(MEMO)),
  systemPrc: resetOpts.systemPrc,
});
check('reset clears the previous screen (ToDo 174)',
  cpu.mem.subarray(0xF00000, 0xF00000 + 160 * 160).every(b => b === 0));
launchApp(cpu, palm, MEMO, OPTS);
run(cpu, palm, 12000000);
check('second live switch back to Memo runs',
  reset2.ok && palm.sessionId === 3 && !!palm.activeForm &&
  !cpu.error && daDb.openCount === 1,
  'session=' + palm.sessionId + ' err=' + cpu.error);
check('heap does not grow across repeated switches',
  palm.heap.blocks.filter(b => b.used).length <= usedBefore + 40,
  usedBefore + ' -> ' + palm.heap.blocks.filter(b => b.used).length);

// ---- fallback blockers refuse without mutating ----
const guardChunk = palm.heap.alloc(32);
palm.alert = { result: null };
let blocked = palm.resetAppSession(resetOpts);
check('modal-active blocks the live reset',
  !blocked.ok && blocked.reasons.includes('modal-active') &&
  palm.heap.tagsOf(guardChunk) !== null && palm.forms.size > 0);
palm.alert = null;
const foreignRef = palm.heap.alloc(16);
palm.openDbs.set(foreignRef, daDb);
blocked = palm.resetAppSession(resetOpts);
check('untracked-open-ref blocks the live reset',
  !blocked.ok && blocked.reasons.includes('untracked-open-ref') &&
  palm.heap.tagsOf(guardChunk) !== null);
palm.openDbs.delete(foreignRef);
palm.heap.free(foreignRef);
palm._cbDepth = 1;
blocked = palm.resetAppSession(resetOpts);
check('callback-active blocks the live reset',
  !blocked.ok && blocked.reasons.includes('callback-active'));
palm._cbDepth = 0;
palm._parkedCbs.push({ depth: 1 });
blocked = palm.resetAppSession(resetOpts);
check('parked-callbacks blocks the live reset',
  !blocked.ok && blocked.reasons.includes('parked-callbacks'));
palm._parkedCbs.length = 0;
palm.heap.free(guardChunk);

// ---- image replacement: blocked while resident-open, syncs closed ----
const daVariant = new Uint8Array(DA);
daVariant[0x23] = (daVariant[0x23] + 1) & 0xFF; // version bump
const daVariantParsed = parseDbImage(daVariant);
check('replacement while carried-open is a blocker',
  palm.resetBlockers({ installedPrCs: [daVariantParsed] })
    .some(r => r.startsWith('db-image-replacement-open:')));
check('installed removal while carried-open is a blocker',
  palm.resetBlockers({ installedPrCs: [] })
    .some(r => r.startsWith('installed-db-removal-deferred:')));
// Close the carried ref; replacement then syncs at registration.
call(palm, 0xA04A, (c) => c.w32(SCR, daRef1)); // DmCloseDatabase
check('carried ref closes cleanly', daDb.openCount === 0);
const daVersionBefore = daDb.version;
palm.registerInstalledDb(daVariantParsed, false);
check('same-identity PRC replacement syncs when closed',
  daDb.version === daVersionBefore + 1 &&
  daDb.resCache.size === 0 && daDb._savedA5 === 0 &&
  palm.heap.tagsOf(globals) === null,
  'version ' + daVersionBefore + ' -> ' + daDb.version);
registerDeviceDatabases(palm, { installedApps: [MEMO, TODO] }, []);
check('installed removal syncs once closed',
  !palm.databases.includes(daDb));

// PDB replacement syncs records when closed.
const pdb1 = makePdb('LiveDoc', [new Uint8Array([1, 2, 3, 4])]);
const pdb2 = makePdb('LiveDoc', [
  new Uint8Array([9, 9, 9, 9, 9]), new Uint8Array([7, 7, 7, 7]),
]);
const pdbDb = palm.registerInstalledDb(parseDbImage(pdb1), false);
check('PDB registers its records',
  pdbDb.records.length === 1 && pdbDb.fileBacked === true);
palm.registerInstalledDb(parseDbImage(pdb2), false);
const pdbRec = palm.heap.blockForCell(pdbDb.records[0].cell);
check('same-identity PDB replacement syncs when closed',
  pdbDb.records.length === 2 && pdbRec &&
  cpu.r8(pdbRec.addr) === 9 && palm.heap.logicalSize(pdbRec) === 5);

// ---- template wiring ----
const template = fs.readFileSync(path.join(ROOT, 'template.html'), 'utf8');
check('template wires normal switches to resetAppSession',
  template.includes('palm.canResetAppSession(resetOpts)') &&
  template.includes('palm.resetAppSession(resetOpts)'));
check('template keeps reset on recreation and has no firmware mode',
  template.includes("!(opts && opts.skipFlush) && palm") &&
  !template.includes('backToFirmware') &&
  !template.includes('mi-back-fw') &&
  !template.includes('__ROM_B64__'));

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
