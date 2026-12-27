// Differential tests for 68000 instructions used by soft-float code.
// Encodings built from bit fields to avoid hand-hex mistakes.
const { CPU68K } = require('../cpu68k.js');

let fails = 0;
function run(code, setup) {
  const cpu = new CPU68K();
  const base = 0x1000;
  code.forEach((b, i) => { cpu.mem[base + i] = b; });
  cpu.mem[base + code.length] = 0x4E; cpu.mem[base + code.length + 1] = 0x75; // RTS
  cpu.a[7] = 0x8000;
  cpu.w32(0x8000, 0x2000);
  cpu.mem[0x2000] = 0x60; cpu.mem[0x2001] = 0xFE; // BRA *
  if (setup) setup(cpu);
  cpu.pc = base;
  for (let i = 0; i < 200; i++) { cpu.step(); if (cpu.pc === 0x2000) break; }
  return cpu;
}
function chk(name, got, want) {
  const ok = (got >>> 0) === (want >>> 0);
  if (!ok) { fails++; console.log('FAIL', name, 'got 0x' + (got >>> 0).toString(16), 'want 0x' + (want >>> 0).toString(16)); }
  else console.log('ok  ', name);
}
const W = (...ws) => { const out = []; for (const w of ws) out.push((w >> 8) & 0xFF, w & 0xFF); return out; };
// shift/rotate: 0xE000 | cnt<<9 | dir<<8 | size<<6 | ir<<5 | type<<3 | reg
const SH = (cnt, dir, size, ir, type, reg) => 0xE000 | (cnt << 9) | (dir << 8) | (size << 6) | (ir << 5) | (type << 3) | reg;
const AS = 0, LS = 1, ROX = 2, RO = 3, L = 1, R = 0, SZL = 2, SZW = 1;

chk('LSL.L #8', run(W(SH(0, L, SZL, 0, LS, 0)), c => { c.d[0] = 0x01020304; }).d[0], 0x02030400);
chk('LSL.L D1,D0 by31', run(W(SH(1, L, SZL, 1, LS, 0)), c => { c.d[0] = 3; c.d[1] = 31; }).d[0], 0x80000000);
chk('LSR.L D1,D0 by31', run(W(SH(1, R, SZL, 1, LS, 0)), c => { c.d[0] = 0x80000000; c.d[1] = 31; }).d[0], 1);
chk('LSR.L D1,D0 by32', run(W(SH(1, R, SZL, 1, LS, 0)), c => { c.d[0] = 0xFFFFFFFF; c.d[1] = 32; }).d[0], 0);
chk('LSL.L D1,D0 cnt 0x105', run(W(SH(1, L, SZL, 1, LS, 0)), c => { c.d[0] = 1; c.d[1] = 0x105; }).d[0], 32);
chk('ASR.L D1,D0 by31', run(W(SH(1, R, SZL, 1, AS, 0)), c => { c.d[0] = 0x80000000; c.d[1] = 31; }).d[0], 0xFFFFFFFF);
chk('ROL.L #8', run(W(SH(0, L, SZL, 0, RO, 0)), c => { c.d[0] = 0x80000001; }).d[0], 0x00000180);
chk('ROR.L #8', run(W(SH(0, R, SZL, 0, RO, 0)), c => { c.d[0] = 0x80000001; }).d[0], 0x01800000);
chk('LSL.W #8 keeps hi', run(W(SH(0, L, SZW, 0, LS, 0)), c => { c.d[0] = 0xAAAA0102; }).d[0], 0xAAAA0200);
chk('LSR.W D1,D0 by16', run(W(SH(1, R, SZW, 1, LS, 0)), c => { c.d[0] = 0xAAAAFFFF; c.d[1] = 16; }).d[0], 0xAAAA0000);
{
  const cpu = run(W(SH(1, L, SZL, 1, ROX, 0)), c => { c.d[0] = 0x80000000; c.d[1] = 1; c.sr |= 0x10; });
  chk('ROXL.L by1 X=1', cpu.d[0], 1);
}
{
  const cpu = run(W(SH(1, R, SZL, 1, ROX, 0)), c => { c.d[0] = 1; c.d[1] = 1; c.sr |= 0x10; });
  chk('ROXR.L by1 X=1', cpu.d[0], 0x80000000);
}
// ADDX.L D1,D0 = 0xD000 | dy<<9 | 1<<8 | size<<6 | rm<<3... bits5-3 = 000 (reg) with source reg at 2-0
const ADDX = (dy, size, rm, dx) => 0xD000 | (dy << 9) | 0x100 | (size << 6) | (rm << 3) | dx;
const SUBX = (dy, size, rm, dx) => 0x9000 | (dy << 9) | 0x100 | (size << 6) | (rm << 3) | dx;
{
  const cpu = run(W(ADDX(0, 2, 0, 1)), c => { c.d[0] = 0xFFFFFFFF; c.d[1] = 0; c.sr |= 0x10; });
  chk('ADDX.L carry-in', cpu.d[0], 0);
}
{
  const cpu = run(W(ADDX(0, 2, 0, 1)), c => { c.d[0] = 5; c.d[1] = 7; c.sr &= ~0x10; });
  chk('ADDX.L no carry', cpu.d[0], 12);
}
{
  const cpu = run(W(SUBX(0, 2, 0, 1)), c => { c.d[0] = 0; c.d[1] = 0; c.sr |= 0x10; });
  chk('SUBX.L borrow-in', cpu.d[0], 0xFFFFFFFF);
}
{
  // 64-bit add chain: D0:D1 = 0x00000000_FFFFFFFF + 1 via ADDX: first ADD.L D2,D1 (sets X), then ADDX.L D3,D0
  const cpu = run(W(0xD282, ADDX(0, 2, 0, 3)), c => { c.d[0] = 0; c.d[1] = 0xFFFFFFFF; c.d[2] = 1; c.d[3] = 0; });
  chk('64-bit add low', cpu.d[1], 0);
  chk('64-bit add high', cpu.d[0], 1);
}
// DIVU.W D1,D0 non-overflow: 0x50000 / 0x100 = 0x500 rem 0
chk('DIVU 0x50000/0x100', run(W(0x80C1), c => { c.d[0] = 0x50000; c.d[1] = 0x100; }).d[0], 0x500);
// BSET.L D1,D0 (bit number reg in bits 11-9): 0x0100 | 1<<9 | 3<<6 | 0
chk('BSET.L bit31', run(W(0x0100 | (1 << 9) | (3 << 6) | 0), c => { c.d[0] = 0; c.d[1] = 31; }).d[0], 0x80000000);
chk('BCLR.L bit0', run(W(0x0100 | (1 << 9) | (2 << 6) | 0), c => { c.d[0] = 0xFF; c.d[1] = 0; }).d[0], 0xFE);
chk('MULU 0x1234*0x5678', run(W(0xC0C1), c => { c.d[0] = 0x1234; c.d[1] = 0x5678; }).d[0], 0x1234 * 0x5678);
{
  const cpu = run(W(0x4080), c => { c.d[0] = 0; c.sr |= 0x10; }); // NEGX.L D0
  chk('NEGX.L X=1', cpu.d[0], 0xFFFFFFFF);
}
console.log(fails ? fails + ' FAILURES' : 'ALL OK');
