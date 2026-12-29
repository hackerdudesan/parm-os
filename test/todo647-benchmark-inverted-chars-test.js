'use strict';
/*
 * ToDo 647: Benchmark 3.1 comparison difference -- the bar labels
 * showed a black cell behind white text on Parm OS, while the
 * reference shows white text directly on the red bar.
 *
 * Benchmark fills each bar with fore=226 (red), keeps
 * text=255 (black) / back=0 (white), then draws the label with
 * WinDrawInvertedChars (documented as
 * `void WinDrawInvertedChars(const Char *chars, Int16 len,
 * Coord x, Coord y)`). The inverted form swaps the FOREGROUND
 * and background roles -- glyph in the back color, cell in the
 * fore color -- not text/back. Parm swapped text/back, so the
 * cell came out in the text color (black).
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
let fails = 0;
const check = (n, c, x) => {
  console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? ' -- ' + x : ''));
  if (!c) fails++;
};

// Trap level: fore=226, text=255, back=0 (the Benchmark state).
{
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  const SP = 0x2F0000, strP = SP + 0x200;
  const px = (x, y) => palm._getVal(palm._screenTarget(), x, y);
  const callByte = (trap, v) => {
    cpu.a[7] = SP; cpu.w16(SP, (v & 0xFF) << 8); palm.traps[trap](palm);
  };
  const callText = (trap, s, x, y) => {
    cpu.a[7] = SP;
    for (let i = 0; i < s.length; i++) cpu.w8(strP + i, s.charCodeAt(i));
    cpu.w32(SP, strP); cpu.w16(SP + 4, s.length);
    cpu.w16(SP + 6, x); cpu.w16(SP + 8, y);
    palm.traps[trap](palm);
  };
  callByte(0xA398, 226); // WinSetForeColor(red)
  callByte(0xA39A, 255); // WinSetTextColor(black)
  callByte(0xA399, 0);   // WinSetBackColor(white)
  callText(0xA22A, 'Pilot', 1, 28); // WinDrawInvertedChars
  let black = 0, red = 0, white = 0;
  for (let y = 28; y < 39; y++) for (let x = 0; x < 21; x++) {
    const v = px(x, y);
    if (v === 255) black++; else if (v === 226) red++; else if (v === 0) white++;
  }
  check('inverted cell is fore color, not text color', black === 0 && red > 100,
    'black=' + black + ' red=' + red);
  check('inverted glyph is back color', white > 20, 'white=' + white);
  // WinDrawChars still uses text/back in the same state.
  callText(0xA220, '31%', 30, 28);
  let inkBlack = 0;
  for (let y = 28; y < 39; y++) for (let x = 30; x < 48; x++) if (px(x, y) === 255) inkBlack++;
  check('WinDrawChars glyph stays text color', inkBlack > 10, 'black=' + inkBlack);
  // Default colors unchanged: white glyph on black cell.
  callByte(0xA398, 255); callByte(0xA39A, 255); callByte(0xA399, 0);
  callText(0xA22A, 'Ag', 10, 60);
  let cellBlack = 0, glyphWhite = 0;
  for (let y = 60; y < 71; y++) for (let x = 10; x < 24; x++) {
    if (px(x, y) === 255) cellBlack++; else if (px(x, y) === 0) glyphWhite++;
  }
  check('default inverted is white on black', cellBlack > 50 && glyphWhite > 5,
    'black=' + cellBlack + ' white=' + glyphWhite);
}

// Real app: Benchmark.PRC startup screen, Pilot label cell.
{
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  palm._setScreenMode(8, true);
  const prc = new Uint8Array(fs.readFileSync(__dirname + '/../testapp/Benchmark.PRC'));
  const sys = new Uint8Array(fs.readFileSync(__dirname + '/../bundleApp/System.prc'));
  const removed = JSON.parse(fs.readFileSync(
    __dirname + '/../testapp/real/NotIncludedResources.json', 'utf8'));
  launchApp(cpu, palm, prc, { systemBytes: sys, removedSysRes: removed });
  for (let i = 0; i < 3000000 && !cpu.halted && !palm.appExited; i++) {
    try { cpu.step(); } catch (e) { break; }
  }
  const t = palm._screenTarget();
  let black = 0, red = 0, white = 0;
  for (let y = 28; y < 39; y++) for (let x = 0; x < 21; x++) {
    const v = cpu.mem[t.base + y * t.rowBytes + x];
    if (v === 255) black++; else if (v === 226) red++; else if (v === 0) white++;
  }
  check('Benchmark Pilot label: no black cell', black === 0,
    'black=' + black + ' red=' + red + ' white=' + white);
  check('Benchmark Pilot label: white on red', red > 100 && white > 20,
    'red=' + red + ' white=' + white);
}

console.log(fails ? 'FAILURES: ' + fails : 'ALL PASS');
process.exit(fails ? 1 : 0);
