'use strict';
/* End-to-end fixture test: boot the retired firmware program,
 * tap through every screen, screenshot each. The shipped page no
 * longer embeds this firmware (user decision 2026-12-09). */
const fs = require('fs');
const path = require('path');
const { CPU68K, FB_ADDR, FB_SIZE } = require('../cpu68k.js');
const { saveFbPng } = require('./dump-png.js');
const { buildFirmwareRom } = require('./firmware-fixture.js');

const SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

const rom = buildFirmwareRom();
const cpu = new CPU68K();
cpu.loadRom(rom);
cpu.reset();

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function run(n) { cpu.run(n); if (cpu.error) throw new Error('CPU error: ' + cpu.error); }
function fbHash() {
  let h = 0;
  for (let i = 0; i < FB_SIZE; i++) h = (h * 31 + cpu.mem[FB_ADDR + i]) >>> 0;
  return h;
}
function fbPixels() {
  let n = 0;
  for (let i = 0; i < FB_SIZE; i++) { let b = cpu.mem[FB_ADDR + i]; while (b) { n += b & 1; b >>= 1; } }
  return n;
}
function pixel(x, y) {
  const b = cpu.mem[FB_ADDR + y * 20 + (x >> 3)];
  return (b >> (7 - (x & 7))) & 1;
}
function pen(down, x, y) {
  cpu.mem[0xFF0000] = down ? 1 : 0;
  cpu.w16(0xFF0002, x); cpu.w16(0xFF0004, y);
}
function tap(x, y) { pen(true, x, y); run(120000); pen(false, x, y); run(120000); }

// 1. boot to launcher
run(400000);
check('boot: no halt/error', !cpu.halted && !cpu.error, 'err=' + cpu.error);
check('boot: launcher drawn', fbPixels() > 1500, 'pixels=' + fbPixels());
const launcherHash = fbHash();
saveFbPng(cpu, path.join(SHOTS, '1-launcher.png'));

// 2. MEMO
tap(44, 52);
check('memo: screen changed', fbHash() !== launcherHash);
saveFbPng(cpu, path.join(SHOTS, '2-memo.png'));
tap(80, 140);
check('memo: back to launcher', fbHash() === launcherHash);

// 3. DRAW + scribble
tap(116, 52);
const drawHash = fbHash();
check('draw: screen changed', drawHash !== launcherHash);
pen(true, 30, 60);
for (let x = 30; x <= 90; x += 5) { pen(true, x, 60); run(30000); }
for (let y = 60; y <= 100; y += 5) { pen(true, 90, y); run(30000); }
pen(false, 90, 100); run(60000);
check('draw: stroke pixels present', pixel(60, 60) === 1 && pixel(90, 80) === 1,
  'p(60,60)=' + pixel(60, 60) + ' p(90,80)=' + pixel(90, 80));
saveFbPng(cpu, path.join(SHOTS, '3-draw.png'));
tap(40, 6); // title bar (left side) exits
check('draw: back to launcher', fbHash() === launcherHash);

// 4. CPU TEST
tap(44, 114);
run(3000000);
check('cpu: screen changed', fbHash() !== launcherHash);
saveFbPng(cpu, path.join(SHOTS, '4-cpu.png'));
tap(80, 140);
check('cpu: back to launcher', fbHash() === launcherHash);

// 5. ABOUT, leave via HOME button
tap(116, 114);
check('about: screen changed', fbHash() !== launcherHash);
saveFbPng(cpu, path.join(SHOTS, '5-about.png'));
cpu.mem[0xFF0006] = 1; run(120000); cpu.mem[0xFF0006] = 0; run(120000);
check('about: HOME returns to launcher', fbHash() === launcherHash);

check('end: still running clean', !cpu.halted && !cpu.error, 'err=' + cpu.error + ' cycles=' + cpu.cycles);
console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails ? 1 : 0);
