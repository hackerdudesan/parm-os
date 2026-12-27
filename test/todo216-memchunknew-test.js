'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 216: $A011 MemChunkNew (AcidFreeCell, surfaced in the
 * internal 242/245 monkey runs; user instruction 2026-12-13
 * 「未実装トラップは実装して」).
 *
 * Documented prototype (Palm OS SDK Reference, Memory Manager,
 * "Functions for System Use Only"; MemoryMgr.h):
 *   MemPtr MemChunkNew(UInt16 heapID, UInt32 size,
 *                      UInt16 attributes)
 * Stack layout: heapID word @0, size long @2, attributes word
 * @6. Attributes: owner ID in the low byte, memNewChunkFlag*
 * bits above it (PreLock 0x0100, NonMovable 0x0200, AtStart
 * 0x0400, AtEnd 0x0800, AllowLarge 0x1000).
 *
 * AcidFreeCell's large-malloc wrapper calls
 * MemChunkNew(0, size, memOwnerID | AllowLarge) and then
 * MemHandleLock on the result, so a movable chunk must come
 * back as its handle cell. Its memOwnerID comes from
 * SysAppInfoType+28, which Parm left 0 (the system owner);
 * SysAppStartup now stamps a nonzero owner ID there.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm._setScreenMode(8, true);

// Direct trap dispatch through the stack ABI (A7 at arg 1).
const scratch = 0x80000;
function callTrap(word, words) {
  words.forEach((w, i) => cpu.w16(scratch + i * 2, w & 0xFFFF));
  cpu.a[7] = scratch;
  cpu.pc = scratch + 0x100;
  cpu.d[0] = 0x5A5A;
  palm.dispatch(word & 0xFFF);
  return cpu.d[0] >>> 0;
}
const hi = (v) => (v >>> 16) & 0xFFFF, lo = (v) => v & 0xFFFF;
// MemChunkNew(heapID, size, attributes)
const chunkNew = (heapID, size, attr) =>
  callTrap(0xA011, [heapID, hi(size), lo(size), attr]);

check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);
check('trap name resolves', trapName(0xA011) === 'MemChunkNew', trapName(0xA011));

// ---- movable chunk (AcidFreeCell shape: owner | AllowLarge) ----
{
  const h = chunkNew(0, 20756, 2 | 0x1000);
  check('movable MemChunkNew returns a handle cell', h !== 0 && cpu.r32(h) !== 0,
    'h=0x' + h.toString(16));
  const p = callTrap(0xA021, [hi(h), lo(h)]); // MemHandleLock
  check('MemHandleLock on the result returns the chunk pointer',
    p !== 0 && p === cpu.r32(h), 'p=0x' + p.toString(16));
  check('chunk size is the requested size',
    callTrap(0xA016, [hi(p), lo(p)]) === 20756); // MemPtrSize
  check('owner byte is recorded',
    callTrap(0xA017, [hi(p), lo(p)]) === 2); // MemPtrOwner
  check('dynamic heap chunk is not data storage',
    callTrap(0xA36F, [hi(p), lo(p)]) === 0); // MemPtrDataStorage
  check('MemPtrRecoverHandle returns the cell',
    callTrap(0xA014, [hi(p), lo(p)]) === h);
  cpu.w32(p, 0xDEADBEEF);
  check('chunk is writable', (cpu.r32(p) >>> 0) === 0xDEADBEEF);
  check('MemHandleUnlock succeeds',
    (callTrap(0xA022, [hi(h), lo(h)]) & 0xFFFF) === 0);
  check('MemHandleFree succeeds',
    (callTrap(0xA02B, [hi(h), lo(h)]) & 0xFFFF) === 0);
}

// ---- nonmovable chunk: pointer return, owner 0 = system ----
{
  const p = chunkNew(0, 664, 0x0200); // NonMovable, owner 0
  check('nonmovable MemChunkNew returns the chunk pointer',
    p !== 0 && palm.heap._find(p) !== undefined, 'p=0x' + p.toString(16));
  check('nonmovable chunk has no handle',
    callTrap(0xA014, [hi(p), lo(p)]) === 0); // MemPtrRecoverHandle
  const b = palm.heap._find(p);
  check('owner 0 chunk is system-owned', !!b && b.systemOwned === true);
  check('MemChunkFree by pointer succeeds',
    (callTrap(0xA012, [hi(p), lo(p)]) & 0xFFFF) === 0);
}

// ---- PreLock + free by handle cell through MemChunkFree ----
{
  const h = chunkNew(0, 128, 3 | 0x0100); // owner 3, PreLock, movable
  const p = cpu.r32(h);
  check('PreLock chunk starts locked', (palm.lockCounts.get(p) || 0) === 1);
  check('MemChunkFree by handle cell succeeds',
    (callTrap(0xA012, [hi(h), lo(h)]) & 0xFFFF) === 0);
  check('locks are cleared on free', !palm.lockCounts.has(p));
}

// ---- storage heap ----
{
  const p = chunkNew(1, 256, 2 | 0x0200); // storage, nonmovable
  check('storage-heap chunk allocates', p !== 0, 'p=0x' + p.toString(16));
  check('storage chunk reports data storage',
    callTrap(0xA36F, [hi(p), lo(p)]) === 1); // MemPtrDataStorage
  check('storage chunk reports heap 1',
    callTrap(0xA018, [hi(p), lo(p)]) === 1); // MemPtrHeapID
  check('storage chunk frees',
    (callTrap(0xA012, [hi(p), lo(p)]) & 0xFFFF) === 0);
}

// ---- invalid requests allocate nothing ----
check('zero size returns NULL', chunkNew(0, 0, 0x0200) === 0);
check('ROM heap returns NULL', chunkNew(2, 128, 0x0200) === 0);
check('unknown heap returns NULL', chunkNew(99, 128, 0x0200) === 0);
check('oversize returns NULL', chunkNew(0, 0x400000, 0x1200) === 0);
check('no unimplemented traps logged', palm.trapLog.length === 0,
  JSON.stringify(palm.trapLog));

// ---- AcidFreeCell end to end ----
{
  const ROOT = path.join(__dirname, '..');
  const load = f => new Uint8Array(fs.readFileSync(path.join(ROOT, f)));
  const SYS = load('bundleApp/System.prc');
  const EMB = [load('bundleApp/Launcher.prc'), load('testapp/AcidFreeCell.prc')];
  const cpu2 = new CPU68K(), palm2 = new PalmOS(cpu2);
  let vnow = Date.now();
  palm2.nowFn = () => vnow;
  palm2._setScreenMode(8, true);
  const run = (n) => {
    for (let i = 0; i < n && !cpu2.error; i++) {
      if (cpu2.suspended) { cpu2.step(); vnow += 5; i += 8191; continue; }
      try { cpu2.step(); } catch (e) { cpu2.error = e.message; break; }
      if ((i & 8191) === 0) vnow += 5;
      if (palm2.appExited) break;
    }
  };
  const runIdle = (max, min) => {
    let done = 0, idle = 0;
    while (done < max && !cpu2.error && !palm2.appExited) {
      const chunk = Math.min(50000, max - done);
      run(chunk); done += chunk;
      if (cpu2.suspended && done >= (min || 0)) { if (++idle >= 2) break; }
      else idle = 0;
    }
  };
  const PEN = 0xFF0000;
  const tap = (x, y) => {
    cpu2.mem[PEN] = 1; cpu2.w16(PEN + 2, x); cpu2.w16(PEN + 4, y);
    runIdle(500000, 60000);
    cpu2.mem[PEN] = 0;
    runIdle(500000, 60000);
  };
  launchApp(cpu2, palm2, EMB[1],
    { systemBytes: SYS, installedApps: EMB, embeddedApps: EMB });
  runIdle(2500000, 200000);
  check('SysAppInfo memOwnerID is nonzero',
    palm2.appInfoAddr !== 0 && cpu2.r16(palm2.appInfoAddr + 28) !== 0,
    'owner=' + (palm2.appInfoAddr && cpu2.r16(palm2.appInfoAddr + 28)));
  for (const [x, y] of [[80, 80], [20, 40], [140, 40], [80, 120], [40, 80]])
    tap(x, y);
  check('AcidFreeCell reaches its game form with no CPU fault',
    palm2.activeForm && palm2.activeForm.id === 1800 && !cpu2.error,
    'form=' + (palm2.activeForm && palm2.activeForm.id) + ' err=' + cpu2.error);
  check('AcidFreeCell hits no unimplemented traps',
    palm2.trapLog.length === 0, JSON.stringify(palm2.trapLog.slice(0, 3)));
  check('AcidFreeCell writes nothing into low RAM',
    cpu2.mem.slice(0, 0x2000).every(b => b === 0));
}

console.log(fails === 0 ? 'TODO216 ALL PASS' : ('TODO216 FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
