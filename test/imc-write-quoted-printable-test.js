'use strict';
/*
 * §4-188 (ToDo 124): trap $A31B = ImcWriteQuotedPrintable, called by
 * Todo2 on its Send path (PIM monkey test, input #747).
 *
 * Documented signature (Palm OS 3.5 SDK header ImcUtils.h; the IMC
 * helpers are not in the API Reference):
 *   typedef void PutStringF(void *, const Char * const stringP);
 *   void ImcWriteQuotedPrintable(void *outputStream,
 *                                PutStringF outputFunc,
 *                                const Char *stringP,
 *                                const Boolean noSemicolons);
 * The encoded text is delivered through outputFunc(outputStream,
 * chunk); Todo2 passes its ExgSocketType and a helper that ExgSends
 * each chunk. Quoted-printable for an IMC field: printable ASCII
 * literal, '=' / control / non-ASCII bytes as =XX, newline as
 * =0D=0A, space/tab literal except trailing, ';' as =3B only when
 * noSemicolons is true. The Boolean lives in the HIGH byte of its
 * word slot.
 */
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS, trapName } = require(path.join(BASE, 'parmos.js'));
const { assemble } = require(path.join(BASE, 'asm68k.js'));
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

check('trap $A31B is named ImcWriteQuotedPrintable',
  trapName(0xA31B) === 'ImcWriteQuotedPrintable', trapName(0xA31B));

// PutStringF callback at $40000: records the stream argument at
// $5FF8 and appends each chunk to the buffer at $6000 (length at
// $5FFC).
const CB = 0x40000, OUT = 0x6000, OUTLEN = 0x5FFC, STREAM = 0x5FF8;
const cbBytes = assemble(`
        .org $40000
PutString:
        move.l  4(sp), $5FF8
        movea.l 8(sp), a0
        move.l  $5FFC, d0
        lea     $6000, a1
        adda.l  d0, a1
loop:   move.b  (a0)+, d0
        beq     done
        move.b  d0, (a1)+
        bra     loop
done:   move.b  #0, (a1)
        lea     $6000, a0
        suba.l  a0, a1
        move.l  a1, $5FFC
        rts
`);

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install();
cpu.mem.set(cbBytes.slice(CB, CB + 256), CB);
check('ImcWriteQuotedPrintable is registered', typeof palm.traps[0xA31B] === 'function');

const SP = 0x30000, STR = 0x7000;
function writeQP(bytes, noSemicolons, lowResidue) {
  for (let i = 0; i < bytes.length; i++) cpu.w8(STR + i, bytes[i]);
  cpu.w8(STR + bytes.length, 0);
  cpu.w32(OUTLEN, 0);
  cpu.w32(STREAM, 0);
  cpu.a[7] = SP;
  cpu.w32(SP, 0x12345678);      // outputStream
  cpu.w32(SP + 4, CB);          // outputFunc
  cpu.w32(SP + 8, STR);         // stringP
  cpu.w8(SP + 12, noSemicolons ? 1 : 0);   // Boolean, high byte
  cpu.w8(SP + 13, lowResidue || 0);        // low-byte residue
  palm.traps[0xA31B](palm);
  const n = cpu.r32(OUTLEN);
  let s = '';
  for (let i = 0; i < n; i++) s += String.fromCharCode(cpu.r8(OUT + i));
  return s;
}
const enc = (s) => [...s].map(c => c.charCodeAt(0));

check('plain ASCII passes through', writeQP(enc('Hello, world!'), false) === 'Hello, world!');
check('stream argument reaches the callback', cpu.r32(STREAM) === 0x12345678,
  '0x' + cpu.r32(STREAM).toString(16));
check('equals sign is encoded', writeQP(enc('a=b'), false) === 'a=3Db');
check('non-ASCII bytes are encoded', writeQP([0x82, 0xA0, 0x41], false) === '=82=A0A');
check('control bytes are encoded', writeQP([0x41, 0x01, 0x7F, 0x42], false) === 'A=01=7FB');
check('LF becomes =0D=0A', writeQP(enc('a\nb'), false) === 'a=0D=0Ab');
check('CRLF becomes one =0D=0A', writeQP(enc('a\r\nb'), false) === 'a=0D=0Ab');
check('semicolon literal when noSemicolons is false',
  writeQP(enc('a;b'), false, 0xFF) === 'a;b');
check('semicolon encoded when noSemicolons is true',
  writeQP(enc('a;b'), true) === 'a=3Bb');
check('inner space/tab literal, trailing space encoded',
  writeQP(enc('a b\tc '), false) === 'a b\tc=20');
check('space before newline encoded', writeQP(enc('a \nb'), false) === 'a=20=0D=0Ab');
check('empty string writes nothing', writeQP([], false) === '');
{
  const long = new Array(500).fill(0x82);
  const out = writeQP(long, false);
  check('long input is chunked losslessly', out === '=82'.repeat(500), 'len=' + out.length);
}
check('no unimplemented traps logged', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
check('no CPU error', !cpu.error, cpu.error || '');

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
