'use strict';
/* ToDo 531-534: internal 359 monkey rerun (980,000 inputs) residuals.
 *
 * 531 Cryptos first fault + chain: LexSpell's EvtGetEvent trap
 * patch lives in a 236-byte dynamic-heap chunk whose header names
 * its globals by absolute heap address. The recreate switch copied
 * only the body to storage, leaving stale pointers into the next
 * app's heap (Cryptos jumped into string data), and fault recovery
 * then carried corrupted resident pointers across 183 faults.
 * Fixes pinned here: heap-chunk patches carry their chunk (and
 * referenced same-owner chunks) at original addresses across a
 * recreate, or drop; a top-level CPU fault blocks resetAppSession
 * and sanitizes pointer-bearing resident state on export.
 *
 * 532 Callback address validation: PocketDoan's notify subcall got
 * Giraffe's same-ID form from FrmGetFormPtr and set its handler on
 * it (119 Giraffe callback faults executing a heap alphabet
 * table). _formById is owner-exact, FrmSetEventHandler refuses a
 * foreign caller, and call68k/call68kArgs refuse stack/low/odd/IO
 * entry addresses instead of executing data.
 *
 * 533/534 are classification-only (VehicleLog/ChordPad divide by a
 * zero record field / zero pen-derived width in app code; NeoCal
 * hang replay) and have no code change to pin here. */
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

// --- 532: callback entry validation ---
{
  const { cpu, palm } = boot(path.join(__dirname, '../bundleApp/MemoPad.prc'));
  const before = palm.errorLog.length;
  check('stack callback refused', palm.call68k(0xEFD04, 0) === 0 &&
    /not code/.test(palm.lastCbError || ''), palm.lastCbError);
  check('odd callback refused', palm.call68kArgs(0x100001, []) === 0);
  check('low callback refused', palm.call68k(0x100, 0) === 0);
  check('framebuffer callback refused', palm.call68k(0xF00000, 0) === 0);
  check('refusals logged as callback errors',
    palm.errorLog.length > before &&
    palm.errorLog.some(e => e.kind === 'callback'));
  check('cpu not faulted by refused callbacks', !cpu.error);
}

// --- 532: form ID is owner-exact ---
{
  const { palm } = boot(path.join(__dirname, '../bundleApp/MemoPad.prc'));
  const form = palm.activeForm;
  check('own form found by ID', !!form &&
    palm._formById(form.id, palm.appDb) === form);
  const foreign = { name: 'Foreign', type: 'appl', creator: 'Frrr',
    localId: 0x777000 };
  check('foreign owner does not get same-ID form',
    palm._formById(form.id, foreign) === null);
}

// --- 531: fault isolation ---
{
  const { cpu, palm } = boot(path.join(__dirname, '../bundleApp/MemoPad.prc'));
  palm._installTrapPatch(0xA11D, 0x100100);
  palm.notifyRegs = [{ cardNo: 0, dbID: 1, type: 1, cb: 0x100100,
    prio: 0, userData: 0, dbName: 'MemoPad', dbType: 0, dbCreator: 0 }];
  cpu.error = 'synthetic fault';
  palm.checkCpuError();
  check('fault marks session faulted', palm._sessionFaulted === true);
  const can = palm.canResetAppSession({});
  check('resetAppSession blocked after fault',
    !can.ok && can.reasons.includes('cpu-fault'), can.reasons.join(','));
  const state = palm.exportResidentState();
  check('fault export drops trap patches', state.trapPatches.length === 0);
  check('fault export downgrades notify cb to PilotMain',
    state.notifyRegs.every(r => r.cb === 0));
  check('fault export marked sanitized', state.faultSanitized === true);
}

// --- 531: heap-chunk trap patch carries at original address ---
{
  const { cpu, palm } = boot(path.join(__dirname, '../bundleApp/MemoPad.prc'));
  // A LexSpell-shaped patch: heap chunk, header pointer to a
  // same-owner globals chunk, entry at +36.
  const globals = palm.heap.alloc(64, { ownerKind: 'resident',
    ownerDb: palm._dbIdentity(palm.appDb), provenance: 'a5-globals' });
  cpu.w32(globals, 0x12345678);
  const chunk = palm.heap.alloc(236, { ownerKind: 'resident',
    ownerDb: palm._dbIdentity(palm.appDb), provenance: 'app-session' });
  cpu.w32(chunk, globals); // header pointer, absolute
  cpu.w16(chunk + 36, 0x4E75); // RTS entry
  const proc = chunk + 36;
  palm._installTrapPatch(0xA11D, proc);
  const exported = palm.exportTrapPatches();
  const entry = exported.find(e => e.trap === 0xA11D);
  check('heap patch exported with heapChunks',
    !!entry && Array.isArray(entry.heapChunks) &&
    entry.heapChunks.some(h => h.addr === chunk) &&
    entry.heapChunks.some(h => h.addr === globals),
    entry && entry.heapChunks && entry.heapChunks.map(h => h.addr.toString(16)).join(','));
  // Recreate: fresh instance, import before launch.
  const cpu2 = new CPU68K();
  const palm2 = new PalmOS(cpu2);
  palm2.importTrapPatches(exported);
  check('patch reinstalled at original proc address',
    palm2._trapOverrides.get(0xA11D) === proc,
    '0x' + (palm2._trapOverrides.get(0xA11D) || 0).toString(16));
  check('patch header pointer still names carried globals',
    cpu2.r32(chunk) === globals && cpu2.r32(globals) === 0x12345678);
  check('patch entry bytes carried', cpu2.r16(proc) === 0x4E75);
}

console.log(fails ? `FAILURES ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
