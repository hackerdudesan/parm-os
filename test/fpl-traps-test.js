'use strict';
/*
 * §4-71: the Fpl (original Float Manager) traps $A0DF-$A0EA.
 * Benchmark (Bnch) called the unimplemented $A0DF on the user's phone
 * (2026-11-28 10:52:32). Identified as FplInit from the public trap
 * table; the whole family is implemented per the Palm OS SDK
 * Reference "Float Manager" chapter:
 *   FplInit() -> Err, FplFree(), FplFToA(FloatType, Char*) -> Err,
 *   FplAToF(Char*) -> FloatType,
 *   FplBase10Info(FloatType, ULong*, Int*, Int*) -> Err,
 *   FplLongToFloat(Long) -> FloatType,
 *   FplFloatToLong(FloatType) -> Long, FplFloatToULong -> ULong,
 *   FplMul / FplAdd / FplSub / FplDiv (FloatType, FloatType).
 * FloatType is an 8-byte IEEE double passed by value on the stack;
 * FloatType results use the CodeWarrior struct-return convention
 * (hidden result pointer as the first stack argument), with the
 * result bits also left in D0:D1.
 * No Benchmark .prc exists in the workspace, so app-level
 * verification is pending; this test pins the trap semantics.
 */
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS, trapName } = require(path.join(BASE, 'parmos.js'));
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const SP = 0x3000, STR = 0x5000, RES = 0x6000, OUT = 0x7000;
function call(trap, setup) {
  cpu.a[7] = SP;
  for (let i = 0; i < 48; i++) cpu.w8(SP + i, 0);
  for (let i = 0; i < 48; i++) cpu.w8(RES + i, 0);
  if (setup) setup(cpu, SP);
  palm.traps[trap](palm);
  return { d0: cpu.d[0], d1: cpu.d[1], a0: cpu.a[0] >>> 0 };
}
const w32 = (off, v) => (c, sp) => c.w32(sp + off, v);
const both = (...fs2) => (c, sp) => fs2.forEach(f => f(c, sp));
const wDbl = (off, v) => (c, sp) => {
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, v);
  c.w32(sp + off, dv.getUint32(0)); c.w32(sp + off + 4, dv.getUint32(4));
};
const rdDbl = (addr) => {
  const dv = new DataView(new ArrayBuffer(8));
  dv.setUint32(0, cpu.r32(addr) >>> 0); dv.setUint32(4, cpu.r32(addr + 4) >>> 0);
  return dv.getFloat64(0);
};
function writeStr(addr, s) { for (let i = 0; i < s.length; i++) cpu.w8(addr + i, s.charCodeAt(i)); cpu.w8(addr + s.length, 0); }
function readStr(addr) { let s = ''; while (cpu.r8(addr)) { s += String.fromCharCode(cpu.r8(addr)); addr++; } return s; }

// ---------- names ----------
check('trap name $A0DF is FplInit', trapName(0xA0DF) === 'FplInit', trapName(0xA0DF));
check('trap name $A0EA is FplDiv', trapName(0xA0EA) === 'FplDiv', trapName(0xA0EA));

// ---------- init / free ----------
check('FplInit returns errNone', (call(0xA0DF).d0 & 0xFFFF) === 0);
call(0xA0E0);
check('FplFree runs without a result contract', true);

// ---------- arithmetic (hidden result pointer at offset 0) ----------
let r = call(0xA0E8, both(w32(0, RES), wDbl(4, 1.5), wDbl(12, 2.25)));
check('FplAdd(1.5, 2.25) = 3.75 in the result buffer', rdDbl(RES) === 3.75, rdDbl(RES));
{
  const dv = new DataView(new ArrayBuffer(8));
  dv.setUint32(0, r.d0 >>> 0); dv.setUint32(4, r.d1 >>> 0);
  check('FplAdd also leaves the result bits in D0:D1', dv.getFloat64(0) === 3.75, dv.getFloat64(0));
}
r = call(0xA0E9, both(w32(0, RES), wDbl(4, 5.5), wDbl(12, 2.0)));
check('FplSub(5.5, 2) = 3.5', rdDbl(RES) === 3.5, rdDbl(RES));
r = call(0xA0E7, both(w32(0, RES), wDbl(4, 1.5), wDbl(12, 4.0)));
check('FplMul(1.5, 4) = 6', rdDbl(RES) === 6, rdDbl(RES));
r = call(0xA0EA, both(w32(0, RES), wDbl(4, 7.0), wDbl(12, 2.0)));
check('FplDiv(7, 2) = 3.5', rdDbl(RES) === 3.5, rdDbl(RES));
r = call(0xA0EA, both(w32(0, RES), wDbl(4, 1.0), wDbl(12, 0.0)));
check('FplDiv(1, 0) = +Infinity (IEEE)', rdDbl(RES) === Infinity, rdDbl(RES));

// ---------- conversions ----------
r = call(0xA0E4, both(w32(0, RES), w32(4, -123456)));
check('FplLongToFloat(-123456)', rdDbl(RES) === -123456, rdDbl(RES));
check('FplFloatToLong(3.99) truncates to 3', call(0xA0E5, wDbl(0, 3.99)).d0 === 3);
check('FplFloatToLong(-3.99) truncates to -3', call(0xA0E5, wDbl(0, -3.99)).d0 === -3);
check('FplFloatToLong(1e20) clamps to LONG_MAX', call(0xA0E5, wDbl(0, 1e20)).d0 === 2147483647);
check('FplFloatToULong(3.99) = 3', (call(0xA0E6, wDbl(0, 3.99)).d0 >>> 0) === 3);
check('FplFloatToULong(-1) clamps to 0', (call(0xA0E6, wDbl(0, -1)).d0 >>> 0) === 0);
check('FplFloatToULong(3e9) = 3000000000', (call(0xA0E6, wDbl(0, 3e9)).d0 >>> 0) === 3000000000);

// ---------- string conversions ----------
writeStr(STR, '-2.5e2');
r = call(0xA0E2, both(w32(0, RES), w32(4, STR)));
check('FplAToF("-2.5e2") = -250', rdDbl(RES) === -250, rdDbl(RES));
writeStr(STR, '3.75');
r = call(0xA0E2, both(w32(0, RES), w32(4, STR)));
check('FplAToF("3.75") = 3.75', rdDbl(RES) === 3.75, rdDbl(RES));
writeStr(STR, 'abc');
r = call(0xA0E2, both(w32(0, RES), w32(4, STR)));
check('FplAToF("abc") = 0', rdDbl(RES) === 0, rdDbl(RES));
r = call(0xA0E1, both(wDbl(0, 3.75), w32(8, OUT)));
check('FplFToA returns errNone', (r.d0 & 0xFFFF) === 0);
check('FplFToA(3.75) = "3.75000000e00"', readStr(OUT) === '3.75000000e00', readStr(OUT));
r = call(0xA0E1, both(wDbl(0, -0.5), w32(8, OUT)));
check('FplFToA(-0.5) = "-5.00000000e-01"', readStr(OUT) === '-5.00000000e-01', readStr(OUT));
r = call(0xA0E1, both(wDbl(0, 0), w32(8, OUT)));
check('FplFToA(0) = "0.00000000e00"', readStr(OUT) === '0.00000000e00', readStr(OUT));

// ---------- Base10Info ----------
function base10(v) {
  for (let i = 0; i < 16; i++) cpu.w8(OUT + i, 0);
  const rr = call(0xA0E3, both(wDbl(0, v), w32(8, OUT), w32(12, OUT + 4), w32(16, OUT + 6)));
  return { err: rr.d0 & 0xFFFF, mant: cpu.r32(OUT) >>> 0, exp: (cpu.r16(OUT + 4) << 16) >> 16, sign: (cpu.r16(OUT + 6) << 16) >> 16 };
}
let b = base10(1.5);
check('FplBase10Info(1.5): mantissa 150000000, exp -8, sign 1', b.err === 0 && b.mant === 150000000 && b.exp === -8 && b.sign === 1, JSON.stringify(b));
check('FplBase10Info(1.5) reconstructs the value', b.mant * Math.pow(10, b.exp) === 1.5);
b = base10(-2.5);
check('FplBase10Info(-2.5): mantissa 250000000, exp -8, sign -1', b.mant === 250000000 && b.exp === -8 && b.sign === -1, JSON.stringify(b));
b = base10(0);
check('FplBase10Info(0): mantissa 0, exp 0, sign 1', b.mant === 0 && b.exp === 0 && b.sign === 1, JSON.stringify(b));
b = base10(6636);
check('FplBase10Info(6636) reconstructs the value', Math.abs(b.mant * Math.pow(10, b.exp) - 6636) < 1e-6, JSON.stringify(b));

console.log(fails ? ('FPL TESTS FAILED: ' + fails) : 'ALL FPL TESTS PASSED');
process.exitCode = fails ? 1 : 0;
