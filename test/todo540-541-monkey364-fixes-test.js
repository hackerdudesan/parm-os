'use strict';
/* ToDo 540-543: internal 364 monkey-test (1,000,000 inputs) fixes.
 *
 * 540 shard099 CPU-fault chain (MetrO first, then ChordPad /
 * EuroCoins / Giraffe / Launcher / Sea War / Sketchy in the same
 * shard, plus 474,968 library-dispatch $A9F0 calls in Sea War):
 * LexSpell's EvtGetEvent trap patch lives in a heap chunk and each
 * launch chains to the previous patch body by absolute address.
 * The resident-pointer promotion closure never scanned an already
 * resident middle link, and exportTrapPatches carried only the
 * live chunk's direct references, so the oldest patch body was
 * freed and its address reused by the next app's globals; the
 * chain then executed that data. Both walks are transitive now.
 *
 * 541 PocketDoan abnormal exits / stack execution (Kingdom's one
 * "other" was the same PocketDoan alarm handler misattributed):
 * sysAppLaunchFlagSubCall (0x0010) means the app is already
 * running and its globals are accessible (SDK 3.5 SystemMgr.h:
 * the flag tells launch code to keep the A5 pointer valid through
 * the call). SysAppStartup always built a fresh zeroed A5 world,
 * so the foreground DisplayAlarm handler lost the segment-table
 * pointer stored in its globals and jumped to a raw link-time
 * offset. A SubCall startup without NewGlobals now reuses the
 * live A5 world, and its SysAppExit does not free it.
 *
 * 542 Kingdom abnormal 1 (exitCode 0x200009): a parked subcall
 * handler returning through the app-exit sentinel set appExited
 * inside the callback; the host recorded the foreground app as
 * abnormally exited with the handler's D0. _cbRun consumes an
 * exit-sentinel hit as the callback's own completion.
 *
 * 543 Kingdom other 1 (PocketDoan proc alarm misattributed): a
 * procedure alarm is called directly with no SysAppStartup
 * entry, so a non-foreground owner with no saved A5 world ran
 * with A5=0 and read its jump table from low RAM. Delivery now
 * builds the owner's A5 world first.
 *
 * Classification-only residuals pinned by replay, no code change:
 * ChordPad divide-by-zero (NULL object pointer, no guard),
 * LexSpell globals overwritten by monkey-entered text, NeoCal
 * '0000' stack overwrite (ToDo 535), VehicleLog zero divisor,
 * DateBk5 halt, EasyAddress OS 4 requirement. */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const SYS = new Uint8Array(fs.readFileSync(
  path.join(__dirname, '../bundleApp/System.prc')));
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function boot(appFile) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(appFile)),
    { systemBytes: SYS });
  for (let i = 0; i < 3000000 && !cpu.error && !palm.appExited; i++) {
    cpu.step();
    if (cpu.suspended) break;
  }
  return { cpu, palm };
}

// --- 540: exportTrapPatches carries the whole patch chain ---
{
  const { cpu, palm } = boot(path.join(__dirname, '../bundleApp/MemoPad.prc'));
  const owner = palm._dbIdentity(palm.appDb);
  // Oldest body (session chunk), middle body (resident, chains to
  // oldest by an embedded absolute address at an unaligned
  // offset), live body (resident, chains to middle).
  const oldest = palm.heap.alloc(236, { ownerKind: 'session',
    ownerDb: owner, provenance: 'app-session' });
  cpu.w16(oldest + 36, 0x4E75);
  const middle = palm.heap.alloc(236, { ownerKind: 'resident',
    ownerDb: owner, provenance: 'app-session' });
  cpu.w32(middle + 2, oldest + 36); // embedded chain address
  cpu.w16(middle + 36, 0x4E75);
  const live = palm.heap.alloc(236, { ownerKind: 'resident',
    ownerDb: owner, provenance: 'app-session' });
  cpu.w32(live + 2, middle + 36);
  cpu.w16(live + 36, 0x4E75);
  palm._installTrapPatch(0xA11D, live + 36);
  const exported = palm.exportTrapPatches();
  const entry = exported.find(e => e.trap === 0xA11D);
  const carried = entry && entry.heapChunks
    ? entry.heapChunks.map(h => h.addr) : [];
  check('patch chain carried transitively (live+middle+oldest)',
    carried.includes(live) && carried.includes(middle) &&
    carried.includes(oldest),
    carried.map(a => '0x' + a.toString(16)).join(','));
  // Resident-pointer closure promotes the oldest (session) body
  // through the resident middle link.
  const pointers = palm._residentPointers();
  check('promotion closure reaches oldest patch body',
    pointers.some(p => p.action === 'promote' && p.target &&
      p.target.addr === oldest),
    pointers.filter(p => p.action === 'promote')
      .map(p => '0x' + p.target.addr.toString(16)).join(','));
  // Recreate import places every link at its original address.
  const cpu2 = new CPU68K();
  const palm2 = new PalmOS(cpu2);
  palm2.importTrapPatches(exported);
  check('chain reinstalled at original addresses',
    palm2._trapOverrides.get(0xA11D) === live + 36 &&
    cpu2.r32(live + 2) === middle + 36 &&
    cpu2.r32(middle + 2) === oldest + 36 &&
    cpu2.r16(oldest + 36) === 0x4E75);
}

// --- 541: SubCall SysAppStartup reuses the live A5 world ---
{
  const { cpu, palm } = boot(path.join(__dirname, '../testapp/PocketDoan.prc'));
  const a5 = cpu.a[5] >>> 0;
  const info = palm.appInfoAddr;
  const globalsBase = palm.globalsBase;
  check('PocketDoan booted with an A5 world', a5 !== 0 && !!info,
    'a5=0x' + a5.toString(16));
  // Marker in globals, as the segment-table pointer would be.
  const markerOff = -100;
  cpu.w32(a5 + markerOff, 0x12345678);
  // Simulate the foreground DisplayAlarm subcall entry: launch
  // context swapped, PilotMain re-entered via call68k. The app's
  // startup code calls SysAppStartup; with SubCall set it must
  // keep this A5 world (and its marker) instead of zeroing a
  // fresh one, and SysAppExit must not free it.
  const r = palm._launchSubcall(7, 0, 0x0010);
  check('subcall returned without CPU fault', !cpu.error,
    'r=0x' + (r >>> 0).toString(16) + ' err=' + cpu.error);
  check('A5 world preserved through subcall',
    (cpu.a[5] >>> 0) === a5 && palm.appInfoAddr === info &&
    palm.globalsBase === globalsBase);
  check('globals marker intact after subcall',
    cpu.r32(a5 + markerOff) === 0x12345678);
  check('globals chunk not freed by subcall SysAppExit',
    !!palm.heap._find(globalsBase) &&
    palm.heap._find(globalsBase).used);
  check('no callback error recorded for the subcall',
    !palm.errorLog.some(e => e.kind === 'callback'),
    palm.errorLog.filter(e => e.kind === 'callback')
      .map(e => e.detail).join(';'));
}

// --- 542: exit sentinel inside a callback is its completion ---
{
  const { cpu, palm } = boot(path.join(__dirname, '../bundleApp/MemoPad.prc'));
  const code = palm.heap.alloc(16, { provenance: 'test-code' });
  // moveq #7,d0 ; jmp 0x2000 (app-exit sentinel)
  [0x70, 0x07, 0x4E, 0xF9, 0x00, 0x00, 0x20, 0x00]
    .forEach((b, i) => cpu.w8(code + i, b));
  cpu.suspended = false;
  const r = palm.call68k(code, 0);
  check('callback exit-sentinel return consumed as completion',
    r === 7 && !palm.appExited && !cpu.halted,
    'r=' + r + ' exited=' + palm.appExited);
}

// --- 543: proc-alarm owner A5 world built on demand ---
{
  const { cpu, palm } = boot(path.join(__dirname, '../testapp/PocketDoan.prc'));
  const db = palm.appDb;
  cpu.a[5] = 0;
  db._savedA5 = 0;
  palm._ensureOwnerA5World(db);
  const a5 = cpu.a[5] >>> 0;
  check('owner A5 world built for proc alarm entry', a5 !== 0,
    'a5=0x' + a5.toString(16));
  check('jump table present in built world',
    cpu.r32(a5 + 32) !== 0,
    'jt=0x' + (cpu.r32(a5 + 32) >>> 0).toString(16));
  check('built world recorded as saved A5', db._savedA5 === a5);
}

console.log(fails ? `FAILURES ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
