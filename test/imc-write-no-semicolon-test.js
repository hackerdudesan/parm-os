'use strict';
/*
 * §4-192 (ToDo 126): trap $A31C = ImcWriteNoSemicolon, called by
 * Address2 on its Send/vCard path (PIM monkey test 10000 inputs,
 * first at input #4008, seed 0xc17baa; captured real calls pass
 * short field strings, some empty).
 *
 * Documented signature (Palm OS 3.5 SDK header ImcUtils.h; the IMC
 * helpers are not in the API Reference):
 *   typedef void PutStringF(void *, const Char * const stringP);
 *   void ImcWriteNoSemicolon(void *outputStream,
 *                            PutStringF outputFunc,
 *                            const Char * const stringP);
 * The text is delivered through outputFunc(outputStream, chunk).
 * The semicolon is the IMC parameter delimiter, so each ';' in the
 * field is written as a space; everything else passes through.
 */
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS, trapName } = require(path.join(BASE, 'parmos.js'));
const { assemble } = require(path.join(BASE, 'asm68k.js'));
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

check('trap $A31C is named ImcWriteNoSemicolon',
  trapName(0xA31C) === 'ImcWriteNoSemicolon', trapName(0xA31C));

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
check('ImcWriteNoSemicolon is registered', typeof palm.traps[0xA31C] === 'function');

const SP = 0x30000, STR = 0x7000;
function writeNS(bytes) {
  for (let i = 0; i < bytes.length; i++) cpu.w8(STR + i, bytes[i]);
  cpu.w8(STR + bytes.length, 0);
  cpu.w32(OUTLEN, 0);
  cpu.w32(STREAM, 0);
  cpu.a[7] = SP;
  cpu.w32(SP, 0x12345678);      // outputStream
  cpu.w32(SP + 4, CB);          // outputFunc
  cpu.w32(SP + 8, STR);         // stringP
  palm.traps[0xA31C](palm);
  const n = cpu.r32(OUTLEN);
  let s = '';
  for (let i = 0; i < n; i++) s += String.fromCharCode(cpu.r8(OUT + i));
  return s;
}
const enc = (s) => [...s].map(c => c.charCodeAt(0));

check('plain field passes through', writeNS(enc('ck')) === 'ck');
check('stream argument reaches the callback', cpu.r32(STREAM) === 0x12345678,
  '0x' + cpu.r32(STREAM).toString(16));
check('empty string writes nothing', writeNS([]) === '');
check('semicolons become spaces', writeNS(enc('A;B;;C; D;E')) === 'A B  C  D E');
check('leading/trailing semicolons become spaces', writeNS(enc(';a;')) === ' a ');
check('other punctuation and non-ASCII pass through',
  writeNS([0x41, 0x2C, 0x3A, 0x82, 0xA0, 0x3B, 0x42]) === 'A,:  B');
{
  const long = [];
  for (let i = 0; i < 500; i++) long.push(i % 7 === 3 ? 0x3B : 0x41);
  const out = writeNS(long);
  check('long input is chunked losslessly',
    out === long.map(b => b === 0x3B ? ' ' : 'A').join(''), 'len=' + out.length);
}
check('no unimplemented traps logged', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
check('no CPU error', !cpu.error, cpu.error || '');

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
