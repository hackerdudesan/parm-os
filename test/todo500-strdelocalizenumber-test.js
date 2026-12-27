'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* ToDo 500: StrDelocalizeNumber ($A2F8), detected unimplemented
 * in the internal 345 monkey run (EatWatch, 46 calls).
 * Documented prototype (Palm OS SDK 3.5, StringMgr.h):
 *   Char *StrDelocalizeNumber(Char *s, Char thousandSeparator,
 *                             Char decimalSeparator)
 *     SYS_TRAP(sysTrapStrDelocalizeNumber)  // 0xA2F8
 * Semantics (API Reference, String Manager): the inverse of
 * StrLocalizeNumber ($A2F7, already implemented) -- the string
 * is formatted with the given thousand/decimal separators, and
 * the function replaces them in place with ',' and '.'
 * respectively, returning s. It neither inserts nor removes
 * separators. A single pass reads each original character
 * before writing, so a ',' <-> '.' swap is correct. Char
 * arguments ride in the high byte of their word slots. */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SP = 0x2F0000, BUF = 0x2D0000;
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  return { cpu, palm };
}
function call(cpu, palm, str, th, dec) {
  palm.writeStr(BUF, str);
  cpu.a[7] = SP;
  cpu.w32(SP, BUF);
  cpu.w8(SP + 4, th.charCodeAt(0)); cpu.w8(SP + 5, 0xEE);
  cpu.w8(SP + 6, dec.charCodeAt(0)); cpu.w8(SP + 7, 0xEE);
  if (typeof palm.traps[0xA2F8] !== 'function') return null;
  palm.traps[0xA2F8](palm);
  return { ret: cpu.d[0] >>> 0, out: palm.readStr(BUF) };
}
{
  const { palm } = makeOs();
  check('StrDelocalizeNumber trap handler exists',
    typeof palm.traps[0xA2F8] === 'function');
  check('implemented trap count matches source definitions',
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);
}
{
  const { cpu, palm } = makeOs();
  let r = call(cpu, palm, '1.234.567,89', '.', ',');
  check('european format delocalizes', r && r.out === '1,234,567.89', r && r.out);
  check('returns s', r && r.ret === BUF, r && r.ret.toString(16));
  r = call(cpu, palm, "1'234'567.89", "'", '.');
  check('apostrophe thousand separator', r && r.out === '1,234,567.89', r && r.out);
  r = call(cpu, palm, '1,234,567.89', ',', '.');
  check('already standard is unchanged', r && r.out === '1,234,567.89', r && r.out);
  r = call(cpu, palm, '1234', '.', ',');
  check('no separators is unchanged', r && r.out === '1234', r && r.out);
  r = call(cpu, palm, '-1.5', '.', ',');
  check('sign and digits untouched', r && r.out === '-1,5', r && r.out);
}
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
