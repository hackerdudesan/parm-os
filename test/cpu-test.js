'use strict';
const { CPU68K } = require('../cpu68k.js');

function buildRom(words) {
  // vectors: SP=0x80000, PC=0x400 ; code words placed at 0x400
  const rom = new Uint8Array(0x10000);
  const dv = new DataView(rom.buffer);
  dv.setUint32(0, 0x80000);
  dv.setUint32(4, 0x400);
  words.forEach((w, i) => dv.setUint16(0x400 + i * 2, w));
  return rom;
}
function run(words) {
  const cpu = new CPU68K();
  cpu.loadRom(buildRom(words));
  cpu.reset();
  cpu.run(100000);
  return cpu;
}
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' — ' + extra : ''));
  if (!cond) fails++;
}

// T1: MOVEQ/ADD/store
let cpu = run([0x7005, 0x7207, 0xD081, 0x23C0, 0x0000, 0x2000, 0xA000]);
check('T1 add+store', cpu.halted && !cpu.error && cpu.r32(0x2000) === 12, 'mem=' + cpu.r32(0x2000) + ' err=' + cpu.error);

// T2: DBRA loop sum 1..10 = 55
cpu = run([0x7E0A, 0x7000, 0xD087, 0x51CF, 0xFFFC, 0x23C0, 0x0000, 0x2004, 0xA000]);
check('T2 dbra sum', cpu.halted && !cpu.error && cpu.r32(0x2004) === 55, 'mem=' + cpu.r32(0x2004) + ' err=' + cpu.error);

// T3: BSR/RTS double(21)=42
cpu = run([0x7015, 0x6100, 0x000A, 0x23C0, 0x0000, 0x2008, 0xA000, 0xD080, 0x4E75]);
check('T3 bsr/rts', cpu.halted && !cpu.error && cpu.r32(0x2008) === 42, 'mem=' + cpu.r32(0x2008) + ' err=' + cpu.error);

// T4: MOVEM predecrement/postincrement roundtrip
cpu = run([0x243C, 0x1122, 0x3344, 0x48E7, 0x2000, 0x7400, 0x4CDF, 0x0004, 0x23C2, 0x0000, 0x200C, 0xA000]);
check('T4 movem', cpu.halted && !cpu.error && (cpu.r32(0x200C) >>> 0) === 0x11223344 && cpu.a[7] === 0x80000,
  'mem=0x' + (cpu.r32(0x200C) >>> 0).toString(16) + ' sp=0x' + cpu.a[7].toString(16) + ' err=' + cpu.error);

// T5: byte ops + CMP/BEQ: if (5==5) store 0xAA else 0xBB
// MOVEQ #5,D0 (7005); CMPI.B #5,D0 -> 0x0C00 0005 ; BEQ +4 -> 0x6704? BEQ disp: skip MOVEQ #0xBB
// MOVEQ #-69 (0xBB as byte = -69) D1 -> 0x72BB ; BRA +2 -> 0x6002 ; MOVEQ #-86 (0xAA) D1 -> 0x72AA
// MOVE.B D1,(0x2010).W -> MOVE.B Dn,(abs).W: 0011 001 000 001 000 = 0x33C1? dest mode 111 reg 000 => opcode: size B=0001, dest reg 000 mode 111, src mode 000 reg 001 => 0001 000 111 000 001 = 0x11C1, then addr 0x2010
cpu = run([0x7005, 0x0C00, 0x0005, 0x6704, 0x72BB, 0x6002, 0x72AA, 0x11C1, 0x2010, 0xA000]);
check('T5 cmp/beq', cpu.halted && !cpu.error && cpu.r8(0x2010) === 0xAA, 'mem=0x' + cpu.r8(0x2010).toString(16) + ' err=' + cpu.error);

// T6: MULU/DIVU: 300*7=2100; 2100/7=300 rem 0 -> pack (rem<<16|q)
// MOVE.W #300,D0 -> 0x303C 012C ; MULU #7? MULU needs EA: MULU.W #7,D0 -> 0xC0FC 0007
// DIVU.W #7,D0 -> 0x80FC 0007 ; MOVE.L D0,(0x2014).L
cpu = run([0x303C, 0x012C, 0xC0FC, 0x0007, 0x80FC, 0x0007, 0x23C0, 0x0000, 0x2014, 0xA000]);
check('T6 mul/div', cpu.halted && !cpu.error && (cpu.r32(0x2014) & 0xFFFF) === 300 && (cpu.r32(0x2014) >>> 16) === 0,
  'mem=0x' + (cpu.r32(0x2014) >>> 0).toString(16) + ' err=' + cpu.error);

// T7/T8: CMP.W flags must come from the SIZE-MASKED operands only.
// MOVE.L #$20000010,D0 leaves pointer residue (0x2000) in D0's high
// word; CMP.W (A0),D0 against 11 must still report no borrow, so
// BLS is NOT taken. (Regression: flagsSub/flagsAdd computed C from
// the unmasked result, so any high-word residue set C spuriously
// and unsigned branches after word/byte compares misfired -- this
// is what zeroed Memo Pad's scroll-bar max. See memo-edit-test.)
// MOVE.L #imm,D0 203C ; MOVE.W #11,($2000).W 33FC 000B 2000 ;
// LEA ($2000).W,A0 41F8 2000 ; CMP.W (A0),D0 B050 ; BLS +4 6304 ;
// MOVEQ #0xBB,D1 72BB ; BRA +2 6002 ; MOVEQ #0xAA,D1 72AA ;
// MOVE.B D1,($2010).W 11C1 2010 ; halt A000
cpu = run([0x203C, 0x2000, 0x0010, 0x33FC, 0x000B, 0x2000, 0x41F8, 0x2000, 0xB050, 0x6304, 0x72BB, 0x6002, 0x72AA, 0x11C1, 0x2010, 0xA000]);
check('T7 cmp.w dirty-high BLS not taken (16 vs 11)', cpu.halted && !cpu.error && cpu.r8(0x2010) === 0xBB, 'mem=0x' + cpu.r8(0x2010).toString(16) + ' err=' + cpu.error);
// Same with D0 low word 5 (< 11): the borrow is real, BLS taken.
cpu = run([0x203C, 0x2000, 0x0005, 0x33FC, 0x000B, 0x2000, 0x41F8, 0x2000, 0xB050, 0x6304, 0x72BB, 0x6002, 0x72AA, 0x11C1, 0x2010, 0xA000]);
check('T8 cmp.w dirty-high BLS taken (5 vs 11)', cpu.halted && !cpu.error && cpu.r8(0x2010) === 0xAA, 'mem=0x' + cpu.r8(0x2010).toString(16) + ' err=' + cpu.error);

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails ? 1 : 0);
