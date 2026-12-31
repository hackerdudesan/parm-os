'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/Froggy.prc', 'testapp/Galax.prc');
/*
 * ToDo 7: Galax / Froggy "Error #0001 Out of memory" at launch.
 *
 * Root cause (measured 2026-11-29): the MemHeap info traps read their
 * arguments one word too high, as if a cardNo led the argument list.
 * The public prototypes have no cardNo for these two:
 *   Err    MemHeapFreeBytes(UInt16 heapID, UInt32 *freeP, UInt32 *maxP)
 *   UInt32 MemHeapSize(UInt16 heapID)
 * and MemHeapID(cardNo, heapIndex) has heapIndex as its SECOND word.
 *
 * Froggy's startup check (CheckStorageRAMSystem in the binary) loops
 * over the heaps, skips read-only (MemHeapFlags & 1) and dynamic
 * (MemHeapDynamic) heaps, then calls MemHeapFreeBytes(storageHeap,
 * &totalFree, &maxBlock) -- exactly 10 bytes pushed, `lea 10(sp),sp`
 * cleanup -- and requires maxBlock >= required + 100 (required was
 * measured in-app as 26240). With the shifted reads, Parm decoded
 * heapID from the high half of the freeP pointer, wrote 0x800000 to
 * two garbage addresses, and never wrote the app's locals, so the
 * comparison failed and the app raised its FrmAlert(2001)
 * "Out of memory" and deleted its own database. Galax contains the
 * same check function byte-for-byte in structure; on its boot path
 * the check runs later (game start), so the Galax boot below only
 * guards that it still reaches its title form with no alert.
 *
 * The SysLibFind("pdQCore Library") failure at startup is NOT the
 * cause: both apps proceed normally without that library.
 *
 * Second cause, same alert, phone-like conditions (measured the same
 * day): with ~50 databases installed -- the user's phone -- Froggy
 * STILL alerted after the MemHeap fix. Its startup calls
 * DmSearchResource with a start handle; Parm's scan located that
 * handle by calling resHandleFor on every resource of every database
 * in the chain, and resHandleFor materializes a dynamic-heap copy of
 * each resource it touches. Worse, the two handle caches were keyed
 * differently ('type/id' in _getResource, 'idx<n>' in resHandleFor),
 * so the scan never matched and always ran to the end of the chain:
 * one call copied 1,006,656 bytes and filled the entire 1 MB dynamic
 * heap. The heap check then passed (storage is nominal), but the
 * app's DmNewResource for its 26,240-byte work buffer returned NULL
 * and the app raised the same FrmAlert(2001) and deleted its
 * database -- exactly the phone panel's post-alert cleanup. Fix:
 * one resource has one handle cell (both cache keys are recorded on
 * either path), and the start-handle scans use a non-materializing
 * lookup over already-cached cells (a start handle was necessarily
 * materialized when the app obtained it). On hardware a resource
 * handle is the storage chunk itself; searching copies nothing.
 *
 * Verification: testapp/memheaptest.asm calls the traps with the
 * documented layouts and poisoned result slots; the real Froggy.prc
 * must boot past the check with no alert and reach its event loop.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp, APP_BASE } = require('../prcloader.js');
const { assembleWithSymbols } = require('../asm68k.js');
const { wrapPrc } = require('../testapp/make-prc.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

// ---------- synthetic layout checks ----------
const src = fs.readFileSync(path.join(__dirname, '../testapp/memheaptest.asm'), 'utf8');
const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('MemHeapTest', 'MHPT', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, prcBytes);
let steps = 0;
while (!cpu.halted && steps < 2000000) { cpu.step(); steps++; }
check('app exits cleanly', palm.appExited === true && !cpu.error, cpu.error || '');
check('app completed (MHEK magic)', cpu.r32(0x52000) === 0x4D48454B,
  'magic=0x' + cpu.r32(0x52000).toString(16));
check('MemHeapFreeBytes called three times (storage/dynamic/ROM)', (palm.callCounts.get(0xA00B) || 0) === 3,
  'calls=' + (palm.callCounts.get(0xA00B) || 0));

const freeS = cpu.r32(0x52004) >>> 0, maxS = cpu.r32(0x52008) >>> 0;
check('FreeBytes(storage) err = 0', (cpu.r16(0x5200C) & 0xFFFF) === 0);
// §4-146 (ToDo 91): the storage free figure is no longer the
// constant 8 MB -- it is the capacity minus the bytes the database
// store actually holds (the sum of DmDatabaseSize totals), so the
// layout pin now checks the value against the live store. The store
// here holds just this app, so free sits a little below 8 MB.
const expFreeS = 0x400000; // ToDo 474: no host residual seeded -> full 4 MiB
check('FreeBytes(storage) writes *freeP = capacity - store usage at the documented address', freeS === expFreeS,
  'free=0x' + freeS.toString(16) + ' expected=0x' + expFreeS.toString(16));
check('FreeBytes(storage) writes *maxP = *freeP at the documented address (flat store, no fragmentation)', maxS === freeS,
  'max=0x' + maxS.toString(16));
check('FreeBytes(storage) free is the 4 MiB LocalStorage capacity when unseeded',
  freeS === 0x400000, 'free=0x' + freeS.toString(16));

const freeD = cpu.r32(0x52010) >>> 0, maxD = cpu.r32(0x52014) >>> 0;
check('FreeBytes(dynamic) err = 0', (cpu.r16(0x52018) & 0xFFFF) === 0);
check('FreeBytes(dynamic) overwrites the poisoned slots', freeD !== 0xAAAAAAAA && maxD !== 0xBBBBBBBB,
  'free=0x' + freeD.toString(16) + ' max=0x' + maxD.toString(16));
check('FreeBytes(dynamic) reports real heap usage (0 < max <= free < 1 MB)',
  freeD > 0 && maxD > 0 && maxD <= freeD && freeD < 0x100000,
  'free=' + freeD + ' max=' + maxD);

check('MemHeapSize(0) = 1 MB dynamic heap', (cpu.r32(0x52020) >>> 0) === 0x100000,
  'size=0x' + (cpu.r32(0x52020) >>> 0).toString(16));
check('MemHeapSize(1) = 4 MiB LocalStorage capacity (ToDo 474)', (cpu.r32(0x52024) >>> 0) === 0x400000,
  'size=0x' + (cpu.r32(0x52024) >>> 0).toString(16));
check('MemHeapID(0, 1) = 1', (cpu.r32(0x52028) >>> 0) === 1, 'id=' + (cpu.r32(0x52028) >>> 0));
check('MemHeapID(0, 0) = 0', (cpu.r32(0x5202C) >>> 0) === 0, 'id=' + (cpu.r32(0x5202C) >>> 0));
// §4-250 (ToDo 172): MemNumHeaps counts ROM- and RAM-based
// heaps (SDK Reference p.634), so the census is 3 -- dynamic,
// storage, ROM -- while MemNumRAMHeaps stays 2. Reporting 2
// for both made McFile's i < MemNumHeaps-1 census stop after
// the dynamic heap and show 0 KByte capacity/used/free.
check('MemNumHeaps(0) = 3 (dynamic + storage + ROM)', (cpu.r32(0x52030) >>> 0) === 3, 'n=' + (cpu.r32(0x52030) >>> 0));
check('MemHeapID(0, 2) = 2 (ROM heap)', (cpu.r32(0x52034) >>> 0) === 2, 'id=' + (cpu.r32(0x52034) >>> 0));
check('MemHeapFlags(2) = memHeapFlagReadOnly (1)', (cpu.r32(0x52038) >>> 0) === 1, 'flags=' + (cpu.r32(0x52038) >>> 0));
check('MemHeapFlags(1) = 0 (storage is plain RAM)', (cpu.r32(0x52050) >>> 0) === 0, 'flags=' + (cpu.r32(0x52050) >>> 0));
check('MemHeapSize(2) = 0x180000 (ROM image, as MemCardInfo romSizeP)', (cpu.r32(0x5203C) >>> 0) === 0x180000,
  'size=0x' + (cpu.r32(0x5203C) >>> 0).toString(16));
check('FreeBytes(ROM) writes *freeP = 0 over the poison', (cpu.r32(0x52040) >>> 0) === 0,
  'free=' + (cpu.r32(0x52040) >>> 0));
check('FreeBytes(ROM) writes *maxP = 0 over the poison', (cpu.r32(0x52044) >>> 0) === 0,
  'max=' + (cpu.r32(0x52044) >>> 0));
check('MemHeapDynamic(2) = 0 (ROM is not dynamic)', (cpu.r32(0x52048) >>> 0) === 0, 'dyn=' + (cpu.r32(0x52048) >>> 0));
check('MemNumRAMHeaps(0) = 2 (ROM heap excluded)', (cpu.r32(0x5204C) >>> 0) === 2, 'n=' + (cpu.r32(0x5204C) >>> 0));
check('no unimplemented traps logged', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
check('no errors logged', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));

// ---------- the real apps ----------
const systemBytes = new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc')));

// Froggy runs the storage check during startup: before the fix it
// raised FrmAlert(2001) at trap call #41 and stopped there.
{
  const c = new CPU68K();
  const p = new PalmOS(c);
  launchApp(c, p, new Uint8Array(fs.readFileSync(path.join(__dirname, '../testapp/Froggy.prc'))), { systemBytes });
  let n = 0;
  while (n < 6000000 && !c.halted && !p.appExited && !c.error && !p.lastAlert) { c.step(); n++; }
  check('Froggy calls MemHeapFreeBytes at startup', (p.callCounts.get(0xA00B) || 0) >= 1,
    'calls=' + (p.callCounts.get(0xA00B) || 0));
  check('Froggy shows NO Out-of-memory alert (2001)', p.lastAlert === null || p.lastAlert === undefined,
    'lastAlert=' + p.lastAlert);
  check('Froggy reaches its event loop', (p.callCounts.get(0xA11D) || 0) > 0,
    'EvtGetEvent calls=' + (p.callCounts.get(0xA11D) || 0));
  check('Froggy opens its main form', !!(p.activeForm && p.activeForm.id === 1000),
    'form=' + (p.activeForm && p.activeForm.id));
  check('Froggy has no cpu error', !c.error, c.error || '');
}

// Galax: the identical check function is in the binary but is not on
// the boot path (it runs at game start); guard the boot behavior.
{
  const c = new CPU68K();
  const p = new PalmOS(c);
  launchApp(c, p, new Uint8Array(fs.readFileSync(path.join(__dirname, '../testapp/Galax.prc'))), { systemBytes });
  let n = 0;
  while (n < 6000000 && !c.halted && !p.appExited && !c.error && !p.lastAlert) { c.step(); n++; }
  check('Galax shows no alert during boot', p.lastAlert === null || p.lastAlert === undefined,
    'lastAlert=' + p.lastAlert);
  check('Galax reaches its title form', !!(p.activeForm && p.activeForm.id === 1000),
    'form=' + (p.activeForm && p.activeForm.id));
  check('Galax has no cpu error', !c.error, c.error || '');
}

// ---------- phone-like conditions: ~50 databases installed ----------
// The user's phone carries dozens of databases; that is the condition
// under which the second cause (DmSearchResource heap exhaustion)
// fires. The install set mirrors insider-test.js: .prc files in
// testapp/ + testapp/real/, deduped, the launched app excluded.
// ToDo 192: cap the set at 50. Installing EVERY .prc now in testapp/
// (88 files after the PalmDB additions) exceeds the nominal 8 MiB
// storage heap, so MemHeapFreeBytes(storage) reports 0 free and
// Froggy raises its Out-of-memory alert -- a condition no real
// 8 MiB device could reach, not the heap-layout behaviour under
// test. The cap keeps the intended ~50-database phone condition
// stable as testapp/ grows.
// 2026-12-12: the first 50 alphabetically now include the large
// 2026-12-12 PalmDB additions (Chuzzle 1.9 MB, CandyTrain 0.5 MB,
// AcidFreeCell 0.5 MB...), so even 50 files exceed the capacity
// once the built-in databases are counted. Skip files that would
// push the installed total past the cap and keep scanning, so the
// set stays ~50 databases with real free space, as on the phone.
// User instruction 2026-12-12: leave about 500 KB free, dropping
// long-installed apps that almost never show problems (the same
// set rotated out of the monkey-test targets that day) to make
// room for the newer additions. The cap below lands the storage
// free figure near 500 KB once built-in databases are counted.
// 2026-12-15 (internal 265 regression NG, test-side): the plain
// alphabetical fill broke when the 32 PalmDB additions of
// 2026-12-15 landed -- the A-D starters are large, so the cap was
// reached at 40 installed files (45 databases with built-ins)
// and the "~50 databases" check failed deterministically. The
// product change in internal 265 was only the $A408 trap, so
// this is fixture selection, not a heap-layout regression. The
// selection below guarantees both phone conditions at once as
// testapp/ keeps growing: reserve the 50 smallest real apps
// (>= 16 KB, so the tiny synthetic probes do not pad the count),
// then swap in larger unselected apps (largest first, replacing
// the smallest selected one that keeps the total within the
// cap) until the total sits just under the cap. Count stays 50
// and the free figure stays near 500 KB regardless of which
// large files future additions bring.
const PHONE_EXCLUDED = new Set([
  'Bang.prc', 'Butterfly.prc', 'ChangeName.prc', 'Climb2002.prc',
  'GundamFortune.prc', 'Hanoi.prc', 'MiniGolf.prc',
  'NapalmRacing.prc', 'Planetarium.prc', 'Rotation.prc',
]);
const PHONE_INSTALL_CAP = Math.floor(7.45 * 1024 * 1024);
const PHONE_INSTALL_COUNT = 50;
const PHONE_MIN_APP_BYTES = 16 * 1024;
const { parsePrc } = require('../prcloader.js');
function phoneInstallSet(excludeFile) {
  const seen = new Set();
  const candidates = [];
  for (const dir of [path.join(__dirname, '../testapp'), path.join(__dirname, '../testapp/real'), path.join(__dirname, '../bundleApp')]) {
    for (const f of fs.readdirSync(dir).sort()) {
      if (!/\.prc$/i.test(f) || f === excludeFile || PHONE_EXCLUDED.has(f)) continue;
      const bytes = new Uint8Array(fs.readFileSync(path.join(dir, f)));
      if (bytes.length < PHONE_MIN_APP_BYTES) continue;
      let prc; try { prc = parsePrc(bytes); } catch (e) { continue; }
      const key = prc.name + '|' + prc.type + '|' + prc.creator;
      if (seen.has(key)) continue;
      seen.add(key); candidates.push({ file: f, bytes });
    }
  }
  const bySize = (a, b) => a.bytes.length - b.bytes.length || (a.file < b.file ? -1 : 1);
  candidates.sort(bySize);
  const selected = new Set(candidates.slice(0, PHONE_INSTALL_COUNT));
  let installedBytes = 0;
  for (const c of selected) installedBytes += c.bytes.length;
  const rest = candidates.slice(PHONE_INSTALL_COUNT)
    .sort((a, b) => b.bytes.length - a.bytes.length || (a.file < b.file ? -1 : 1));
  for (const cand of rest) {
    const smallestFirst = [...selected].sort(bySize);
    for (const out of smallestFirst) {
      if (installedBytes - out.bytes.length + cand.bytes.length <= PHONE_INSTALL_CAP) {
        selected.delete(out); selected.add(cand);
        installedBytes += cand.bytes.length - out.bytes.length;
        break;
      }
    }
  }
  return [...selected].sort((a, b) => (a.file < b.file ? -1 : 1)).map(c => c.bytes);
}
function maxFreeBlock(p) {
  let max = 0;
  for (const b of p.heap.blocks) if (!b.used && b.size > max) max = b.size;
  return max;
}

{
  const c = new CPU68K();
  const p = new PalmOS(c);
  launchApp(c, p, new Uint8Array(fs.readFileSync(path.join(__dirname, '../testapp/Froggy.prc'))),
    { systemBytes, installedApps: phoneInstallSet('Froggy.prc') });
  check('Froggy (phone-like) sees ~50 databases', p.databases.length >= 50,
    'dbs=' + p.databases.length);
  // ToDo 641: this is the INTERNAL 8 MiB arena headroom, not the
  // app-facing free figure (4 MiB LocalStorage capacity / residual
  // model, ToDo 474). It only measures how full the allocation
  // arena is with the phone-like install set.
  const arenaHeadroom = 0x800000 - p._storageUsedBytes();
  check('Froggy (phone-like) internal arena headroom is about 500 KB',
    arenaHeadroom >= 400 * 1024 && arenaHeadroom <= 650 * 1024,
    'headroom=' + arenaHeadroom);
  let n = 0;
  while (n < 6000000 && !c.halted && !p.appExited && !c.error && !p.lastAlert &&
         !(p.activeForm && p.activeForm.id === 1000 && (p.callCounts.get(0xA11D) || 0) >= 1)) { c.step(); n++; }
  check('Froggy (phone-like) shows NO Out-of-memory alert (2001)', p.lastAlert === null || p.lastAlert === undefined,
    'lastAlert=' + p.lastAlert);
  check('Froggy (phone-like) creates its work resource (DmNewResource)', (p.callCounts.get(0xA06C) || 0) >= 1,
    'calls=' + (p.callCounts.get(0xA06C) || 0));
  check('Froggy (phone-like) reaches its event loop', (p.callCounts.get(0xA11D) || 0) > 0,
    'EvtGetEvent calls=' + (p.callCounts.get(0xA11D) || 0));
  check('Froggy (phone-like) opens its main form', !!(p.activeForm && p.activeForm.id === 1000),
    'form=' + (p.activeForm && p.activeForm.id));
  check('Froggy (phone-like) leaves the dynamic heap usable (largest free block > 26240)',
    maxFreeBlock(p) > 26240, 'maxFree=' + maxFreeBlock(p));
  check('Froggy (phone-like) has no cpu error', !c.error, c.error || '');
}

{
  const c = new CPU68K();
  const p = new PalmOS(c);
  launchApp(c, p, new Uint8Array(fs.readFileSync(path.join(__dirname, '../testapp/Galax.prc'))),
    { systemBytes, installedApps: phoneInstallSet('Galax.prc') });
  let n = 0;
  while (n < 6000000 && !c.halted && !p.appExited && !c.error && !p.lastAlert) { c.step(); n++; }
  check('Galax (phone-like) shows no alert during boot', p.lastAlert === null || p.lastAlert === undefined,
    'lastAlert=' + p.lastAlert);
  check('Galax (phone-like) reaches its title form', !!(p.activeForm && p.activeForm.id === 1000),
    'form=' + (p.activeForm && p.activeForm.id));
  check('Galax (phone-like) leaves the dynamic heap usable (largest free block > 65536)',
    maxFreeBlock(p) > 65536, 'maxFree=' + maxFreeBlock(p));
  check('Galax (phone-like) has no cpu error', !c.error, c.error || '');
}

console.log(fails === 0 ? 'MEMHEAP-LAYOUT ALL PASS' : ('MEMHEAP-LAYOUT FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
