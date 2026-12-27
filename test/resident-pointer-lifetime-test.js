'use strict';
/*
 * Plan C residual (ToDo 168): resident-pointer lifetimes and
 * per-lock ownership.
 *   - lock counts record who acquired each lock; reset releases
 *     only the outgoing session's locks on kept chunks
 *   - MemPtrUnlock / MemLocalIDToLockedPtr / MemPtrResetLock /
 *     MemHandleResetLock / MemHandleOwner / MemHandleSetOwner
 *     follow the documented MemoryMgr.h semantics
 *   - locks follow a moving resize
 *   - notification userDataP, ordinary feature values, alarm
 *     refs and deferred notifyDetailsP pointing into session
 *     chunks are detected in the plan and promoted to resident
 *     ownership at reset (including pointer closure), instead
 *     of dangling as they do on the recreate path
 *   - resident values pointing into torn-down session
 *     structures (a form) are invalidated to 0
 *   - resident globals whose interior points into session
 *     chunks invalidate _savedA5 for rebuild; clean globals keep
 *   - explicit owner-0 (system-owned) session chunks survive
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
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
const SCR = 0x60000;
function call(palm, trap, setup) {
  const cpu = palm.cpu;
  cpu.a[7] = SCR;
  for (let i = 0; i < 32; i++) cpu.w8(SCR + i, 0);
  if (setup) setup(cpu);
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}
function makePalm() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, MEMO, {
    systemBytes: SYS, installedApps: [MEMO, DA],
    embeddedApps: [MEMO],
  });
  return palm;
}
const daOf = (palm) =>
  palm.databases.find(d => d.name === 'DA Launcher');

// ---- A: per-lock ownership ----
{
  const palm = makePalm();
  const hb = palm._newHandleBlock(32, true,
    { ownerKind: 'resident', ownerDb: null,
      provenance: 'test-resident' });
  call(palm, 0xA021, c => c.w32(SCR, hb.cell)); // session lock
  const savedCtx = palm.heap.provenanceContext;
  palm.heap.provenanceContext = {
    ownerKind: 'resident', ownerDb: palm._dbIdentity(daOf(palm)),
    sessionId: palm.sessionId, provenance: 'notify-handler',
  };
  call(palm, 0xA021, c => c.w32(SCR, hb.cell)); // resident lock
  palm.heap.provenanceContext = savedCtx;
  check('lock owners recorded per lock',
    palm.lockCounts.get(hb.addr) === 2 &&
    palm.lockOwners.get(hb.addr).map(o => o.ownerKind)
      .join(',') === 'session,resident',
    JSON.stringify(palm._lockOwnersOf(hb.addr)));
  // MemLocalIDToLockedPtr locks; MemPtrUnlock unlocks.
  call(palm, 0xA036, c => c.w32(SCR, hb.cell));
  check('MemLocalIDToLockedPtr increments the lock count',
    palm.lockCounts.get(hb.addr) === 3);
  call(palm, 0xA035, c => c.w32(SCR, hb.addr));
  check('MemPtrUnlock decrements and removes the session lock',
    palm.lockCounts.get(hb.addr) === 2 &&
    palm.lockOwners.get(hb.addr).filter(o =>
      o.ownerKind === 'session').length === 1);
  // Moving resize carries count + owners.
  const blocker = palm.heap.allocStorage(32); // storage arena (ToDo 197)
  call(palm, 0xA021, c => c.w32(SCR, hb.cell)); // session lock x2
  const err = call(palm, 0xA033, c => {
    c.w32(SCR, hb.cell); c.w32(SCR + 4, 4096);
  });
  const moved = palm.cpu.r32(hb.cell);
  check('locks follow a moving resize',
    err === 0 && moved !== hb.addr &&
    palm.lockCounts.get(moved) === 3 &&
    palm.lockOwners.get(moved).length === 3 &&
    !palm.lockCounts.has(hb.addr),
    'moved=' + moved.toString(16));
  const plan = palm.planResetAppSession();
  const rel = plan.wouldClear.sessionLockReleases
    .find(e => e.addr === moved);
  check('plan names the session locks to release on the kept chunk',
    !!rel && rel.released === 2 && rel.remaining === 1,
    JSON.stringify(rel));
  const r = palm.resetAppSession();
  check('reset releases only the outgoing session locks',
    r.ok && palm.lockCounts.get(moved) === 1 &&
    palm.lockOwners.get(moved)[0].ownerKind === 'resident',
    JSON.stringify(palm._lockOwnersOf(moved)));
  // Reset-lock traps clear count and owners.
  call(palm, 0xA034, c => c.w32(SCR, hb.cell));
  check('MemHandleResetLock clears count and owners',
    !palm.lockCounts.has(moved) && !palm.lockOwners.has(moved));
  call(palm, 0xA021, c => c.w32(SCR, hb.cell));
  call(palm, 0xA01D, c => c.w32(SCR, moved));
  check('MemPtrResetLock clears count and owners',
    !palm.lockCounts.has(moved) && !palm.lockOwners.has(moved));
  void blocker;
}

// ---- B: resident pointers promote / invalidate ----
{
  const palm = makePalm();
  const da = daOf(palm);
  const notifyChunk = palm.heap.alloc(32);
  const featureChunk = palm.heap.alloc(32);
  const closureChunk = palm.heap.alloc(32);
  palm.cpu.w32(featureChunk, closureChunk); // interior pointer
  const alarmChunk = palm.heap.alloc(32);
  const detailsChunk = palm.heap.alloc(32);
  const formChunk = palm.heap.alloc(64);
  const form = { id: 9999, ptr: formChunk, objects: [] };
  palm.forms.set(palm._formKey(form.ownerDb, 9999), form);
  palm.formsByPtr.set(formChunk, form);
  palm.notifyRegs.push({
    cardNo: 0, dbID: da.localId >>> 0, type: 0x74657374, cb: 0,
    prio: 0, userData: notifyChunk + 4,
    dbName: da.name, dbType: da.type, dbCreator: da.creator,
  });
  palm.features.set('test/1', featureChunk);
  palm.features.set('test/2', formChunk);
  palm.features.set('test/3', 0x1234); // opaque integer: keep
  palm.alarms.set('0/' + (da.localId >>> 0), {
    kind: 'app', ref: alarmChunk, secs: 3900000000, cardNo: 0,
    dbID: da.localId >>> 0, quiet: false, seq: 1,
    dbName: da.name, dbType: da.type, dbCreator: da.creator,
  });
  const bytes = new Uint8Array(16);
  bytes[8] = (detailsChunk >>> 24) & 0xFF;
  bytes[9] = (detailsChunk >>> 16) & 0xFF;
  bytes[10] = (detailsChunk >>> 8) & 0xFF;
  bytes[11] = detailsChunk & 0xFF;
  palm.pendingNotifications.push({ type: 0x74657374, bytes });

  const plan = palm.planResetAppSession();
  const bySource = (s) => plan.wouldKeep.residentPointers
    .concat(plan.wouldClear.residentPointers)
    .filter(p => p.source === s);
  check('plan detects notify userDataP into a session chunk: promote',
    bySource('notify-user-data')[0].action === 'promote' &&
    bySource('notify-user-data')[0].target.addr === notifyChunk);
  check('plan detects feature value into a session chunk: promote',
    bySource('feature-value').find(p => p.key === 'test/1')
      .action === 'promote');
  check('plan follows pointer closure into the feature chunk',
    bySource('resident-pointer-closure').some(p =>
      p.target.addr === closureChunk && p.action === 'promote'));
  check('plan detects alarm ref / deferred details: promote',
    bySource('alarm-ref')[0].action === 'promote' &&
    bySource('pending-notification-details')[0].action === 'promote');
  check('plan invalidates a feature value pointing at a form',
    bySource('feature-value').find(p => p.key === 'test/2')
      .action === 'invalidate');
  check('opaque integer feature value keeps verbatim',
    bySource('feature-value').find(p => p.key === 'test/3')
      .action === 'keep');
  check('plan is JSON-serializable with resident pointers',
    !!JSON.stringify(plan));

  const r = palm.resetAppSession();
  const alive = (a) => !!palm.heap._find(a);
  check('promoted chunks survive reset as resident',
    r.ok && [notifyChunk, featureChunk, closureChunk, alarmChunk,
             detailsChunk].every(a => alive(a) &&
      palm.heap.tagsOf(a).ownerKind === 'resident' &&
      palm.heap.tagsOf(a).provenance === 'resident-pointer'));
  check('resident values unchanged after promotion',
    palm.notifyRegs[0].userData === notifyChunk + 4 &&
    palm.features.get('test/1') === featureChunk &&
    palm.cpu.r32(featureChunk) === closureChunk);
  check('form-pointing feature value invalidated, form chunk freed',
    palm.features.get('test/2') === 0 && !alive(formChunk));
  check('opaque integer feature value unchanged',
    palm.features.get('test/3') === 0x1234);
}

// ---- C: resident globals interior pointers ----
{
  const palm = makePalm();
  const da = daOf(palm);
  const globals = palm.heap.alloc(64, {
    ownerKind: 'resident', ownerDb: palm._dbIdentity(da),
    provenance: 'a5-globals',
  });
  const sessionChunk = palm.heap.alloc(32);
  palm.cpu.w32(globals + 8, sessionChunk);
  da._savedA5 = globals + 16;
  const plan = palm.planResetAppSession();
  const entry = plan.wouldKeep.databases
    .find(d => d.name === da.name);
  check('plan reports globals interior session pointer, no keep',
    entry.savedA5WouldKeep === false &&
    entry.savedA5InteriorSessionPointers.length === 1 &&
    entry.savedA5InteriorSessionPointers[0].target.addr ===
      sessionChunk);
  const r = palm.resetAppSession();
  check('reset invalidates _savedA5 and frees stale globals',
    r.ok && da._savedA5 === 0 && !palm.heap._find(globals) &&
    !palm.heap._find(sessionChunk));
}
{
  const palm = makePalm();
  const da = daOf(palm);
  const globals = palm.heap.alloc(64, {
    ownerKind: 'resident', ownerDb: palm._dbIdentity(da),
    provenance: 'a5-globals',
  });
  palm.cpu.w32(globals + 8, 0x100000); // code address: fine
  da._savedA5 = globals + 16;
  const plan = palm.planResetAppSession();
  const entry = plan.wouldKeep.databases
    .find(d => d.name === da.name);
  const r = palm.resetAppSession();
  check('clean resident globals keep across reset',
    entry.savedA5WouldKeep === true && r.ok &&
    da._savedA5 === globals + 16 && !!palm.heap._find(globals));
}

// ---- D: explicit system ownership ----
{
  const palm = makePalm();
  const chunk = palm.heap.alloc(32); // session chunk
  let err = call(palm, 0xA01B, c => {
    c.w32(SCR, chunk); c.w16(SCR + 4, 0);
  });
  const owner = call(palm, 0xA017, c => c.w32(SCR, chunk));
  check('MemPtrSetOwner(0) records explicit system ownership',
    err === 0 && owner === 0 &&
    palm.heap.tagsOf(chunk).systemOwned === true);
  const hb = palm._newHandleBlock(32);
  err = call(palm, 0xA032, c => {
    c.w32(SCR, hb.cell); c.w16(SCR + 4, 7);
  });
  const hOwner = call(palm, 0xA02E, c => c.w32(SCR, hb.cell));
  check('MemHandleSetOwner/MemHandleOwner pair works',
    err === 0 && hOwner === 7 &&
    palm.heap.tagsOf(hb.addr).systemOwned === false);
  const plan = palm.planResetAppSession();
  check('plan keeps the system-owned session chunk',
    plan.wouldKeep.heapChunks.some(c => c.addr === chunk &&
      c.systemOwned) &&
    !plan.wouldClear.heapChunks.some(c => c.addr === chunk));
  const r = palm.resetAppSession();
  check('system-owned chunk survives reset, retagged resident',
    r.ok && !!palm.heap._find(chunk) &&
    palm.heap.tagsOf(chunk).ownerKind === 'resident' &&
    palm.heap.tagsOf(chunk).systemOwned === true &&
    !palm.heap._find(hb.addr));
}

console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
process.exit(failures ? 1 : 0);
