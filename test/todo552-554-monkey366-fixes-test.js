'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* ToDo 552-554: internal 366 monkey-test (合計1,000,000入力) fixes.
 *
 * 552 Hex Mine CPU fault 38 + abnormal exit 35: the licence
 * dialog's Quit button makes the form handler ErrThrow
 * (void ErrThrow(Int32 err), SDK 3.5 ErrorMgr.h) after
 * FrmDoDialog returns; the throw long-jumps past the parked
 * handler callback frame to PilotMain's ErrCatch, PilotMain
 * cleans up and returns through the app-exit sentinel.
 * _cbRun consumed that exit as the callback's own completion
 * (ToDo 542 subcall rule) and revived the event loop after
 * forms/globals were freed. A long-jump landing shallower
 * than the callback's outer frame now marks a genuine
 * foreground exit and is not consumed.
 *
 * 553 EtchSketch halt 152 (SysFatalAlert: Out of Memory 2):
 * NSBasic deletes its NSBasic..pdb temp resource database at
 * restart (Err DmDeleteDatabase(UInt16 cardNo, LocalID dbID),
 * SDK 3.5 DataMgr.h). Parm's carried-open-resource-DB keeper
 * ref (internal resident ref left by a host switch) blocked
 * the delete, so the recreate failed dmErrAlreadyExists and
 * DmNewResource('Data',128) collided with the stale resource.
 * Internal refs no longer block deletion; a guest-open
 * database still refuses with dmErrDatabaseOpen.
 *
 * 554 Origami On The Go unimplemented trap $A348 (9 calls):
 * SDK 3.5 CoreTraps.h sysTrapSysReserved3 0xA348; SDK 5r4
 * renamed the slot sysTrapFileSystemDispatch (OS 4+ VFS).
 * Parm (OS 3.5, no expansion-card filesystem) returns
 * vfsErrVolumeBadRef instead of logging unimplemented.
 * Trap count 739 -> 740.
 *
 * Classification-only, no code change: Astro app errors
 * 2,792 (companion app 'math' creator ASTM not installed),
 * leonardo-en library-unavailable 504 (zenitive.prc shared
 * library not installed; shared libraries unsupported),
 * miniMusic divide-by-zero 2 (callback, app-side),
 * EasyAddress abnormal 13 (OS 4 required, known). */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const SYS = new Uint8Array(fs.readFileSync(
  path.join(__dirname, '../bundleApp/System.prc')));
const PEN = 0xFF0000;
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function boot(file) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(file)),
    { systemBytes: SYS });
  runIdle(cpu, palm, 2000000);
  return { cpu, palm };
}
function runIdle(cpu, palm, max) {
  let done = 0, idle = 0;
  while (done < max && !cpu.error && !palm.appExited) {
    const c = Math.min(50000, max - done);
    for (let i = 0; i < c; i++) {
      try { cpu.step(); } catch (e) { if (!cpu.error) cpu.error = e.message; break; }
      if (cpu.halted || palm.appExited) break;
    }
    done += c;
    if (cpu.suspended) { if (++idle >= 2) break; } else idle = 0;
  }
}
function tap(cpu, palm, x, y) {
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  runIdle(cpu, palm, 450000);
  cpu.mem[PEN] = 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  runIdle(cpu, palm, 450000);
}

// --- 552: Hex Mine Quit is a genuine foreground exit ---
{
  const { cpu, palm } = boot(path.join(__dirname, '../testapp/HexMine.prc'));
  check('Hex Mine licence dialog up', palm.activeForm && palm.activeForm.id === 2006,
    palm.activeForm && palm.activeForm.id);
  tap(cpu, palm, 105, 150); // Quit
  check('Quit exits the app (not consumed as callback completion)',
    palm.appExited === true && cpu.halted === true,
    'exited=' + palm.appExited + ' halted=' + cpu.halted);
  check('Quit exit code 0, no CPU fault',
    palm.exitCode === 0 && !cpu.error,
    'exitCode=' + palm.exitCode + ' err=' + cpu.error);
  check('no callback error logged on Quit',
    !palm.errorLog.some(e => e.kind === 'callback'),
    palm.errorLog.map(e => e.kind + ':' + e.detail).join(';'));
}
{
  const { cpu, palm } = boot(path.join(__dirname, '../testapp/HexMine.prc'));
  tap(cpu, palm, 50, 150); // Agree
  check('Agree reaches main form 8999, app still running',
    palm.activeForm && palm.activeForm.id === 8999 && !palm.appExited && !cpu.error,
    'form=' + (palm.activeForm && palm.activeForm.id) + ' err=' + cpu.error);
}

// --- 553: DmDeleteDatabase vs internal/guest open refs ---
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  const SP = 0x2F0000;
  const call = (trap, setup) => {
    cpu.a[7] = SP;
    for (let i = 0; i < 40; i++) cpu.w8(SP + i, 0);
    if (setup) setup();
    palm.traps[trap](palm);
    return cpu.d[0] & 0xFFFF;
  };
  const FCC = (s) => { let v = 0; for (const c of s) v = ((v << 8) | c.charCodeAt(0)) >>> 0; return v; };
  // Carried keeper ref only: delete succeeds.
  const db1 = palm._createDb('NSBasic..pdb', FCC('nsba'), FCC('RsRc'), true);
  const keeper = palm._openDb(db1, { ownerKind: 'resident',
    ownerDb: palm._dbIdentity(db1), provenance: 'carried-open-resource-db' });
  check('keeper ref open', !!keeper && db1.openCount === 1);
  let r = call(0xA042, () => { cpu.w16(SP, 0); cpu.w32(SP + 2, db1.localId); });
  check('DmDeleteDatabase succeeds with only a carried keeper ref',
    r === 0 && !palm.databases.includes(db1), 'err=0x' + r.toString(16));
  // Guest-open: delete refuses dmErrDatabaseOpen (0x0205).
  const db2 = palm._createDb('GuestOpenDB', FCC('TEST'), FCC('DATA'), false);
  const guest = palm._guestOpenDb(db2, 3);
  check('guest ref open', !!guest && db2.openCount === 1);
  r = call(0xA042, () => { cpu.w16(SP, 0); cpu.w32(SP + 2, db2.localId); });
  check('DmDeleteDatabase refuses guest-open db with dmErrDatabaseOpen',
    r === 0x0205 && palm.databases.includes(db2), 'err=0x' + r.toString(16));
  // After guest close, delete succeeds.
  r = call(0xA04A, () => cpu.w32(SP, guest));
  check('DmCloseDatabase ok', r === 0, 'err=0x' + r.toString(16));
  r = call(0xA042, () => { cpu.w16(SP, 0); cpu.w32(SP + 2, db2.localId); });
  check('DmDeleteDatabase succeeds after guest close',
    r === 0 && !palm.databases.includes(db2), 'err=0x' + r.toString(16));
}

// --- 554: $A348 SysReserved3/FileSystemDispatch ---
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  check('SysReserved3 trap handler exists',
    typeof palm.traps[0xA348] === 'function');
  check('implemented trap count matches source definitions',
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);
  cpu.a[7] = 0x2F0000;
  cpu.w16(cpu.a[7], 0); cpu.w32(cpu.a[7] + 2, 0);
  cpu.d[0] = 0xDEADBEEF;
  palm.traps[0xA348](palm);
  check('$A348 returns vfsErrVolumeBadRef (0x2A0E)',
    (cpu.d[0] & 0xFFFF) === 0x2A0E, 'd0=0x' + (cpu.d[0] >>> 0).toString(16));
  check('no error logged for $A348', palm.errorLog.length === 0,
    palm.errorLog.length);
}

console.log(fails ? `FAILURES ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
