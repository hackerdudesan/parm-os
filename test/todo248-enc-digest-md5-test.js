'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 248: $A2F1 EncDigestMD5 was unimplemented; Booty 2000
 * called it 3 times in the focus-32 monkey run (§4-345,
 * internal 265, 91,564 inputs), and 14 times in the later
 * internal-273 1,000,000-input run.
 *
 * Documented prototype (SDK 3.5 Encrypt.h; trap number per
 * CoreTraps.h sysTrapEncDigestMD5 0xA2F1):
 *   Err EncDigestMD5(UInt8 *strP, UInt16 strLen,
 *                    UInt8 digestP[16])
 * The header describes it as digesting a string of bytes and
 * producing a 128-bit result with the MD5 algorithm.  The
 * input is therefore exactly strLen bytes (embedded NULs are
 * data, and no terminator is implied), and the output is the
 * 16-byte MD5 digest in the usual byte order.
 */
const crypto = require('crypto');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp, APP_BASE } = require('../prcloader.js');
const { assembleWithSymbols } = require('../asm68k.js');
const { wrapPrc } = require('../testapp/make-prc.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const SP = 0x8000;
const SRC = 0x10000;
const DST = 0x30000;
cpu.a[7] = SP;

check('EncDigestMD5 trap is implemented and named',
  typeof palm.traps[0xA2F1] === 'function' &&
    trapName(0xA2F1) === 'EncDigestMD5',
  trapName(0xA2F1));
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);

function digest(bytes, src = SRC, dst = DST) {
  const input = Buffer.from(bytes);
  cpu.mem.fill(0xA5, dst, dst + 24);
  cpu.mem.set(input, src);
  cpu.w32(SP, src);
  cpu.w16(SP + 4, input.length);
  cpu.w32(SP + 6, dst);
  palm.traps[0xA2F1](palm);
  return {
    err: cpu.d[0] & 0xFFFF,
    hex: Buffer.from(cpu.mem.subarray(dst, dst + 16)).toString('hex'),
    tail: [...cpu.mem.subarray(dst + 16, dst + 24)],
  };
}

// RFC 1321 test suite (the 80-digit case also crosses a block).
const vectors = [
  ['', 'd41d8cd98f00b204e9800998ecf8427e'],
  ['a', '0cc175b9c0f1b6a831c399e269772661'],
  ['abc', '900150983cd24fb0d6963f7d28e17f72'],
  ['message digest', 'f96b697d7cb7938d525a2f31aaf161d0'],
  ['abcdefghijklmnopqrstuvwxyz', 'c3fcd3d76192e4007dfb496cca67e13b'],
  ['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
    'd174ab98d277d9f5a5611c2c9f419d9f'],
  ['12345678901234567890123456789012345678901234567890123456789012345678901234567890',
    '57edf4a22be3c955ac49da2e2107b67a'],
];
for (const [text, expected] of vectors) {
  const got = digest(Buffer.from(text, 'ascii'));
  check('MD5 of ' + JSON.stringify(text.slice(0, 24)) +
      (text.length > 24 ? '…' : ''),
    got.err === 0 && got.hex === expected,
    got.hex);
  check('only the 16 digest bytes are written for length ' + text.length,
    got.tail.every(b => b === 0xA5));
}

// Binary data, embedded NULs, and padding/block boundaries.
// Node's crypto is the independent oracle for these patterned
// inputs; the RFC vectors above pin the byte order itself.
for (const len of [1, 55, 56, 57, 63, 64, 65, 119, 120, 1000, 65535]) {
  const bytes = Buffer.alloc(len);
  for (let i = 0; i < len; i++) bytes[i] = (i * 37 + len) & 0xFF;
  if (len > 2) { bytes[1] = 0; bytes[len - 1] = 0; }
  const expected = crypto.createHash('md5').update(bytes).digest('hex');
  const got = digest(bytes);
  check('binary MD5 length ' + len,
    got.err === 0 && got.hex === expected, got.hex);
}

// Overlapping input/output: the input must be snapshotted
// before the digest overwrites its first 16 bytes.
{
  const bytes = Buffer.from('abcdefghijklmnopqrstuvwxyz', 'ascii');
  const got = digest(bytes, SRC, SRC);
  check('overlapping digest output uses the original input',
    got.err === 0 && got.hex === 'c3fcd3d76192e4007dfb496cca67e13b',
    got.hex);
}

// Empty input does not need a source pointer.  A missing
// digest pointer, or a missing source for nonzero input, is a
// parameter error (sysErrParamErr) and writes nothing.
{
  cpu.mem.fill(0x5A, DST, DST + 16);
  cpu.w32(SP, 0);
  cpu.w16(SP + 4, 0);
  cpu.w32(SP + 6, DST);
  palm.traps[0xA2F1](palm);
  check('empty input with NULL strP returns errNone',
    (cpu.d[0] & 0xFFFF) === 0);
  check('empty input with NULL strP writes the empty digest',
    Buffer.from(cpu.mem.subarray(DST, DST + 16)).toString('hex') ===
      'd41d8cd98f00b204e9800998ecf8427e');

  cpu.mem.fill(0x5A, DST, DST + 16);
  cpu.w32(SP, 0);
  cpu.w16(SP + 4, 3);
  cpu.w32(SP + 6, DST);
  palm.traps[0xA2F1](palm);
  check('NULL strP with nonzero length returns sysErrParamErr',
    (cpu.d[0] & 0xFFFF) === 0x0502,
    'd0=' + (cpu.d[0] & 0xFFFF).toString(16));
  check('NULL strP error leaves digest untouched',
    [...cpu.mem.subarray(DST, DST + 16)].every(b => b === 0x5A));

  cpu.w32(SP, SRC);
  cpu.w16(SP + 4, 3);
  cpu.w32(SP + 6, 0);
  palm.traps[0xA2F1](palm);
  check('NULL digestP returns sysErrParamErr',
    (cpu.d[0] & 0xFFFF) === 0x0502,
    'd0=' + (cpu.d[0] & 0xFFFF).toString(16));
}

// Guest code path, using the documented stack layout:
// [strP @+0][strLen @+4][digestP @+6].
const src = `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        pea     $52010
        move.w  #3, -(sp)
        pea     abc
        sys     #$2f1
        lea     10(sp), sp
        move.w  d0, $52000
        moveq   #0, d0
        rts
abc:    .dc.b   "abc"
`;
const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('EncMD5Test', 'EMD5', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);
const cpu2 = new CPU68K();
const palm2 = new PalmOS(cpu2);
launchApp(cpu2, palm2, prcBytes);
let steps = 0;
while (!cpu2.halted && !palm2.appExited && steps < 2000000) { cpu2.step(); steps++; }
check('guest EncDigestMD5 returns errNone', cpu2.r16(0x52000) === 0);
check('guest EncDigestMD5 writes MD5("abc")',
  Buffer.from(cpu2.mem.subarray(0x52010, 0x52020)).toString('hex') ===
    '900150983cd24fb0d6963f7d28e17f72',
  Buffer.from(cpu2.mem.subarray(0x52010, 0x52020)).toString('hex'));
check('no CPU error', !cpu2.error, cpu2.error || '');
check('no unimplemented traps logged', palm2.trapLog.length === 0,
  JSON.stringify(palm2.trapLog));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAIL');
process.exit(fails === 0 ? 0 : 1);
