'use strict';
// Parm OS §4-39 trap implementations (2026-11-26): the four traps
// the user's phone error log listed as unimplemented --
//   SysSetAutoOffTime ($A0C0, zanac-trc / ZuDoDonPae)
//   KeyRates          ($A2A4, zanac-trc; identified from the public
//                      trap tables: NS Basic TN06 lists trap 676 =
//                      0xA2A4 as KeyRates and the Quartus systrap
//                      documentation gives the argument order
//                      (set, *initDelay, *period, *doubleTapDelay,
//                      *queueAhead) -> Err)
//   StrIToH           ($A0CB, AsciiChart; direction corrected in
//                      §4-145 — see the StrIToH section below)
//   DmResizeRecord    ($A05D, BigClock)
// Direct trap calls only, in the style of color-test.js.
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const scratch = 0x2F0000;
function call(trap, setup) {
  cpu.a[7] = scratch;
  for (let i = 0; i < 128; i++) cpu.w8(scratch + i, 0);
  if (setup) setup();
  palm.traps[trap](palm);
  return cpu.d[0];
}
function writeStr(p, s) { for (let i = 0; i < s.length; i++) cpu.w8(p + i, s.charCodeAt(i)); cpu.w8(p + s.length, 0); }

// ---------- SysSetAutoOffTime ----------
{
  const first = call(0xA0C0, () => cpu.w16(scratch + 0, 180)) & 0xFFFF;
  check('SysSetAutoOffTime returns the previous value (default 120 s)', first === 120, 'got ' + first);
  const second = call(0xA0C0, () => cpu.w16(scratch + 0, 30)) & 0xFFFF;
  check('SysSetAutoOffTime stores the new value', second === 180 && palm.autoOffSecs === 30, 'got ' + second + ' state=' + palm.autoOffSecs);
  const third = call(0xA0C0, () => cpu.w16(scratch + 0, 0)) & 0xFFFF;
  check('SysSetAutoOffTime accepts 0 (never) and reports 30 back', third === 30 && palm.autoOffSecs === 0, 'got ' + third);
}

// ---------- StrIToH ----------
// §4-145 correction: the §4-39 implementation (and this section as
// first written) had the direction backwards — it PARSED the buffer
// as hex text and returned the value. The API Reference (String
// Manager) documents "CharPtr StrIToH(CharPtr s, ULong i)":
// "Convert an integer to hexadecimal ASCII", s is the string
// pointer to store results and the result is s itself — the hex
// sibling of StrIToA. Insider's hex viewer exposed the error (it
// formats line offsets with StrIToH and drew stale buffer bytes).
{
  const S = scratch + 0x200;
  function readBuf(p) { let s = ''; for (let i = 0; i < 16; i++) { const c = cpu.r8(p + i); if (c === 0) break; s += String.fromCharCode(c); } return s; }
  const cases = [
    [0, '00000000'], [0xFF, '000000FF'], [0x1A2B, '00001A2B'],
    [0xDEADBEEF, 'DEADBEEF'], [0x10, '00000010'], [0xABCDEF01, 'ABCDEF01'],
  ];
  for (const [v, want] of cases) {
    for (let i = 0; i < 16; i++) cpu.w8(S + i, 0xEE); // poison: proves the trap writes the buffer
    call(0xA0CB, () => { cpu.w32(scratch + 0, S); cpu.w32(scratch + 4, v >>> 0); });
    check('StrIToH(buf, 0x' + v.toString(16) + ') writes ' + JSON.stringify(want), readBuf(S) === want, 'got ' + JSON.stringify(readBuf(S)));
    check('StrIToH returns the string pointer s', (cpu.a[0] >>> 0) === S, 'a0=0x' + (cpu.a[0] >>> 0).toString(16));
  }
}

// ---------- KeyRates ----------
{
  const P = scratch + 0x300;
  const pInit = P, pPeriod = P + 4, pDouble = P + 8, pQueue = P + 12;
  function keyRates(set) {
    return call(0xA2A4, () => {
      cpu.w8(scratch + 0, set ? 1 : 0);
      cpu.w32(scratch + 2, pInit); cpu.w32(scratch + 6, pPeriod);
      cpu.w32(scratch + 10, pDouble); cpu.w32(scratch + 14, pQueue);
    }) & 0xFFFF;
  }
  const err0 = keyRates(false);
  check('KeyRates get returns errNone and the defaults',
    err0 === 0 && cpu.r16(pInit) === 50 && cpu.r16(pPeriod) === 10 && cpu.r16(pDouble) === 25 && cpu.r8(pQueue) === 1,
    'err=' + err0 + ' vals=' + [cpu.r16(pInit), cpu.r16(pPeriod), cpu.r16(pDouble), cpu.r8(pQueue)].join(','));
  cpu.w16(pInit, 100); cpu.w16(pPeriod, 5); cpu.w16(pDouble, 40); cpu.w8(pQueue, 0);
  const err1 = keyRates(true);
  check('KeyRates set returns errNone and stores the values',
    err1 === 0 && palm.keyRates.initDelay === 100 && palm.keyRates.period === 5 && palm.keyRates.doubleTapDelay === 40 && palm.keyRates.queueAhead === 0,
    'err=' + err1 + ' state=' + JSON.stringify(palm.keyRates));
  cpu.w16(pInit, 0); cpu.w16(pPeriod, 0); cpu.w16(pDouble, 0); cpu.w8(pQueue, 0);
  keyRates(false);
  check('KeyRates get after set reads the stored values back',
    cpu.r16(pInit) === 100 && cpu.r16(pPeriod) === 5 && cpu.r16(pDouble) === 40 && cpu.r8(pQueue) === 0,
    'vals=' + [cpu.r16(pInit), cpu.r16(pPeriod), cpu.r16(pDouble), cpu.r8(pQueue)].join(','));
  const errNull = call(0xA2A4, () => { cpu.w8(scratch + 0, 0); }) & 0xFFFF; // all pointers NULL
  check('KeyRates with all-NULL pointers is a no-op returning errNone', errNull === 0, 'err=' + errNull);
  const errPartial = call(0xA2A4, () => { // set with only the period pointer
    cpu.w8(scratch + 0, 1); cpu.w32(scratch + 6, pPeriod); cpu.w16(pPeriod, 7);
  }) & 0xFFFF;
  check('KeyRates set with some NULL pointers updates only the given ones',
    errPartial === 0 && palm.keyRates.period === 7 && palm.keyRates.initDelay === 100,
    'err=' + errPartial + ' state=' + JSON.stringify(palm.keyRates));
}

// ---------- DmResizeRecord ----------
{
  const nameP = scratch + 0x400;
  writeStr(nameP, 'ResizeTestDB');
  const errCreate = call(0xA041, () => { // DmCreateDatabase(cardNo, name, creator, type, resourceDB)
    cpu.w16(scratch + 0, 0); cpu.w32(scratch + 2, nameP);
    cpu.w32(scratch + 6, 0x54455354); cpu.w32(scratch + 10, 0x44415441); cpu.w16(scratch + 14, 0);
  }) & 0xFFFF;
  check('DmCreateDatabase for the resize test', errCreate === 0, 'err=0x' + errCreate.toString(16));
  const dbID = call(0xA045, () => { cpu.w16(scratch + 0, 0); cpu.w32(scratch + 2, nameP); }) >>> 0; // DmFindDatabase
  const ref = call(0xA049, () => { cpu.w16(scratch + 0, 0); cpu.w32(scratch + 2, dbID); cpu.w16(scratch + 6, 2); }) >>> 0; // DmOpenDatabase
  check('DmOpenDatabase returns a ref', ref !== 0, 'ref=0x' + ref.toString(16));
  const idxP = scratch + 0x500;
  cpu.w16(idxP, 0xFFFF);
  const handle = call(0xA055, () => { cpu.w32(scratch + 0, ref); cpu.w32(scratch + 4, idxP); cpu.w32(scratch + 8, 16); }) >>> 0; // DmNewRecord(16)
  check('DmNewRecord creates a 16-byte record', handle !== 0, 'handle=0x' + handle.toString(16));
  const addr0 = cpu.r32(handle);
  for (let i = 0; i < 16; i++) cpu.w8(addr0 + i, 0xA0 + i);
  // Growing to 64 returns the same handle and preserves the bytes.
  const grown = call(0xA05D, () => { cpu.w32(scratch + 0, ref); cpu.w16(scratch + 4, 0); cpu.w32(scratch + 6, 64); }) >>> 0;
  check('DmResizeRecord grow returns the record handle', grown === handle, 'got 0x' + grown.toString(16));
  const addr1 = cpu.r32(handle);
  let kept = true;
  for (let i = 0; i < 16; i++) if (cpu.r8(addr1 + i) !== 0xA0 + i) kept = false;
  check('DmResizeRecord grow preserves the existing bytes', kept, 'addr 0x' + addr0.toString(16) + ' -> 0x' + addr1.toString(16));
  const srcP = scratch + 0x600;
  for (let i = 0; i < 4; i++) cpu.w8(srcP + i, 0x5A);
  const errWrite = call(0xA076, () => { // DmWrite(recordP, offset 60, src, 4): only fits if the record is really 64 bytes now
    cpu.w32(scratch + 0, addr1); cpu.w32(scratch + 4, 60); cpu.w32(scratch + 8, srcP); cpu.w32(scratch + 12, 4);
  }) & 0xFFFF;
  check('DmWrite at offset 60 succeeds after the grow (size is 64)', errWrite === 0, 'err=0x' + errWrite.toString(16));
  // Shrinking to 8 keeps the first 8 bytes and the size really drops.
  const shrunk = call(0xA05D, () => { cpu.w32(scratch + 0, ref); cpu.w16(scratch + 4, 0); cpu.w32(scratch + 6, 8); }) >>> 0;
  const addr2 = cpu.r32(handle);
  let kept8 = shrunk === handle;
  for (let i = 0; i < 8; i++) if (cpu.r8(addr2 + i) !== 0xA0 + i) kept8 = false;
  check('DmResizeRecord shrink keeps the handle and the first bytes', kept8);
  const errWrite2 = call(0xA076, () => {
    cpu.w32(scratch + 0, addr2); cpu.w32(scratch + 4, 60); cpu.w32(scratch + 8, srcP); cpu.w32(scratch + 12, 4);
  }) & 0xFFFF;
  check('DmWrite at offset 60 fails after the shrink (size is 8)', errWrite2 !== 0, 'err=0x' + errWrite2.toString(16));
  // Failures return NULL.
  const badIndex = call(0xA05D, () => { cpu.w32(scratch + 0, ref); cpu.w16(scratch + 4, 5); cpu.w32(scratch + 6, 32); }) >>> 0;
  check('DmResizeRecord with an out-of-range index returns NULL', badIndex === 0, 'got 0x' + badIndex.toString(16));
  const badRef = call(0xA05D, () => { cpu.w32(scratch + 0, 0); cpu.w16(scratch + 4, 0); cpu.w32(scratch + 6, 32); }) >>> 0;
  check('DmResizeRecord with a NULL ref returns NULL', badRef === 0, 'got 0x' + badRef.toString(16));
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
