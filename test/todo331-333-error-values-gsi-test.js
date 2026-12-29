'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
/* ToDo 331 (Dm error-code audit) + ToDo 333 (Graffiti Shift
 * Indicator not displayed), 2026-12-20.
 *
 * 331: error values now come from one central table taken from
 * the official SDK 3.5 headers (ErrorBase.h classes + DataMgr.h
 * / MemoryMgr.h defines). Pins: dmErrIndexOutOfRange is 0x0202
 * (was 0x0215, which is dmErrSeekFailed and stays correct for
 * DmSeekRecordInCategory), the generic invalid-param value is
 * dmErrInvalidParam 0x0203 (was 0x0205 = dmErrDatabaseOpen),
 * DmFindRecordByID not-found is dmErrUniqueIDNotFound 0x0218
 * (was 0x0206 = dmErrCantOpen), DmWrite/DmSet out-of-bounds is
 * dmErrWriteOutOfBounds 0x0214 like DmWriteCheck, DmGetRecord
 * on a busy record returns NULL with dmErrRecordBusy 0x020F,
 * Memory Manager failures use the mem class, and SysErrString
 * names the right error classes.
 *
 * 333: the shift state is still maintained internally
 * (GrfGetState reports it), but _drawGsi paints no glyph.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const REAL = path.join(__dirname, '../bundleApp');
const SYS = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
let vnow = 0;
palm.nowFn = () => vnow;
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(REAL, 'MemoPad.prc'))),
  { systemBytes: SYS });
const run = (n) => {
  for (let i = 0; i < n && !cpu.error && !palm.appExited; i++) {
    cpu.step();
    if ((i & 16383) === 0) vnow += 10;
  }
};
run(3000000);
const db = palm.databases.find(d => d.name === 'MemoDB');
const dbRef = [...palm.openDbs.entries()].find(([, d]) => d === db)[0];
function callTrap(word, words) {
  if (palm.timedWait && !palm.timedWait.done) vnow = Math.max(vnow, palm.timedWait.deadline + 1);
  for (let g = 0; cpu.suspended && g < 100; g++) cpu.step();
  const scratch = palm.heap.alloc(64);
  cpu.w16(scratch, word); cpu.w16(scratch + 2, 0x60FE);
  words.forEach((w, i) => cpu.w16(scratch + 16 + i * 2, w & 0xFFFF));
  cpu.a[7] = scratch + 16; cpu.pc = scratch; cpu.d[0] = 0x5A5A;
  run(100000);
  return cpu.d[0] >>> 0;
}
const hi = (v) => (v >>> 16) & 0xFFFF, lo = (v) => v & 0xFFFF;
const indexP = palm.heap.alloc(4);
const bufP = palm.heap.alloc(64);

// One record, released so it is not busy.
cpu.w16(indexP, 0xFFFF);
const h0 = callTrap(0xA055, [hi(dbRef), lo(dbRef), hi(indexP), lo(indexP), 0, 4]); // DmNewRecord
check('DmNewRecord appends', h0 !== 0 && cpu.r16(indexP) === 0);
check('DmReleaseRecord succeeds',
  (callTrap(0xA05E, [hi(dbRef), lo(dbRef), 0, 0]) & 0xFFFF) === 0);

// Index out of range: dmErrIndexOutOfRange 0x0202 via DmGetLastErr.
check('DmQueryRecord(99) returns NULL',
  callTrap(0xA05B, [hi(dbRef), lo(dbRef), 99]) === 0);
check('DmGetLastErr is dmErrIndexOutOfRange 0x0202',
  (callTrap(0xA04E, []) & 0xFFFF) === 0x0202,
  'err=0x' + (callTrap(0xA04E, []) & 0xFFFF).toString(16));

// Seek failure stays dmErrSeekFailed 0x0215.
cpu.w16(indexP, 0);
check('DmSeekRecordInCategory failure is dmErrSeekFailed 0x0215',
  (callTrap(0xA073, [hi(dbRef), lo(dbRef), hi(indexP), lo(indexP), 10, 0, 0]) & 0xFFFF) === 0x0215);

// Unknown unique ID: dmErrUniqueIDNotFound 0x0218.
check('DmFindRecordByID unknown uid is dmErrUniqueIDNotFound 0x0218',
  (callTrap(0xA07B, [hi(dbRef), lo(dbRef), 0, 0x7FFF, hi(indexP), lo(indexP)]) & 0xFFFF) === 0x0218);

// DmWrite / DmSet out of bounds: dmErrWriteOutOfBounds 0x0214.
const recH = callTrap(0xA05C, [hi(dbRef), lo(dbRef), 0]); // DmGetRecord (marks busy)
check('DmGetRecord succeeds on a free record', recH !== 0);
const recP = callTrap(0xA021, [hi(recH), lo(recH)]); // MemHandleLock
check('DmWrite past the end is dmErrWriteOutOfBounds 0x0214',
  (callTrap(0xA076, [hi(recP), lo(recP), 0, 4, hi(bufP), lo(bufP), 0, 4]) & 0xFFFF) === 0x0214);
check('DmSet past the end is dmErrWriteOutOfBounds 0x0214',
  (callTrap(0xA07E, [hi(recP), lo(recP), 0, 4, 0, 4, 0x4100]) & 0xFFFF) === 0x0214);

// Busy record: second DmGetRecord is NULL + dmErrRecordBusy.
check('DmGetRecord on a busy record returns NULL',
  callTrap(0xA05C, [hi(dbRef), lo(dbRef), 0]) === 0);
check('DmGetLastErr is dmErrRecordBusy 0x020F',
  (callTrap(0xA04E, []) & 0xFFFF) === 0x020F);

// Memory Manager invalid param uses the mem class.
check('MemPtrResize on a bogus pointer is memErrInvalidParam 0x0103',
  (callTrap(0xA01C, [0, 0x1234, 0, 16]) & 0xFFFF) === 0x0103);

// SysErrString names the right classes.
function errString(err) {
  cpu.w8(bufP, 0);
  callTrap(0xA2F4, [err, hi(bufP), lo(bufP), 32]);
  let s = '';
  for (let i = 0; cpu.r8(bufP + i); i++) s += String.fromCharCode(cpu.r8(bufP + i));
  return s;
}
check('SysErrString(0x0C02) names the Feature Manager',
  errString(0x0C02).includes('\x83t\x83B\x81[\x83`\x83\x83\x83}\x83l\x81[\x83W\x83\x83'), errString(0x0C02));
check('SysErrString(0x0102) is memory-out-of-space',
  errString(0x0102).includes('\x83\x81\x83\x82\x83\x8a\x82\xcc\x8b\xf3\x82\xab\x82\xaa\x82\xa0\x82\xe8\x82\xdc\x82\xb9\x82\xf1'), errString(0x0102));
check('SysErrString(0x0502) names the System Manager',
  errString(0x0502).includes('\x83V\x83X\x83e\x83\x80\x83}\x83l\x81[\x83W\x83\x83'), errString(0x0502));
check('SysErrString(0x0207) names the Data Manager',
  errString(0x0207).includes('\x83f\x81[\x83^\x83}\x83l\x81[\x83W\x83\x83'), errString(0x0207));

// ToDo 333: shift state internal, glyph not drawn.
// The memo list form carries no GSI object; use a synthetic form
// with one at a known spot, pre-lit so the erase is observable.
const gsi = { type: 11, bounds: { x: 10, y: 10, w: 8, h: 9 } };
const form = { objects: [gsi], focusObj: null };
for (let y = 10; y < 19; y++) for (let x = 10; x < 18; x++) palm._px(x, y, true);
if (gsi) {
  palm.gsiShiftOverride = 1; // temp shift on
  palm._drawGsi(form);
  let lit = 0;
  const back = palm._backVal(palm.drawTarget);
  for (let y = gsi.bounds.y; y < gsi.bounds.y + 9; y++)
    for (let x = gsi.bounds.x; x < gsi.bounds.x + 8; x++)
      if (palm._getVal(palm.drawTarget, x, y) !== back) lit++;
  check('shift indicator glyph is not drawn (ToDo 333)', lit === 0, 'lit=' + lit);
  // Internal state still reports the shift via GrfGetState.
  const capsP = palm.heap.alloc(16);
  callTrap(0xA280, [hi(capsP), lo(capsP), hi(capsP + 4), lo(capsP + 4),
    hi(capsP + 8), lo(capsP + 8), hi(capsP + 12), lo(capsP + 12)]);
  check('GrfGetState still reports tempShift internally',
    cpu.r16(capsP + 8) === 1, 'tempShift=' + cpu.r16(capsP + 8));
  palm.gsiShiftOverride = null;
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails ? 1 : 0);
