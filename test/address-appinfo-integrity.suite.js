'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
/*
 * ToDo 64: "Address Book's AppInfo sometimes disappears"
 * (user report 2026-12-01).
 *
 * Verdict: the SAME Heap.resizeInPlace grow-absorb defect as
 * ToDo 63 (§4-116) destroys AppInfo blocks. An AppInfo block is an
 * ordinary heap chunk (640 bytes for AddressDB: renamedCategories,
 * the 16 category labels, the field labels), so it is a victim
 * whenever it happens to sit behind a small free block that a
 * growing neighbour absorbs. This test builds that exact geometry
 * around a genuine AppInfo block using only OS traps, via the
 * synthetic app testapp/appinfotest.asm:
 *
 *   [G: 32B handle][X: 64B handle][A: 640B DmNewHandle chunk]
 *
 * A is filled with a byte copy of the REAL AddressDB AppInfo
 * (read through DmGetAppInfoID from a seeded genuine Address
 * session) and attached as the AppInfo of a new database
 * "AppInfoDB" via DmSetDatabaseInfo, so A is an AppInfo block in
 * every sense the OS recognises. The app then frees X, grows G
 * by 60 (absorbing the 64-byte free block, remainder 4 < 8),
 * frees G, and allocates 96 + 16 bytes.
 *
 * Measured on the pre-fix build: MemHandleSize(G) after the grow
 * reads 156 (92 requested + the absorbed 64 double-counted), the
 * freed span covers A's head, the 16-byte allocation lands
 * exactly on A and its marker write overwrites A's first 16
 * bytes -- renamedCategories and the "Unfiled" category label --
 * and the heap's block list then resolves A's address to the
 * 16-byte chunk, so exportDataDbs ships a 16-byte "AppInfo":
 * after one save/reload cycle the 640-byte block is GONE. That
 * is the user's symptom, end to end.
 *
 * With the §4-116 fix the grow claims 96, the span ends exactly
 * at A, and every byte survives. The real Address app flow was
 * also checked (exp64a, pre-fix): ordinary Address Book editing
 * produced 24 absorb events and 9 overlapping block pairs in one
 * session -- the defect fires constantly in real use; which chunk
 * is the victim is purely a matter of heap layout.
 *
 * This test pins: the grow-absorb size arithmetic (96, not 156),
 * the AppInfo bytes bit-identical after the whole sequence, the
 * chunk still tracked at 640 bytes, the exported AppInfo still
 * 640 bytes and identical, and the genuine AddressDB AppInfo
 * untouched.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp, parsePrc, APP_BASE } = require(path.join(BASE, 'prcloader.js'));
const { virtualRun } = require('./vclock.js');
const { assembleWithSymbols } = require(path.join(BASE, 'asm68k.js'));
const { wrapPrc } = require(path.join(BASE, 'testapp/make-prc.js'));
const REAL = path.join(BASE, 'bundleApp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/Launcher.prc')));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(REAL, f))))];
const byCreator = {};
for (const b of installed) byCreator[parsePrc(b).creator] = b;
const PEN = 0xFF0000;
const IDLE = new Set([0xA11D, 0xA0A9, 0xA1BF, 0xA1A0]);
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

// ---------- seed: a genuine AddressDB from the real Address app ----------
function makeSeed() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, byCreator['addr'], { systemBytes, installedApps: installed });
  const vrun = virtualRun(cpu, palm);
  function runWork(budget, quietWin) {
    quietWin = quietWin || 1000000;
    let steps = 0, sinceWork = 0;
    const workTotal = () => { let t = 0; for (const [w, c] of palm.callCounts) if (!IDLE.has(w)) t += c; return t; };
    let lastWork = workTotal();
    while (steps < budget) {
      if (cpu.error || palm.appExited) break;
      const chunk = Math.min(50000, budget - steps);
      steps += vrun(chunk);
      const w = workTotal();
      if (w === lastWork) { sinceWork += chunk; if (sinceWork >= quietWin) break; }
      else { lastWork = w; sinceWork = 0; }
    }
  }
  function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
  function tap(x, y) { setPen(x, y, true); runWork(20000000); setPen(x, y, false); runWork(250000000); }
  function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
  function tapCtl(o) { if (o) tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1)); }
  function rowY(tbl, row) { let y = tbl.bounds.y; for (let i = 0; i < row; i++) y += tbl.table.rows[i].height || 11; return y + ((tbl.table.rows[row].height || 11) >> 1); }
  function fillRow(tbl, row, text) {
    tap(tbl.bounds.x + 100, rowY(tbl, row));
    if (!tbl.table.editing) return false;
    for (const ch of text) { palm.queueKey(ch.charCodeAt(0)); runWork(20000000); }
    return true;
  }
  runWork(60000000);
  tapCtl(ctlByText(palm.activeForm, 'New'));
  const tbl = palm.activeForm.objects.find(o => o.type === 3);
  fillRow(tbl, 0, 'SeedContact');
  fillRow(tbl, 4, '555-0100');
  tapCtl(ctlByText(palm.activeForm, 'Done'));
  const snap = palm.exportDataDbs();
  return { v: 1, dbs: [snap.dbs.find(d => d.name === 'AddressDB')] };
}

// ---------- run the synthetic geometry app ----------
const seed = makeSeed();
const genuineAppInfoB64 = seed.dbs[0].appInfo;
// §4-167: exports carry the LOGICAL (requested) size. The genuine Address app
// requests 638 bytes for its AppInfo (the heap block rounds up to 640), so the
// exported genuine AppInfo is 638 bytes; pre-§4-167 it exported the physical 640.
check('seed carries a genuine 638-byte (logical) AddressDB AppInfo',
  !!genuineAppInfoB64 && Buffer.from(genuineAppInfoB64, 'base64').length === 638);

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.importDataDbs(JSON.parse(JSON.stringify(seed)));
const src = fs.readFileSync(path.join(BASE, 'testapp/appinfotest.asm'), 'utf8');
const { bytes, symbols } = assembleWithSymbols(src);
check('appinfotest PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('AppInfoTest', 'AITD', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);
launchApp(cpu, palm, prcBytes);
let steps = 0;
while (!cpu.halted && !palm.appExited && steps < 2000000 && !cpu.error) { cpu.step(); steps++; }

check('app exits cleanly', palm.appExited === true && !cpu.error && palm.exitCode === 0, cpu.error || '');
check('app completed (AIOK magic, stage 9)', cpu.r32(0x50000) === 0x41494F4B && cpu.r16(0x50006) === 9,
  'magic=0x' + cpu.r32(0x50000).toString(16) + ' stage=' + cpu.r16(0x50006));
// ToDo 197: storage chunks (DmNewHandle AppInfo) live in the
// storage arena, so the old [G][X][AppInfo] dynamic-heap adjacency
// no longer exists; pin the arena separation instead. The
// grow-absorb arithmetic and byte-integrity checks below still
// pin the §4-116 defect.
check('AppInfo chunk is in the storage arena, G/X in dynamic heap',
  cpu.r32(0x50018) >= 0x400000 && cpu.r32(0x50018) < 0xC00000 &&
  cpu.r32(0x50010) < 0x400000 && cpu.r32(0x50014) < 0x400000,
  'G=0x' + cpu.r32(0x50010).toString(16) + ' X=0x' + cpu.r32(0x50014).toString(16) + ' A=0x' + cpu.r32(0x50018).toString(16));
check('no trap errors (create / set-info / resize)',
  cpu.r16(0x50034) === 0 && cpu.r16(0x5002E) === 0 && cpu.r16(0x5002C) === 0,
  'create=' + cpu.r16(0x50034) + ' setInfo=' + cpu.r16(0x5002E) + ' resize=' + cpu.r16(0x5002C));
// §4-167: MemHandleSize reports the logical size — G was requested at 32 and
// grown by 60, so 92 (the corrupt pre-§4-116 value was 156; the physical span
// is 96, but app-visible size is the requested 92).
check('grow-absorb claims logical 92 bytes (not 156)', cpu.r32(0x5001C) === 92, 'size=' + cpu.r32(0x5001C));
check('the 16-byte allocation did NOT land on the AppInfo chunk', cpu.r16(0x50028) === 0,
  'H2=0x' + cpu.r32(0x50024).toString(16) + ' A=0x' + cpu.r32(0x50018).toString(16));
check('AppInfo[0..64) bit-identical after the sequence (app-side compare)', cpu.r16(0x5002A) === 0,
  'diff=' + cpu.r16(0x5002A));
check('DmGetAppInfoID still returns the AppInfo handle', cpu.r32(0x50030) === cpu.r32(0x5000C),
  'got=0x' + cpu.r32(0x50030).toString(16) + ' want=0x' + cpu.r32(0x5000C).toString(16));

// Host-side: the AppInfo chunk is still tracked at 640 bytes and
// every one of its bytes equals the genuine AddressDB AppInfo.
const genuine = Buffer.from(genuineAppInfoB64, 'base64');
const idb = palm.databases.find(d => d.name === 'AppInfoDB');
check('AppInfoDB registered with an AppInfo cell', !!idb && !!idb.appInfoCell);
let chunkOk = false, chunkSize = 0;
if (idb && idb.appInfoCell) {
  const addr = cpu.r32(idb.appInfoCell);
  const blk = palm.heap._find(addr) || palm.heap.external.get(addr); // storage arena (ToDo 197)
  chunkSize = blk ? blk.size : -1;
  chunkOk = !!blk && blk.size === 640 &&
    Buffer.from(cpu.mem.subarray(addr, addr + genuine.length)).equals(genuine);
}
check('AppInfo chunk still tracked at 640 bytes, all bytes genuine', chunkOk, 'tracked size=' + chunkSize);

// Persistence: the exported AppInfo must still be the full block
// (pre-fix it exports as 16 bytes -- the block has "disappeared").
const exp = palm.exportDataDbs();
const edb = exp.dbs.find(d => d.name === 'AppInfoDB');
// A was created with DmNewHandle(640) and filled from the genuine chunk's full
// 640-byte block, so its export is 640 bytes whose first 638 are the genuine
// (logical) AppInfo bytes.
check('exported AppInfo is still the full 640-byte block, genuine bytes intact',
  !!edb && !!edb.appInfo && Buffer.from(edb.appInfo, 'base64').length === 640 &&
    Buffer.from(edb.appInfo, 'base64').subarray(0, genuine.length).equals(genuine),
  edb && edb.appInfo ? ('exported bytes=' + Buffer.from(edb.appInfo, 'base64').length) : 'no appInfo in export');

// The genuine AddressDB AppInfo was only read, never a victim here.
const adb = palm.databases.find(d => d.name === 'AddressDB');
let genuineOk = false;
if (adb && adb.appInfoCell) {
  const addr = cpu.r32(adb.appInfoCell);
  genuineOk = Buffer.from(cpu.mem.subarray(addr, addr + genuine.length)).equals(genuine);
}
check('genuine AddressDB AppInfo untouched', genuineOk);
check('no unimplemented traps / no fatal stop', palm.trapLog.length === 0 && !palm.fatalStop,
  JSON.stringify(palm.trapLog));

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
