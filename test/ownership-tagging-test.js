'use strict';
/*
 * Plan C stage 2 (ToDo 168): ownership tagging, idempotent DB
 * registration, and the launchApp() split into device
 * registration vs app-session start.
 *
 * Recording only: CPU and PalmOS are still recreated per app
 * switch, and no chunk is freed or kept because of its tags yet.
 * Pinned here:
 *   - heap chunks carry ownerKind / ownerDb identity / sessionId /
 *     provenance (session, storage, resident, system, host-scratch)
 *   - tags survive a moving resize and are cleared on free
 *   - open DB refs record who opened them
 *   - registering the same device databases / running app again
 *     does not duplicate records, LocalIDs, or open refs
 *   - a second launch on the same instance starts session 2
 *     without duplicating the registry
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp, parsePrc, registerDeviceDatabases } =
  require('../prcloader.js');

const ROOT = path.join(__dirname, '..');
const SYS = fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'));
const MEMO = fs.readFileSync(path.join(ROOT, 'bundleApp/MemoPad.prc'));
const DA = fs.readFileSync(path.join(ROOT, 'bundleApp/DALauncher.prc'));
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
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

// ---- pre-session allocations are system chunks ----
const cpu0 = new CPU68K();
const palm0 = new PalmOS(cpu0);
const pre = palm0.heap.alloc(32);
let tags = palm0.heap.tagsOf(pre);
check('pre-session chunk is system/pre-session, session 0',
  tags.ownerKind === 'system' && tags.provenance === 'pre-session' &&
  tags.sessionId === 0 && tags.ownerDb === null, JSON.stringify(tags));
palm0.heap.free(pre);
check('free clears ownership tags', palm0.heap.tagsOf(pre) === null);

// Feature-pointer chunks are resident, even seeded pre-launch.
palm0.importFeatures({
  values: [], deleted: [],
  ptrs: [{ key: '1234/7', size: 8, bytes: [1, 2, 3, 4, 5, 6, 7, 8] }],
});
const ftrAddr = palm0.ftrPtrs.get('1234/7').addr;
tags = palm0.heap.tagsOf(ftrAddr);
check('feature-pointer chunk is resident/feature-manager',
  tags.ownerKind === 'resident' && tags.provenance === 'feature-manager',
  JSON.stringify(tags));

// ---- launch: device registration + session start ----
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const opts = {
  systemBytes: SYS, installedApps: [MEMO, DA], embeddedApps: [MEMO],
};
launchApp(cpu, palm, MEMO, opts);
const memoPrc = parsePrc(new Uint8Array(MEMO));
check('first launch is session 1', palm.sessionId === 1);
const refOwner = palm.openDbOwners.get(palm.appDbRef);
check('app DB ref is owned by the session',
  refOwner && refOwner.ownerKind === 'session' &&
  refOwner.sessionId === 1 && refOwner.provenance === 'app-session' &&
  refOwner.ownerDb.name === memoPrc.name &&
  refOwner.ownerDb.creator === memoPrc.creator,
  JSON.stringify(refOwner));

const sessionChunk = palm.heap.alloc(64);
tags = palm.heap.tagsOf(sessionChunk);
check('session allocation carries the app identity',
  tags.ownerKind === 'session' && tags.sessionId === 1 &&
  tags.ownerDb.name === memoPrc.name &&
  tags.ownerDb.type === memoPrc.type &&
  tags.ownerDb.creator === memoPrc.creator, JSON.stringify(tags));

const storageBlock = palm._newHandleBlock(64, true);
tags = palm.heap.tagsOf(storageBlock.addr);
check('storage handle block is storage/data-manager, no session owner',
  tags.ownerKind === 'storage' && tags.provenance === 'data-manager' &&
  tags.ownerDb === null,
  JSON.stringify(tags));

const scratch = palm._cbScratchAddr();
tags = palm.heap.tagsOf(scratch);
check('callback scratch is host-scratch',
  tags.ownerKind === 'host-scratch' && tags.ownerDb === null,
  JSON.stringify(tags));

const pbp = palm.materializeLaunchCmdPBP({
  cmd: 0, cmdPBPBytes: [1, 2, 3, 4, 5, 6, 7, 8], goToDb: null,
});
tags = palm.heap.tagsOf(pbp);
check('launch cmdPBP is system-owned',
  tags.ownerKind === 'system' && tags.provenance === 'launch-cmdpbp',
  JSON.stringify(tags));

const sessionAddrs = palm.heap.chunksByOwnerKind('session')
  .map(c => c.addr);
check('chunksByOwnerKind(session) lists session, not storage/system',
  sessionAddrs.includes(sessionChunk) &&
  !sessionAddrs.includes(storageBlock.addr) &&
  !sessionAddrs.includes(pbp) && !sessionAddrs.includes(scratch));

// ---- tags survive a moving resize (MemHandleResize) ----
const guard = palm.heap.allocStorage(64); // block in-place growth (storage arena, ToDo 197)
const oldAddr = storageBlock.addr;
call(palm, 0xA033, (c) => { // MemHandleResize(cell, 512)
  c.w32(SCR, storageBlock.cell); c.w32(SCR + 4, 512);
});
const newAddr = cpu.r32(storageBlock.cell);
tags = palm.heap.tagsOf(newAddr);
check('moving resize keeps storage tags and the handle cell',
  newAddr !== oldAddr && newAddr !== guard &&
  tags.ownerKind === 'storage' && tags.provenance === 'data-manager',
  'old=0x' + oldAddr.toString(16) + ' new=0x' + newAddr.toString(16));

// ---- DmOpenDatabase / DmCloseDatabase owner bookkeeping ----
const sysDb = palm.databases.find(d => d.name === 'System');
const openRef = call(palm, 0xA049, (c) => { // DmOpenDatabase(0, id, mode)
  c.w16(SCR, 0); c.w32(SCR + 2, sysDb.localId); c.w16(SCR + 6, 0);
});
const openOwner = palm.openDbOwners.get(openRef);
check('DmOpenDatabase ref is session-owned',
  openRef !== 0 && openOwner && openOwner.ownerKind === 'session' &&
  openOwner.sessionId === 1, JSON.stringify(openOwner));
call(palm, 0xA04A, (c) => c.w32(SCR, openRef)); // DmCloseDatabase
check('DmCloseDatabase drops the owner record',
  !palm.openDbs.has(openRef) && !palm.openDbOwners.has(openRef));

// ---- idempotent registration ----
const dbCount = palm.databases.length;
const localIds = palm.databases.map(d => d.localId).join(',');
const openCounts = palm.databases.map(d => d.openCount).join(',');
const appRef = palm.appDbRef;
registerDeviceDatabases(palm, opts, []);
palm.registerResourceDb(memoPrc);
check('re-registering device DBs and the app is a no-op',
  palm.databases.length === dbCount &&
  palm.databases.map(d => d.localId).join(',') === localIds &&
  palm.databases.map(d => d.openCount).join(',') === openCounts &&
  palm.appDbRef === appRef,
  'dbs=' + palm.databases.length + '/' + dbCount);

// ---- second launch on the same instance: session 2, no dup DBs ----
launchApp(cpu, palm, MEMO, opts);
check('second launch starts session 2 without duplicating DBs',
  palm.sessionId === 2 && palm.databases.length === dbCount &&
  palm.appDbRef !== appRef &&
  palm.openDbOwners.get(palm.appDbRef).sessionId === 2);
const chunk2 = palm.heap.alloc(32);
tags = palm.heap.tagsOf(chunk2);
check('session 2 allocations carry sessionId 2',
  tags.ownerKind === 'session' && tags.sessionId === 2,
  JSON.stringify(tags));

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
