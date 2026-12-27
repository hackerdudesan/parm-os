'use strict';
/* Internal 328: NG15 fixes + residuals.
 * - PrefGetPreferences must not leak Parm-private sysPrefs bytes
 *   (hard-button creators at image 21..54, prefExtra tail 55..77)
 *   into the guest struct copy: DigiPet's 26-byte old-SDK buffer
 *   overflowed into its saved A6/return address and the ASCII
 *   creators ('dateaddrtodomemo') made it CPU-fault (327 NG).
 * - ToDo 378: unimplemented Pref choices persist via sysPrefs image.
 * - ToDo 381: FtrPtrNew failure keeps the old pointer feature.
 * - ToDo 385: File Stream / Dm open exclusion is symmetric, and
 *   DmDeleteDatabase refuses while a stream is open. */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SP = 0x2F0000;
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  const call = (trap, setup) => {
    cpu.a[7] = SP;
    for (let i = 0; i < 256; i++) cpu.w8(SP + i, 0);
    if (setup) setup();
    palm.traps[trap](palm);
    return cpu.d[0] >>> 0;
  };
  const writeStr = (addr, s) => {
    for (let i = 0; i < s.length; i++) cpu.w8(addr + i, s.charCodeAt(i) & 0xFF);
    cpu.w8(addr + s.length, 0);
    return addr;
  };
  return { cpu, palm, call, writeStr };
}
const fourcc = (s) => [...s].reduce((a, c) => ((a << 8) | c.charCodeAt(0)) >>> 0, 0);

// Pref private region does not leak; hard creator still readable
// via the choice accessor; PrefSetPreferences preserves it.
{
  const { cpu, palm, call } = makeOs();
  call(0xA2D2, () => { cpu.w8(SP, 20); cpu.w32(SP + 2, fourcc('memo')); }); // PrefSetPreference(hard1,'memo')
  const buf = 0x2D0000;
  for (let i = 0; i < 128; i++) cpu.w8(buf + i, 0xEE);
  call(0xA22C, () => cpu.w32(SP, buf)); // PrefGetPreferences
  // ToDo 497: the guest copy is the 18-byte V10 struct (measured on
  // the real OS 3.5 ROM), so the private region is not merely zeroed
  // -- it is never written at all.
  let untouched = true;
  for (let i = 18; i < 128; i++) if (cpu.mem[buf + i] !== 0xEE) untouched = false;
  check('PrefGetPreferences: private region never written to guest copy', untouched);
  check('PrefGetPreferences: writes exactly 18 bytes (V10 struct)',
    cpu.mem[buf + 18] === 0xEE && cpu.mem[buf + 1] !== 0xEE);
  check('hard1 creator via choice accessor', call(0xA2D1, () => cpu.w8(SP, 20)) === fourcc('memo'));
  call(0xA22D, () => cpu.w32(SP, buf)); // PrefSetPreferences(round-trip)
  check('PrefSetPreferences preserves hard1 creator',
    call(0xA2D1, () => cpu.w8(SP, 20)) === fourcc('memo'));
}

// 378: unimplemented choice persists through sysPrefs image
{
  const { cpu, palm, call } = makeOs();
  call(0xA2D2, () => { cpu.w8(SP, 99); cpu.w32(SP + 2, 0x12345678); });
  check('378: round-trip in session', call(0xA2D1, () => cpu.w8(SP, 99)) === 0x12345678);
  const img = palm.sysPrefsBytes();
  const o2 = makeOs();
  o2.palm.setSysPrefsBytes(img);
  check('378: persists through sysPrefs image',
    o2.call(0xA2D1, () => o2.cpu.w8(SP, 99)) === 0x12345678);
}

// 381: FtrPtrNew failure keeps old
{
  const { cpu, palm, call } = makeOs();
  const outP = 0x2D0100;
  const err = call(0xA35A, () => {
    cpu.w32(SP, fourcc('test')); cpu.w16(SP + 4, 1);
    cpu.w32(SP + 6, 16); cpu.w32(SP + 10, outP);
  });
  const ptr1 = cpu.r32(outP) >>> 0;
  check('381: FtrPtrNew ok', err === 0 && ptr1 !== 0, err.toString(16));
  const err2 = call(0xA35A, () => {
    cpu.w32(SP, fourcc('test')); cpu.w16(SP + 4, 1);
    cpu.w32(SP + 6, 0x10000000); cpu.w32(SP + 10, outP);
  });
  check('381: huge FtrPtrNew fails', err2 !== 0, err2.toString(16));
  const vP = 0x2D0200;
  const gerr = call(0xA27B, () => { // FtrGet
    cpu.w32(SP, fourcc('test')); cpu.w16(SP + 4, 1); cpu.w32(SP + 6, vP);
  });
  check('381: old pointer feature intact after failure',
    gerr === 0 && (cpu.r32(vP) >>> 0) === ptr1,
    gerr.toString(16) + ' ' + (cpu.r32(vP) >>> 0).toString(16));
}

// 385: File Stream / Dm exclusion
{
  const { cpu, palm, call, writeStr } = makeOs();
  const nameP = writeStr(0x2D0000, 'StreamDB');
  const errP = 0x2D0100;
  const hand = call(0xA332, () => { // FileOpen readWrite
    cpu.w16(SP, 0); cpu.w32(SP + 2, nameP);
    cpu.w32(SP + 6, 0); cpu.w32(SP + 10, 0);
    cpu.w32(SP + 14, 0x40000000); cpu.w32(SP + 18, errP);
  });
  check('385: FileOpen ok', hand !== 0, cpu.r16(errP).toString(16));
  const db = palm.databases.find(d => d.name === 'StreamDB');
  const ref = call(0xA049, () => { // DmOpenDatabase readWrite
    cpu.w16(SP, 0); cpu.w32(SP + 2, db.localId); cpu.w16(SP + 6, 3);
  });
  check('385: Dm write open blocked by writable stream', ref === 0);
  const refRO = call(0xA049, () => {
    cpu.w16(SP, 0); cpu.w32(SP + 2, db.localId); cpu.w16(SP + 6, 1);
  });
  check('385: Dm read-only open allowed beside stream', refRO !== 0);
  const delErr = call(0xA042, () => { cpu.w16(SP, 0); cpu.w32(SP + 2, db.localId); });
  check('385: DmDeleteDatabase refused while stream open', delErr !== 0);
  call(0xA04A, () => cpu.w32(SP, refRO)); // DmCloseDatabase
  call(0xA333, () => cpu.w32(SP, hand)); // FileClose
  const ref2 = call(0xA049, () => {
    cpu.w16(SP, 0); cpu.w32(SP + 2, db.localId); cpu.w16(SP + 6, 3);
  });
  check('385: Dm write open ok after FileClose', ref2 !== 0);
  const hand2 = call(0xA332, () => { // FileOpen while Dm write open
    cpu.w16(SP, 0); cpu.w32(SP + 2, nameP);
    cpu.w32(SP + 6, 0); cpu.w32(SP + 10, 0);
    cpu.w32(SP + 14, 0x40000000); cpu.w32(SP + 18, errP);
  });
  check('385: FileOpen blocked by Dm write open', hand2 === 0,
    cpu.r16(errP).toString(16));
}

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
