'use strict';
const { assemble } = require('../asm68k.js');
const { CPU68K } = require('../cpu68k.js');

let fails = 0;
function words(bytes, at, n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(((bytes[at + i * 2] << 8) | bytes[at + i * 2 + 1]).toString(16).padStart(4, '0'));
  return out.join(' ');
}
function checkWords(name, src, at, expected) {
  const bytes = assemble(src);
  const got = words(bytes, at, expected.split(' ').length);
  const ok = got === expected;
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (ok ? '' : ' — got ' + got + ' want ' + expected));
  if (!ok) fails++;
}
function checkRun(name, src, addr, expected) {
  const bytes = assemble(src);
  const cpu = new CPU68K();
  cpu.loadRom(bytes);
  cpu.reset();
  cpu.run(100000);
  const got = cpu.r32(addr);
  const ok = cpu.halted && !cpu.error && got === expected;
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (ok ? '' : ' — got ' + got + ' want ' + expected + ' err=' + cpu.error));
  if (!ok) fails++;
}

const H = '.org $0\n.dc.l $80000, $400\n.org $400\n';

checkWords('moveq/add/store', H + 'moveq #5, d0\nmoveq #7, d1\nadd.l d1, d0\nmove.l d0, $2000\nsys #0\n',
  0x400, '7005 7207 d081 23c0 0000 2000 a000');

checkWords('movem pair', H + 'move.l #$11223344, d2\nmovem.l d2, -(sp)\nmoveq #0, d2\nmovem.l (sp)+, d2\nmove.l d2, $200c\nsys #0\n',
  0x400, '243c 1122 3344 48e7 2000 7400 4cdf 0004 23c2 0000 200c a000');

checkWords('mul/div/cmpi', H + 'move.w #300, d0\nmulu #7, d0\ndivu #7, d0\ncmpi.b #5, d0\nsys #0\n',
  0x400, '303c 012c c0fc 0007 80fc 0007 0c00 0005 a000');

checkRun('dbra sum 1..10', H + 'moveq #10, d7\nmoveq #0, d0\nloop: add.l d7, d0\ndbra d7, loop\nmove.l d0, $2004\nsys #0\n',
  0x2004, 55);

checkRun('bsr double', H + 'moveq #21, d0\nbsr sub\nmove.l d0, $2008\nsys #0\nsub: add.l d0, d0\nrts\n',
  0x2008, 42);

checkRun('fib(15)=610 via stack args', `
.org $0
.dc.l $80000, $400
.org $400
start:
  move.l #15, -(sp)
  bsr fib
  addq.l #4, sp
  move.l d0, $2010
  sys #0
fib:
  move.l 4(sp), d0
  cmpi.l #2, d0
  bhs fib_rec
  rts
fib_rec:
  movem.l d2-d3, -(sp)
  move.l 12(sp), d2
  move.l d2, d3
  subq.l #1, d2
  move.l d2, -(sp)
  bsr fib
  addq.l #4, sp
  move.l d0, -(sp)
  subq.l #2, d3
  move.l d3, -(sp)
  bsr fib
  addq.l #4, sp
  add.l (sp)+, d0
  movem.l (sp)+, d2-d3
  rts
`, 0x2010, 610);

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails ? 1 : 0);
