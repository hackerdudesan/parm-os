'use strict';
/*
 * firmware-text-test.js — glyph-level regression test for the firmware's
 * own text rendering (launcher / ABOUT / MEMO screens).
 *
 * Background: asm68k.js encoded the shift-type field with LS and ROX
 * swapped, and cpu68k.js had the same swap, so the two cancelled — until
 * the CPU side was fixed for real .prc apps (BigClock). From then on the
 * firmware's `lsl.l #3` in draw_char executed as ROXL and picked up the
 * X flag, shifting every glyph index by a few bytes: firmware text
 * rendered as scrambled letter-like glyphs while all other tests (which
 * never inspect glyph shapes) kept passing.
 *
 * This test pins (a) the assembler's shift encodings to the real
 * Motorola values, (b) the actual rendered pixel patterns of known
 * strings against font.js GLYPHS, and (c) a full-screen hash of ABOUT.
 */
const { CPU68K, FB_ADDR, FB_SIZE } = require('../cpu68k.js');
const { assemble } = require('../asm68k.js');
const { GLYPHS } = require('../font.js');
const { buildFirmwareRom } = require('./firmware-fixture.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' — ' + extra : ''));
  if (!cond) fails++;
}

// ---- (a) assembler shift encodings (Motorola type field: AS=0, LS=1, ROX=2, RO=3)
function asmWord(src) {
  const b = assemble(src);
  return (b[0] << 8) | b[1];
}
check('asm lsl.l #3,d0 = 0xE788', asmWord('lsl.l #3, d0') === 0xE788, 'got 0x' + asmWord('lsl.l #3, d0').toString(16));
check('asm roxl.l #3,d0 = 0xE790', asmWord('roxl.l #3, d0') === 0xE790, 'got 0x' + asmWord('roxl.l #3, d0').toString(16));
check('asm lsr.l #3,d0 = 0xE688', asmWord('lsr.l #3, d0') === 0xE688, 'got 0x' + asmWord('lsr.l #3, d0').toString(16));
check('asm roxr.l #3,d0 = 0xE690', asmWord('roxr.l #3, d0') === 0xE690, 'got 0x' + asmWord('roxr.l #3, d0').toString(16));
check('asm lsr.b d0,d1 = 0xE029', asmWord('lsr.b d0, d1') === 0xE029, 'got 0x' + asmWord('lsr.b d0, d1').toString(16));
check('asm asl.w #1,d2 = 0xE342', asmWord('asl.w #1, d2') === 0xE342, 'got 0x' + asmWord('asl.w #1, d2').toString(16));
check('asm rol.l #2,d3 = 0xE59B', asmWord('rol.l #2, d3') === 0xE59B, 'got 0x' + asmWord('rol.l #2, d3').toString(16));
check('asm ror.w #8,d7 = 0xE05F', asmWord('ror.w #8, d7') === 0xE05F, 'got 0x' + asmWord('ror.w #8, d7').toString(16));
check('asm lsl.w (a0) = 0xE3D0', asmWord('lsl.w (a0)') === 0xE3D0, 'got 0x' + asmWord('lsl.w (a0)').toString(16));
check('asm roxl.w (a0) = 0xE5D0', asmWord('roxl.w (a0)') === 0xE5D0, 'got 0x' + asmWord('roxl.w (a0)').toString(16));

// ---- boot the firmware fixture, assembled in memory (the shipped
// page no longer embeds it; user decision 2026-12-09)
const rom = buildFirmwareRom();
const cpu = new CPU68K();
cpu.loadRom(rom);
cpu.reset();
function run(n) { cpu.run(n); if (cpu.error) throw new Error('CPU error: ' + cpu.error); }
function pixel(x, y) {
  const b = cpu.mem[FB_ADDR + y * 20 + (x >> 3)];
  return (b >> (7 - (x & 7))) & 1;
}
function pen(down, x, y) {
  cpu.mem[0xFF0000] = down ? 1 : 0;
  cpu.w16(0xFF0002, x); cpu.w16(0xFF0004, y);
}
function tap(x, y) { pen(true, x, y); run(120000); pen(false, x, y); run(120000); }

// Extract one 5x7 character cell. invert=true for white-on-black (title bar).
function cellRows(x0, y0, invert) {
  const rows = [];
  for (let r = 0; r < 7; r++) {
    let s = '';
    for (let c = 0; c < 5; c++) {
      let p = pixel(x0 + c, y0 + r);
      if (invert) p = p ? 0 : 1;
      s += p ? '#' : '.';
    }
    rows.push(s);
  }
  return rows;
}
function glyphOf(ch) {
  let c = ch;
  if (c >= 'a' && c <= 'z') c = c.toUpperCase(); // firmware folds lowercase
  return GLYPHS[c] || GLYPHS[' '];
}
function checkText(name, x0, y0, invert, text) {
  for (let i = 0; i < text.length; i++) {
    const got = cellRows(x0 + i * 6, y0, invert);
    const want = glyphOf(text[i]);
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      check(name + ' char[' + i + ']=' + JSON.stringify(text[i]), false,
        'got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want));
      return;
    }
  }
  check(name + ' "' + text + '" glyphs exact', true);
}
function fbHash() {
  let h = 0;
  for (let i = 0; i < FB_SIZE; i++) h = (h * 31 + cpu.mem[FB_ADDR + i]) >>> 0;
  return h;
}

run(400000);
// (b1) launcher title bar: "Parm OS 1.0" centered, white-on-black.
// width = 11*6-1 = 65, x = (160-65)>>1 = 47, y = 2.
checkText('launcher title', 47, 2, true, 'Parm OS 1.0');
// (b2) launcher icon labels (black on white, y=74/136)
checkText('launcher label MEMO', 32, 74, false, 'MEMO');
checkText('launcher label ABOUT', 101, 136, false, 'ABOUT');
checkText('launcher hint', 47, 150, false, 'TAP AN ICON');

// (b3) ABOUT screen, opened via its icon
tap(116, 114);
run(200000);
checkText('about title', 65, 2, true, 'ABOUT'); // width 5*6-1=29, x=(160-29)>>1=65
checkText('about line1', 8, 24, false, 'Parm OS 1.0');
checkText('about line2', 8, 36, false, 'A CLEAN-ROOM PALM-STYLE');
checkText('about line5', 8, 84, false, 'CPU 68000 - LCD 160X160');
checkText('about line6', 8, 96, false, 'NO ROM. NO COPIED CODE.');
// (c) full-screen hash of the ABOUT screen (guards any other glyph drift)
check('about screen hash', fbHash() === 0x8C9E4576, 'hash=0x' + fbHash().toString(16));

// back via HOME, then MEMO screen text
cpu.mem[0xFF0006] = 1; run(120000); cpu.mem[0xFF0006] = 0; run(120000);
tap(44, 52);
checkText('memo line1', 8, 24, false, 'HELLO FROM A TINY');
checkText('memo line4', 8, 60, false, 'CLEAN-ROOM FIRMWARE.');

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails ? 1 : 0);
