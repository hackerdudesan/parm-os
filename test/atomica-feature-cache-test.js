'use strict';
/*
 * Atomica relaunch crash (§4-345 investigation): Astraware-style
 * multilink apps cache a jump-table pointer in a Feature value
 * pointing at an owner-0 chunk whose interior points into a
 * locked resource copy. resetAppSession evicts that copy (the
 * ToDo 186 resCache eviction; the lock is session-owned), so the
 * second launch jumped through a stale pointer and faulted.
 * The recreate (fallback) path carried the feature value
 * verbatim while the chunk contents stayed behind, so the app
 * exited instead. Fix (invalidation, general path): a feature
 * whose kept chunk interior references an evicted resource copy
 * is deleted at the switch (FtrGet then fails and the app
 * rebuilds its cache, as on first launch); exportFeatures drops
 * ordinary feature values pointing into dynamic-heap chunks,
 * whose contents the recreate path cannot carry. Integer
 * markers (DA Launcher) and code addresses keep verbatim.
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
const LAUNCHER = fs.readFileSync(path.join(ROOT, 'bundleApp/Launcher.prc'));
const ATOMICA = fs.readFileSync(path.join(ROOT, 'testapp/Atomica.prc'));
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
function makePalm(apps) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, MEMO, {
    systemBytes: SYS, installedApps: apps || [MEMO, DA],
    embeddedApps: [MEMO],
  });
  return palm;
}
function run(cpu, palm, budget) {
  let i = 0;
  while (i < budget && !cpu.halted && !palm.appExited && !cpu.error) {
    cpu.step(); i++;
  }
  return i;
}
function runToForm(cpu, palm, id) {
  for (let k = 0; k < 40 && !(palm.activeForm && palm.activeForm.id === id) &&
       !cpu.error && !palm.appExited; k++)
    run(cpu, palm, 250000);
  return !!(palm.activeForm && palm.activeForm.id === id);
}

// ---- A: synthetic persistent-path invalidation ----
{
  const palm = makePalm();
  const memoDb = palm.databases.find(d => d.name === 'MemoPad');
  // A resource copy in Memo Pad's resCache, session-locked like
  // Atomica's jump table: evicted at the switch.
  const copy = palm._newHandleBlock(64, true,
    palm._storageTags(memoDb, 'resource-copy'));
  if (!memoDb.resCache) memoDb.resCache = new Map();
  memoDb.resCache.set('code/32769', copy.cell);
  palm._resCells.add(copy.cell);
  palm._lockChunk(copy.addr, 'test-session-lock');
  // Owner-0 cache struct in the dynamic heap, interior pointing
  // at the copy (address and cell forms).
  const struct = palm.heap.alloc(16);
  palm.heap._find(struct).systemOwned = true;
  palm.cpu.w32(struct + 4, copy.addr + 4);
  palm.cpu.w32(struct + 12, copy.cell);
  palm.features.set('1094921539/1', struct); // 'AwAc'-style cache
  palm.features.set('1094921539/2', copy.addr); // direct copy pointer
  palm.features.set('1094921539/3', copy.cell); // direct copy handle
  palm.features.set('test/1', 0x1234); // integer marker: keep
  palm.features.set('test/2', 0x1001a0); // code address: keep
  const clean = palm.heap.alloc(16);
  palm.heap._find(clean).systemOwned = true;
  palm.cpu.w32(clean + 4, 0x1001a0);
  palm.features.set('test/3', clean); // clean struct: keep

  const plan = palm.planResetAppSession();
  const inv = (plan.wouldClear.featureInvalidations || [])
    .map(e => e.key).sort();
  check('plan invalidates features referencing the evicted copy',
    JSON.stringify(inv) === JSON.stringify(
      ['1094921539/1', '1094921539/2', '1094921539/3']),
    JSON.stringify(inv));
  check('plan bundle omits invalidated features, keeps markers',
    !plan.wouldKeep.residentState.features.values
      .some(e => e.key.startsWith('1094921539/')) &&
    plan.wouldKeep.residentState.features.values
      .some(e => e.key === 'test/1' && e.value === 0x1234));
  check('plan is JSON-serializable', !!JSON.stringify(plan));

  const r = palm.resetAppSession();
  check('reset deletes (not zeroes) the stale-cache features',
    r.ok && !palm.features.has('1094921539/1') &&
    !palm.features.has('1094921539/2') &&
    !palm.features.has('1094921539/3'));
  check('integer marker / code address / clean struct keep',
    palm.features.get('test/1') === 0x1234 &&
    palm.features.get('test/2') === 0x1001a0 &&
    palm.features.get('test/3') === clean &&
    !!palm.heap._find(clean));
  check('evicted copy is gone, cache struct itself survives',
    !palm.heap.external.has(copy.addr) && !!palm.heap._find(struct));
}

// ---- B: fallback export drops dynamic-heap pointers ----
{
  const palm = makePalm();
  const dyn = palm.heap.alloc(16);
  palm.heap._find(dyn).systemOwned = true;
  palm.features.set('test/dyn', dyn);
  const dynHb = palm._newHandleBlock(16);
  palm.features.set('test/dyncell', dynHb.cell);
  palm.features.set('test/int', 0x1234);
  palm.features.set('test/code', 0x1001a0);
  const exp = palm.exportFeatures();
  const keys = exp.values.map(e => e.key);
  check('exportFeatures drops dynamic-heap pointer features',
    !keys.includes('test/dyn') && !keys.includes('test/dyncell'),
    keys.join(','));
  check('exportFeatures keeps integer and code-address features',
    exp.values.some(e => e.key === 'test/int' && e.value === 0x1234) &&
    exp.values.some(e => e.key === 'test/code' && e.value === 0x1001a0));
}

// ---- C: Atomica relaunch, persistent path ----
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const apps = [ATOMICA, LAUNCHER, MEMO];
  launchApp(cpu, palm, ATOMICA, {
    systemBytes: SYS, installedApps: apps, embeddedApps: apps,
  });
  check('Atomica first launch reaches form 100',
    runToForm(cpu, palm, 100) && !cpu.error && !palm.appExited,
    'form=' + (palm.activeForm && palm.activeForm.id) +
    ' err=' + cpu.error + ' exit=' + palm.exitCode);
  let r = palm.resetAppSession();
  check('switch away from Atomica resets cleanly', r.ok,
    JSON.stringify(r.reasons));
  launchApp(cpu, palm, LAUNCHER, {
    systemBytes: SYS, installedApps: apps, embeddedApps: apps,
  });
  run(cpu, palm, 500000);
  r = palm.resetAppSession();
  check('switch back resets cleanly', r.ok, JSON.stringify(r.reasons));
  launchApp(cpu, palm, ATOMICA, {
    systemBytes: SYS, installedApps: apps, embeddedApps: apps,
  });
  check('Atomica second launch (persistent) reaches form 100',
    runToForm(cpu, palm, 100) && !cpu.error && !palm.appExited,
    'form=' + (palm.activeForm && palm.activeForm.id) +
    ' err=' + cpu.error + ' exit=' + palm.exitCode);
}

// ---- D: Atomica relaunch, fallback (recreate) path ----
{
  const apps = [ATOMICA, LAUNCHER, MEMO];
  let cpu = new CPU68K();
  let palm = new PalmOS(cpu);
  launchApp(cpu, palm, ATOMICA, {
    systemBytes: SYS, installedApps: apps, embeddedApps: apps,
  });
  check('Atomica first launch (fallback setup) reaches form 100',
    runToForm(cpu, palm, 100) && !cpu.error && !palm.appExited,
    'err=' + cpu.error + ' exit=' + palm.exitCode);
  const resident = palm.exportResidentState();
  cpu = new CPU68K();
  palm = new PalmOS(cpu, resident);
  palm.importResidentStateBeforeLaunch();
  launchApp(cpu, palm, ATOMICA, {
    systemBytes: SYS, installedApps: apps, embeddedApps: apps,
  });
  palm.importResidentStateAfterLaunch();
  check('Atomica second launch (fallback) reaches form 100',
    runToForm(cpu, palm, 100) && !cpu.error && !palm.appExited,
    'form=' + (palm.activeForm && palm.activeForm.id) +
    ' err=' + cpu.error + ' exit=' + palm.exitCode);
}

console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
process.exit(failures ? 1 : 0);
