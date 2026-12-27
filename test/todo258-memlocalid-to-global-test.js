require('./fixture-guard').need('testapp/Tetravex.prc');
'use strict';
/*
 * ToDo 258 (§4-374): MemLocalIDToGlobal must return a HANDLE for a
 * handle-kind LocalID, not the chunk pointer.
 *
 * Documented prototypes (MemoryMgr.h, Palm OS 3.5 SDK):
 *   MemPtr      MemLocalIDToGlobal(LocalID local, UInt16 cardNo)
 *   LocalIDKind MemLocalIDKind(LocalID local)
 *   LocalID     MemHandleToLocalID(MemHandle h)
 * The Programmer's Companion (Memory chapter, "Local ID
 * Structures") states MemLocalIDToGlobal "converts a local ID
 * and card number to a pointer or handle" -- the result kind
 * follows the LocalID kind (memIDPtr / memIDHandle). In Parm's
 * LocalID model a movable chunk's LocalID is its master-pointer
 * cell (MemHandleToLocalID returns the cell, DmRecordInfo's
 * chunkID is the cell, MemLocalIDKind(cell) is memIDHandle), so
 * MemLocalIDToGlobal(cell) must return the cell itself -- the
 * handle -- while MemLocalIDToPtr(cell) is the call that
 * resolves it to the chunk address.
 *
 * Parm returned the chunk address instead. Tetravex's exit path
 * walks its prefs database records exactly through this API:
 * DmRecordInfo -> chunkID, MemLocalIDToGlobal -> handle,
 * MemLocalIDKind == memIDHandle, MemHandleLock(handle), and on
 * appStopEvent it unlocks in a loop
 *   while (MemHandleLockCount(h)) MemHandleUnlock(h);
 * With h being the chunk address, MemHandleLock returned NULL
 * and MemHandleLockCount returned 0xFFFF (invalid handle)
 * forever, so the unlock loop never terminated and the app
 * hung on exit (user report 2026-12-17; also the 18 Tetravex
 * pseudo-hangs in the internal-279 1M-input monkey run).
 *
 * The same fix also un-broke every app that locks its AppInfo
 * block through DmGetAppInfoID -> MemLocalIDToGlobal ->
 * MemHandleLock (Memo Pad's sortOrder, DayNotez's category
 * labels): with the old chunk-address return the lock gave
 * NULL, so Memo read sortOrder as 0/Manual and DayNotez saw no
 * category labels. The AppInfo case below pins that path
 * directly against MemoDB (category names + sortOrder=1
 * readable through the returned handle).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const SCR = 0x60000;
function call(palm, trap, args) {
  const cpu = palm.cpu;
  cpu.a[7] = SCR;
  let off = 0;
  for (const a of args) { cpu.w32(SCR + off, a >>> 0); off += 4; }
  palm.traps[trap](palm);
  return cpu.a[0] >>> 0; // pointer returns land in A0
}
function callD(palm, trap, args) {
  call(palm, trap, args);
  return palm.cpu.d[0] | 0;
}

// ---- unit: handle-kind LocalID round-trips to the handle ----
{
  const palm = new PalmOS(new CPU68K());
  const h = call(palm, 0xA01E, [64]); // MemHandleNew(64)
  check('MemHandleNew returns a handle', h !== 0, 'h=0x' + h.toString(16));
  const local = callD(palm, 0xA020, [h]) >>> 0; // MemHandleToLocalID
  check('MemHandleToLocalID is the cell', local === h,
    'local=0x' + local.toString(16));
  check('MemLocalIDKind(cell) is memIDHandle',
    callD(palm, 0xA024, [local]) === 1);
  const global = call(palm, 0xA023, [local, 0]); // MemLocalIDToGlobal
  check('MemLocalIDToGlobal(handle LocalID) returns the handle',
    global === h, 'global=0x' + global.toString(16));
  const ptr = call(palm, 0xA025, [local, 0]); // MemLocalIDToPtr
  check('MemLocalIDToPtr(cell) resolves to the chunk address',
    ptr !== 0 && ptr !== h && palm.cpu.r32(h) === ptr,
    'ptr=0x' + ptr.toString(16));
  // The Tetravex unlock loop against the returned handle ends.
  const locked = call(palm, 0xA021, [global]); // MemHandleLock
  check('MemHandleLock(global) locks the chunk', locked === ptr);
  let spins = 0;
  while (callD(palm, 0xA01F, [global]) !== 0 && spins < 10) { // LockCount
    callD(palm, 0xA022, [global]); // MemHandleUnlock
    spins++;
  }
  check('unlock-until-zero loop terminates', spins === 1, 'spins=' + spins);
  // Pointer-kind LocalIDs and unknown values pass through as-is.
  check('MemLocalIDToGlobal(chunk address) returns it unchanged',
    call(palm, 0xA023, [ptr, 0]) === ptr);
  check('MemLocalIDToGlobal(NULL) is NULL',
    call(palm, 0xA023, [0, 0]) === 0);
}

// ---- AppInfo path: DmGetAppInfoID -> ToGlobal -> HandleLock ----
// The route Memo Pad / DayNotez take to their category labels
// and (Memo) sortOrder. DmGetAppInfoID ($A07C) returns the
// AppInfo LocalID in D0; MemLocalIDToGlobal must hand back the
// handle so MemHandleLock can lock the block.
{
  const ROOT = path.join(__dirname, '..');
  const SYS = fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'));
  const MEMO = fs.readFileSync(path.join(ROOT, 'bundleApp/MemoPad.prc'));
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const run = virtualRun(cpu, palm, { base: 0 });
  launchApp(cpu, palm, MEMO, { systemBytes: SYS });
  run(25000000);
  const db = palm.databases.find(d => d.name === 'MemoDB');
  const dbRef = [...palm.openDbs.entries()].find(([, d]) => d === db)[0];
  const appInfoID = callD(palm, 0xA07C, [dbRef]) >>> 0; // DmGetAppInfoID
  check('DmGetAppInfoID returns the AppInfo LocalID',
    appInfoID !== 0 && appInfoID === db.appInfoCell,
    'id=0x' + appInfoID.toString(16));
  check('AppInfo LocalID kind is memIDHandle',
    callD(palm, 0xA024, [appInfoID]) === 1); // MemLocalIDKind
  const handle = call(palm, 0xA023, [appInfoID, 0]); // MemLocalIDToGlobal
  check('MemLocalIDToGlobal(AppInfoID) returns the handle',
    handle === appInfoID, 'handle=0x' + handle.toString(16));
  const ptr = call(palm, 0xA021, [handle]); // MemHandleLock
  const blk = palm.heap.blockForCell(db.appInfoCell);
  check('MemHandleLock(AppInfo handle) locks the block (not NULL)',
    ptr !== 0 && blk && ptr === blk.addr, 'ptr=0x' + ptr.toString(16));
  if (ptr) {
    // AppInfoType layout: renamedCategories UInt16 at +0, then
    // 16 category labels of 16 bytes each from +2; Memo's
    // sortOrder byte sits at +280 on this fixture
    // (0 = Manual, 1 = Alphabetic; fresh MemoDB is Alphabetic).
    const label = (i) => palm.readStr(ptr + 2 + i * 16, 16);
    check('category labels readable through the locked AppInfo',
      label(0) === 'Unfiled' && label(1) === 'Business' && label(2) === 'Personal',
      JSON.stringify([label(0), label(1), label(2)]));
    check('Memo sortOrder readable through the locked AppInfo (=1 Alphabetic)',
      cpu.mem[ptr + 280] === 1, 'sortOrder=' + cpu.mem[ptr + 280]);
  }
  callD(palm, 0xA022, [handle]); // MemHandleUnlock
  check('AppInfo handle unlocks back to zero',
    callD(palm, 0xA01F, [handle]) === 0); // MemHandleLockCount
  check('no unimplemented traps / error log entries (AppInfo path)',
    palm.trapLog.length === 0 && palm.errorLog.length === 0,
    JSON.stringify(palm.trapLog).slice(0, 200));
}

// ---- Tetravex itself: HOME (appStopEvent) exits cleanly ----
{
  const ROOT = path.join(__dirname, '..');
  const SYS = fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'));
  const MEMO = fs.readFileSync(path.join(ROOT, 'bundleApp/MemoPad.prc'));
  const TV = fs.readFileSync(path.join(ROOT, 'testapp/Tetravex.prc'));
  const PEN = 0xFF0000;
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const run = virtualRun(cpu, palm, { base: 0 });
  launchApp(cpu, palm, TV, {
    systemBytes: SYS, installedApps: [MEMO, TV], embeddedApps: [MEMO],
  });
  run(5000000);
  // Dismiss the startup dialog (form 1400, OK button at 64,140 36x12).
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, 82); cpu.w16(PEN + 4, 146);
  run(1000000);
  cpu.mem[PEN] = 0; cpu.w16(PEN + 2, 82); cpu.w16(PEN + 4, 146);
  run(5000000);
  check('Tetravex reaches its game form (1000)',
    !!palm.activeForm && palm.activeForm.id === 1000 && !palm.appExited,
    'form=' + (palm.activeForm && palm.activeForm.id));
  const unlocksBefore = palm.callCounts.get(0xA022) || 0;
  cpu.mem[PEN + 6] = 1; run(2000000); // HOME button register
  cpu.mem[PEN + 6] = 0; run(10000000);
  const unlocks = (palm.callCounts.get(0xA022) || 0) - unlocksBefore;
  check('Tetravex exits on HOME instead of hanging',
    palm.appExited === true && !cpu.error,
    'exited=' + palm.appExited + ' err=' + cpu.error +
    ' pc=0x' + cpu.pc.toString(16));
  check('exit unlock loop is bounded', unlocks < 100,
    'MemHandleUnlock x' + unlocks);
  check('no unimplemented traps / error log entries',
    palm.trapLog.length === 0 && palm.errorLog.length === 0,
    JSON.stringify(palm.trapLog).slice(0, 200));
}

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
