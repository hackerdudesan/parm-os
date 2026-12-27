'use strict';
/*
 * ToDo 493: feature sentinel lost (internal 335 monkey, 5 of
 * 100 shards). The monkey driver plants an integer marker
 * feature 'MONK'/1 = 0x4D4F4E4B and checks it survives app
 * switches. exportFeatures() drops ordinary feature values
 * that point into a dynamic-heap chunk (the recreate path
 * cannot carry the chunk), and it tested "is this value a
 * handle?" by feeding the raw UInt32 to heap.blockForCell().
 * blockForCell dereferences through the 24-bit bus mask, so
 * 0x4D4F4E4B read the word at 0x4F4E4B -- inside whatever
 * storage chunk covered that address -- and when that word
 * happened to be a dynamic-heap block address, the integer
 * marker was misread as a handle into that block and dropped
 * at the fallback (recreate) switch. The same unguarded
 * interpretation sat in _residentPointerInfo() (feature /
 * alarm / notify values could be zeroed as "pointing into a
 * torn-down structure") and in the stale-cache feature walk.
 * Fix: an opaque resident value is a handle only when it
 * names a master-pointer cell in the cell arena
 * (_blockForHandleValue); pointers into chunks are still
 * caught by _chunkContaining, and real handle cells still
 * resolve. Guest traps that explicitly pass a handle keep
 * the unguarded blockForCell() path.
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
function makePalm() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, MEMO, {
    systemBytes: SYS, installedApps: [MEMO, DA],
    embeddedApps: [MEMO],
  });
  return palm;
}

const SENTINEL_KEY = '1296126533/1'; // creator 'MONK', feature 1
const SENTINEL_VALUE = 0x4D4F4E4B;

// ---- A: exportFeatures keeps the integer marker ----
{
  const palm = makePalm();
  // A live dynamic-heap block with no master-pointer cell,
  // exactly the shape blockForCell misresolved to.
  const dyn = palm.heap.alloc(16);
  palm.heap._find(dyn).systemOwned = true;
  // Plant that block's address at the sentinel value's
  // 24-bit-masked address, as the storage-chunk bytes did in
  // the monkey shards (word at 0x4F4E4B was 0x00200020).
  palm.cpu.w32(SENTINEL_VALUE, dyn);
  palm.features.set(SENTINEL_KEY, SENTINEL_VALUE);
  // Real dynamic-heap pointer / handle features still drop.
  palm.features.set('test/dyn', dyn);
  const dynHb = palm._newHandleBlock(16);
  palm.features.set('test/dyncell', dynHb.cell);
  const exp = palm.exportFeatures();
  check('exportFeatures keeps the MONK integer marker',
    exp.values.some(e => e.key === SENTINEL_KEY &&
      e.value === SENTINEL_VALUE),
    exp.values.map(e => e.key).join(','));
  check('exportFeatures still drops dynamic pointer/handle',
    !exp.values.some(e => e.key === 'test/dyn') &&
    !exp.values.some(e => e.key === 'test/dyncell'));
  check('_ordinaryFeaturePointsIntoDynamicHeap(marker) is false',
    palm._ordinaryFeaturePointsIntoDynamicHeap(SENTINEL_VALUE) ===
      false);
  check('_ordinaryFeaturePointsIntoDynamicHeap(cell) is true',
    palm._ordinaryFeaturePointsIntoDynamicHeap(dynHb.cell) ===
      true);
}

// ---- B: resident-pointer classification keeps the marker ----
{
  const palm = makePalm();
  const dyn = palm.heap.alloc(16);
  palm.cpu.w32(SENTINEL_VALUE, dyn);
  palm.features.set(SENTINEL_KEY, SENTINEL_VALUE);
  const info = palm._residentPointerInfo(
    SENTINEL_VALUE, palm._sessionStructureAddrs());
  check('resident pointer info keeps the marker verbatim',
    info.action === 'keep' && info.target === null,
    JSON.stringify(info));
  const plan = palm.planResetAppSession();
  check('plan bundle keeps the marker, no invalidation',
    plan.wouldKeep.residentState.features.values
      .some(e => e.key === SENTINEL_KEY &&
        e.value === SENTINEL_VALUE) &&
    !(plan.wouldClear.featureInvalidations || [])
      .some(e => e.key === SENTINEL_KEY) &&
    !plan.wouldClear.residentPointers
      .some(p => p.key === SENTINEL_KEY));
  const r = palm.resetAppSession();
  check('persistent reset keeps the marker',
    r.ok && palm.features.get(SENTINEL_KEY) === SENTINEL_VALUE,
    JSON.stringify(r.reasons));
  // Fallback (recreate) carry-over: export then import into a
  // fresh instance, the path that actually lost it.
  const resident = palm.exportResidentState();
  const cpu2 = new CPU68K();
  const palm2 = new PalmOS(cpu2, resident);
  palm2.importResidentStateBeforeLaunch();
  check('fallback carry-over keeps the marker',
    palm2.features.get(SENTINEL_KEY) === SENTINEL_VALUE);
}

console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
process.exit(failures ? 1 : 0);
