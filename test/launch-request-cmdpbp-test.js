'use strict';
require('./fixture-guard').need('bundleApp/Datebook.prc');
/*
 * ToDo 129 (§4-196): a full app switch must carry cmd and cmdPBP.
 *
 * Documented prototypes (Palm OS 3.5 SDK, SystemMgr.h):
 *   Err SysUIAppSwitch(UInt16 cardNo, LocalID dbID, UInt16 cmd,
 *                      MemPtr cmdPBP)
 *   Err SysAppLaunch(UInt16 cardNo, LocalID dbID, UInt16 launchFlags,
 *                    UInt16 cmd, MemPtr cmdPBP, UInt32 *resultP)
 * sysAppLaunchCmdGoTo is 2 ("Launch and go to a particular record").
 * Its GoToParamsType block is 18 bytes: Int16 searchStrLen,
 * UInt16 dbCardNo, LocalID dbID, UInt16 recordNum, UInt16 matchPos,
 * UInt16 matchFieldNum, UInt32 matchCustom.
 *
 * Parm records a switch for the host to relaunch in a fresh
 * instance. The parameter block therefore has to be snapshotted at
 * trap time and materialized in the new heap; a GoTo dbID also has
 * to be remapped because Parm LocalIDs are per-instance values.
 * The Date2 case below pins the user-visible end of that path: the
 * requested appointment row is current/editing after relaunch.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { virtualRun } = require('./vclock.js');
const { launchApp } = require(path.join(BASE, 'prcloader.js'));
const REAL = path.join(BASE, 'bundleApp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const dateBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'Datebook.prc')));
const installed = [
  new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/Launcher.prc'))),
  dateBytes,
];
const PEN = 0xFF0000;
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

function bootDate(seed, launchRequest) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  if (seed) palm.importDataDbs(JSON.parse(JSON.stringify(seed)));
  launchApp(cpu, palm, dateBytes,
    { systemBytes, installedApps: installed, launchRequest: launchRequest || null });
  const api = { cpu, palm };
  api.run = virtualRun(cpu, palm);
  api.tap = (x, y) => {
    cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); api.run(400000);
    cpu.mem[PEN] = 0; api.run(400000);
  };
  api.type = (s) => {
    for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); api.run(200000); }
  };
  api.run(3000000);
  return api;
}

// ---- Date2 self-GoTo through launchRequest only ----
{
  const a = bootDate();
  a.tap(80, 44); // 10:00 row
  a.type('TARGET');
  a.tap(80, 80); // commit
  const db = a.palm.databases.find(d => d.name === 'DatebookDB');
  const targetIndex = db.records.findIndex(r => {
    const addr = a.cpu.r32(r.cell);
    let s = '';
    for (let i = 0; i < a.palm.heap.logicalSizeOf(addr); i++) {
      const c = a.cpu.r8(addr + i);
      s += (c >= 32 && c < 127) ? String.fromCharCode(c) : '.';
    }
    return s.includes('TARGET');
  });
  check('setup: TARGET appointment exists', targetIndex >= 0, 'index=' + targetIndex);
  const snapshot = a.palm.exportDataDbs();

  const pbp = a.palm.heap.alloc(18);
  for (let i = 0; i < 18; i++) a.cpu.w8(pbp + i, 0);
  a.cpu.w32(pbp + 4, db.localId);       // GoToParams.dbID
  a.cpu.w16(pbp + 8, targetIndex);      // GoToParams.recordNum
  a.cpu.w16(pbp + 10, 1);               // GoToParams.matchPos

  // Invoke SysUIAppSwitch(cardNo, own dbID, sysAppLaunchCmdGoTo, pbp)
  // with the documented stack layout.
  const sp = 0x0E0000;
  a.cpu.a[7] = sp;
  a.cpu.w16(sp, 0);
  a.cpu.w32(sp + 2, a.palm.appDb.localId);
  a.cpu.w16(sp + 6, 2);
  a.cpu.w32(sp + 8, pbp);
  a.palm.traps[0xA0A7](a.palm);
  const req = a.palm.launchRequest;
  check('SysUIAppSwitch records cmd 2', !!req && req.cmd === 2,
    req && ('cmd=' + req.cmd));
  check('SysUIAppSwitch snapshots the 18-byte GoTo block',
    !!req && !!req.cmdPBPBytes && req.cmdPBPBytes.length === 18,
    req && req.cmdPBPBytes && ('bytes=' + req.cmdPBPBytes.length));
  check('GoTo database identity is captured for LocalID remapping',
    !!req && !!req.goToDb && req.goToDb.name === 'DatebookDB',
    req && JSON.stringify(req.goToDb));

  // The snapshot, not the old heap, is authoritative after the trap.
  a.cpu.w16(pbp + 8, 99);

  const b = bootDate(snapshot, req);
  const newDb = b.palm.databases.find(d => d.name === 'DatebookDB');
  check('relaunch receives cmd 2', b.palm.launchCmd === 2,
    'cmd=' + b.palm.launchCmd);
  check('relaunch receives a materialized cmdPBP',
    b.palm.launchCmdPBP !== 0, 'pbp=0x' + b.palm.launchCmdPBP.toString(16));
  check('GoTo dbID is remapped to the new instance LocalID',
    b.cpu.r32(b.palm.launchCmdPBP + 4) === newDb.localId &&
      newDb.localId !== db.localId,
    'old=' + db.localId + ' new=' + newDb.localId +
      ' pbp=' + b.cpu.r32(b.palm.launchCmdPBP + 4));
  check('GoTo recordNum survives post-trap mutation of the old block',
    b.cpu.r16(b.palm.launchCmdPBP + 8) === targetIndex,
    'recordNum=' + b.cpu.r16(b.palm.launchCmdPBP + 8));
  const tableObj = b.palm.activeForm &&
    b.palm.activeForm.objects.find(o => o.table);
  const table = tableObj && tableObj.table;
  check('Date2 shows the GoTo appointment row as current/editing',
    !!table && table.currentRow === 2 && table.editing === true,
    table && ('row=' + table.currentRow + ' editing=' + table.editing));
  check('Date2 GoTo relaunch has no app errors or unimplemented traps',
    !b.cpu.error && b.palm.trapLog.length === 0 &&
      b.palm.errorLog.filter(e => e.kind === 'app').length === 0,
    JSON.stringify({ cpu: b.cpu.error, traps: b.palm.trapLog,
      app: b.palm.errorLog.filter(e => e.kind === 'app') }));
}

// ---- SysAppLaunch full-switch path captures an arbitrary block ----
{
  const a = bootDate();
  const pbp = a.palm.heap.alloc(6);
  [0x12, 0x34, 0x56, 0x78, 0x9A, 0xBC].forEach((v, i) => a.cpu.w8(pbp + i, v));
  const sp = 0x0E0000;
  a.cpu.a[7] = sp;
  a.cpu.w16(sp, 0);                         // cardNo
  a.cpu.w32(sp + 2, a.palm.appDb.localId);  // dbID
  a.cpu.w16(sp + 6, 0);                     // launchFlags
  a.cpu.w16(sp + 8, 0x8000);                // custom cmd
  a.cpu.w32(sp + 10, pbp);                  // cmdPBP
  a.cpu.w32(sp + 14, 0);                    // resultP
  a.palm.traps[0xA08E](a.palm);
  const req = a.palm.launchRequest;
  check('SysAppLaunch records custom cmd and flags',
    !!req && req.cmd === 0x8000 && req.flags === 0,
    req && ('cmd=0x' + req.cmd.toString(16) + ' flags=' + req.flags));
  check('SysAppLaunch snapshots cmdPBP bytes',
    !!req && !!req.cmdPBPBytes &&
      Array.from(req.cmdPBPBytes).join(',') === '18,52,86,120,154,188',
    req && req.cmdPBPBytes && Array.from(req.cmdPBPBytes).join(','));
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
