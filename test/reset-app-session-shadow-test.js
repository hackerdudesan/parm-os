'use strict';
/*
 * Plan C stage 3 (ToDo 168): shadow validation of
 * resetAppSession(). The live app switch still recreates
 * CPU/PalmOS; planResetAppSession() only calculates what a
 * session reset would clear/keep, and shadowResetAppSession(next)
 * compares that plan against the instance the recreate path
 * actually produced, classifying differences as resident
 * omissions, session leaks, or expected recreate artefacts.
 *
 * Stage 4 pins the approved session-boundary specification:
 * display mode/palettes and diagnostic latches are session
 * scope, physically held hard keys carry while HOME latch and
 * synthetic pulses clear, enumRef tokens are resident registry
 * refs, _savedA5/resCache follow registry lifetimes, trap
 * patches keep resident with a recorded owner (ToDo 218), alarms keep by DB
 * identity, and stale lock counts clear.
 *
 * Pinned here:
 *   - SESSION_RESET_MANIFEST classifies every own field of a
 *     fresh and a launched PalmOS, with no duplicates and no
 *     ambiguous fields left
 *   - the plan is pure (no mutation) and JSON-serializable
 *     (values and DB identities only, no live references)
 *   - heap chunks split by owner tag, with launch-bound system
 *     provenances (cmdPBP) on the clear side
 *   - open DB refs split by recorded owner; enumRef is a
 *     tracked resident ref, a foreign untracked ref is reported
 *   - shadow comparison flags resident omissions before the
 *     ResidentState import and is clean after it, and flags
 *     session state leaking into the next instance
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, SESSION_RESET_MANIFEST, SESSION_RESET_NOTES } =
  require('../parmos.js');
const { launchApp } = require('../prcloader.js');

const ROOT = path.join(__dirname, '..');
const SYS = fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'));
const MEMO = fs.readFileSync(path.join(ROOT, 'bundleApp/MemoPad.prc'));
const DA = fs.readFileSync(path.join(ROOT, 'bundleApp/DALauncher.prc'));
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const OPTS = { systemBytes: SYS, installedApps: [MEMO, DA], embeddedApps: [MEMO] };

// ---- manifest completeness ----
const allFields = Object.values(SESSION_RESET_MANIFEST).flat();
const classified = new Set(allFields);
check('manifest has no duplicate fields',
  classified.size === allFields.length,
  classified.size + '/' + allFields.length);
check('no ambiguous fields remain after stage 4',
  SESSION_RESET_MANIFEST.ambiguous.length === 0);
check('approved spec: display/diagnostics session, held keys resident',
  SESSION_RESET_MANIFEST.session.includes('screenDepth') &&
  SESSION_RESET_MANIFEST.session.includes('screenColor') &&
  SESSION_RESET_MANIFEST.session.includes('_sysPalettes') &&
  SESSION_RESET_MANIFEST.session.includes('_heapFullLogged') &&
  SESSION_RESET_MANIFEST.session.includes('homeDown') &&
  SESSION_RESET_MANIFEST.session.includes('keyBitExpiry') &&
  SESSION_RESET_MANIFEST.resident.includes('keyBits'));
check('every mixed field records its split rule',
  SESSION_RESET_MANIFEST.mixed.every(f => SESSION_RESET_NOTES[f]));

// ---- outgoing instance with resident + session state ----
const cpu1 = new CPU68K();
const palm1 = new PalmOS(cpu1);
check('fresh instance fields are all classified',
  Object.keys(palm1).every(k => classified.has(k)),
  Object.keys(palm1).filter(k => !classified.has(k)).join(','));
palm1.importFeatures({
  values: [{ key: '1234/1', value: 0xABCD }], deleted: [],
  ptrs: [{ key: '1234/7', size: 4, bytes: [9, 8, 7, 6] }],
});
launchApp(cpu1, palm1, MEMO, OPTS);
check('launched instance fields are all classified',
  Object.keys(palm1).every(k => classified.has(k)),
  Object.keys(palm1).filter(k => !classified.has(k)).join(','));

// Resident state: clipboard, deferred notification (the UI
// color table is session state since ToDo 263),
// a notification registration and a carried open resource DB.
palm1.clipboard = new Map([[0, [104, 105]]]);
palm1.pendingNotifications = [{ type: 0x74657374, bytes: new Uint8Array(4) }];
palm1.uiColorTable[22] = [12, 34, 56];
const daDb = palm1.databases.find(d => d.name === 'DA Launcher');
palm1.notifyRegs.push({
  cardNo: 0, dbID: daDb.localId >>> 0, type: 0x6D636262, cb: 0,
  prio: 0, userData: 0,
  dbName: daDb.name, dbType: daDb.type, dbCreator: daDb.creator,
});
palm1.importOpenResDbs([{ dbName: 'DA Launcher', dbType: daDb.type, dbCreator: daDb.creator }]);

// Session state: a session chunk, a launch cmdPBP, an event, a
// foreign untracked ref, a
// stale lock count, HOME latch, and synthetic key pulse. Held
// hard-key state and an alarm are resident.
const sessionChunk = palm1.heap.alloc(64);
const pbp = palm1.materializeLaunchCmdPBP({
  cmd: 0, cmdPBPBytes: [1, 2, 3, 4], goToDb: null,
});
palm1.eventQueue.push(new Uint8Array(16));
const enumRef = palm1._enumRefForDb(daDb);
const foreignRef = palm1.heap.alloc(16);
palm1.openDbs.set(foreignRef, daDb);
palm1.lockCounts.set(0x2F0000, 2); // chunk long gone: stale
palm1.homeDown = true;
palm1.setKeyState(0x0204, true);   // physically held Hard1
palm1.queueKey(0x0205);            // synthetic Hard2 pulse
palm1.alarms = new Map();
palm1.alarms.set('0/' + (daDb.localId >>> 0), {
  ref: 7, secs: 123456, cardNo: 0, dbID: daDb.localId >>> 0,
  dbName: daDb.name, dbType: daDb.type, dbCreator: daDb.creator,
});
// Registry-lifetime DB fields with valid targets: a resident
// globals chunk for _savedA5 and a storage resource copy.
const globals = palm1.heap.alloc(32, {
  ownerKind: 'resident', ownerDb: palm1._dbIdentity(daDb),
  provenance: 'resident-globals',
});
daDb._savedA5 = globals;
const resCopy = palm1._newHandleBlock(24, true,
  palm1._storageTags(daDb, 'resource-copy'));
daDb.resCache.set('tFRM/1200', resCopy.cell);
palm1._resCells.add(resCopy.cell);
// Resident trap patch whose body is that resource copy (ToDo 218).
palm1._trapOverrides.set(0xA000, resCopy.addr);
palm1._trapPatchOwners.set(0xA000, {
  ownerDb: palm1._dbIdentity(daDb),
  installerDb: palm1._dbIdentity(palm1.appDb),
  sessionId: palm1.sessionId, proc: resCopy.addr,
  originalProc: resCopy.addr,
  source: { kind: 'resource', resType: 'tFRM', resId: 1200,
            offset: 0, chunkAddr: resCopy.addr, cell: resCopy.cell, size: 24 },
  a5: 0,
});

// ---- plan: pure, serializable, correctly split ----
const before = {
  residentState: palm1.residentState,
  openDbs: palm1.openDbs.size,
  usedBlocks: palm1.heap.blocks.filter(b => b.used).length,
  eventQueue: palm1.eventQueue.length,
};
const plan = palm1.planResetAppSession();
check('plan does not mutate the instance',
  palm1.residentState === before.residentState &&
  palm1.openDbs.size === before.openDbs &&
  palm1.heap.blocks.filter(b => b.used).length === before.usedBlocks &&
  palm1.eventQueue.length === before.eventQueue);
check('plan is JSON-serializable (values/identities only)',
  JSON.stringify(JSON.parse(JSON.stringify(plan))) === JSON.stringify(plan));
const clearAddrs = plan.wouldClear.heapChunks.map(c => c.addr);
const keepAddrs = plan.wouldKeep.heapChunks.map(c => c.addr);
check('session chunk would clear, feature-pointer chunk would keep',
  clearAddrs.includes(sessionChunk) &&
  keepAddrs.includes(palm1.ftrPtrs.get('1234/7').addr));
check('launch cmdPBP is launch-bound: clear despite system tag',
  clearAddrs.includes(pbp) &&
  plan.wouldClear.heapChunks.find(c => c.addr === pbp).provenance ===
    'launch-cmdpbp');
check('session fields clear, resident fields keep',
  plan.wouldClear.fields.includes('eventQueue') &&
  plan.wouldClear.fields.includes('forms') &&
  plan.wouldKeep.fields.includes('_trapOverrides') &&
  plan.wouldKeep.fields.includes('_trapPatchOwners') &&
  plan.wouldKeep.fields.includes('clipboard') &&
  plan.wouldKeep.fields.includes('notifyRegs') &&
  plan.wouldKeep.fields.includes('pendingNotifications'));
check('plan counts session containers and kept deferred notifications',
  plan.wouldClear.counts.eventQueue === 3 && // 1 pushed + 2 keyDowns
  plan.wouldClear.counts.pendingNotificationsKept === 1);
check('app DB ref would close, carried resource DB ref would keep',
  plan.wouldClear.openRefs.some(r => r.db.name === 'MemoPad' &&
    r.provenance === 'app-session') &&
  plan.wouldKeep.openRefs.some(r => r.db.name === 'DA Launcher' &&
    r.ownerKind === 'resident'));
check('enumRef is a tracked resident registry ref',
  plan.wouldKeep.openRefs.some(r => r.ref === enumRef &&
    r.ownerKind === 'resident' && r.provenance === 'db-enum-ref' &&
    r.enumRef === true) &&
  palm1.openDbOwners.get(enumRef).ownerKind === 'resident');
check('foreign untracked ref is still reported, not guessed',
  plan.untracked.openRefs.length === 1 &&
  plan.untracked.openRefs[0].ref === foreignRef);
const daPlan = plan.wouldKeep.databases
  .find(d => d.name === 'DA Launcher');
check('DB-attached lifetimes are decided and valid targets keep',
  daPlan.enumRefLifetime === 'resident-registry' &&
  daPlan.savedA5WouldKeep === true &&
  daPlan.savedA5TargetOwnerKind === 'resident' &&
  daPlan.resCacheCells === 1 && daPlan.resCacheValidCells === 1 &&
  plan.untracked.dbFields.length === 0,
  JSON.stringify(daPlan));
check('no ambiguous fields in the plan',
  plan.ambiguous.length === 0);
check('display mode clears, held key keeps, pulse/HOME clear',
  plan.wouldClear.fields.includes('screenDepth') &&
  plan.wouldClear.display.screenDepth === palm1.screenDepth &&
  plan.wouldKeep.keyState.heldBits === 0x0008 &&
  plan.wouldClear.keyState.pulseBits === 0x0010 &&
  plan.wouldClear.keyState.homeDown === true,
  JSON.stringify(plan.wouldKeep.keyState) + '/' +
  JSON.stringify(plan.wouldClear.keyState));
check('trap patch keeps resident with its recorded owner (ToDo 218)',
  plan.wouldKeep.trapPatches.length === 1 &&
  plan.wouldKeep.trapPatches[0].trap === 0xA000 &&
  plan.wouldKeep.trapPatches[0].ownerDb.name === 'DA Launcher' &&
  plan.wouldKeep.trapPatches[0].lifetime === 'resident' &&
  plan.wouldKeep.residentState.trapPatches.length === 1);
check('alarm keeps by DB identity',
  plan.wouldKeep.alarms.length === 1 &&
  plan.wouldKeep.alarms[0].db.name === 'DA Launcher' &&
  plan.wouldKeep.alarms[0].ownerRegistered === true);
check('stale lock count clears instead of staying undecided',
  plan.wouldClear.staleLockCounts.length === 1 &&
  plan.wouldClear.staleLockCounts[0].addr === 0x2F0000 &&
  !('lockCounts' in plan.untracked));
check('plan surfaces persistent state pending host drain',
  Array.isArray(plan.wouldKeep.pendingHostDrain.deletedDatabases) &&
  typeof plan.wouldKeep.pendingHostDrain.appPrefsEntries === 'number');
check('resident bundle in the plan carries the resident state',
  plan.wouldKeep.residentState.system.clipboard.length === 1 &&
  plan.wouldKeep.residentState.notifyRegs.length === 1 &&
  plan.wouldKeep.residentState.openResDbs.length === 1 &&
  plan.wouldKeep.residentState.features.ptrs.length === 1);

// ---- shadow comparison vs the recreate path ----
const resident = palm1.exportResidentState();
const cpu2 = new CPU68K();
const palm2 = new PalmOS(cpu2, resident);
launchApp(cpu2, palm2, MEMO, OPTS);
const beforeImport = palm1.shadowResetAppSession(palm2).differences;
check('shadow flags resident omissions before ResidentState import',
  beforeImport.some(d => d.kind === 'resident-omission' &&
    d.area === 'features') &&
  beforeImport.some(d => d.kind === 'resident-omission' &&
    d.area === 'notifyRegs') &&
  beforeImport.some(d => d.kind === 'resident-omission' &&
    d.area === 'openResDbs') &&
  beforeImport.some(d => d.kind === 'resident-omission' &&
    d.area === 'system') &&
  beforeImport.some(d => d.kind === 'resident-omission' &&
    d.area === 'trapPatches') &&
  beforeImport.some(d => d.kind === 'resident-omission' &&
    d.area === 'keyState'),
  JSON.stringify(beforeImport));
palm2.importResidentStateBeforeLaunch();
palm2.importResidentStateAfterLaunch();
palm2.seedHardKeyState([0x0204]); // host reseeds held buttons
const afterImport = palm1.shadowResetAppSession(palm2).differences;
check('shadow is clean after ResidentState import (no omissions/leaks)',
  afterImport.every(d => d.kind === 'expected-recreate'),
  JSON.stringify(afterImport));

// Session leak detection on a polluted next instance.
palm2.eventQueue.push(new Uint8Array(16));
palm2.forms.set(palm2._formKey(null, 1000), { id: 1000 });
const leaked = palm1.shadowResetAppSession(palm2).differences;
check('shadow flags session state leaking into the next instance',
  leaked.some(d => d.kind === 'session-leak' && d.area === 'eventQueue') &&
  leaked.some(d => d.kind === 'session-leak' && d.area === 'forms'));

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
