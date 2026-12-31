'use strict';
/*
 * ToDo 658: Benchmark 3.1 comparison difference -- the percentage
 * numbers right of each red bar were black on Parm OS and red
 * (the bar color) on the reference emulator.
 *
 * Benchmark never calls WinSetTextColor. It sets the color with
 * the legacy WinSetColors (documented prototype
 * `void WinSetColors(const RGBColorType *newForeColorP,
 * RGBColorType *oldForeColorP, const RGBColorType
 * *newBackColorP, RGBColorType *oldBackColorP)`), fills the bar
 * with WinDrawRectangle, then draws the percentage with
 * WinDrawChars (documented as `void WinDrawChars(const Char
 * *chars, Int16 len, Coord x, Coord y)`). On the reference the
 * glyphs come out in the foreground color, so setting the
 * foreground color also sets the text color; an explicit
 * WinSetTextColor (documented as `IndexedColorType
 * WinSetTextColor(IndexedColorType textColor)`) afterwards
 * still overrides the text color alone (ToDo 647's state).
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

{
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  const SP = 0x2F0000, strP = SP + 0x200;
  const px = (x, y) => palm._getVal(palm._screenTarget(), x, y);
  const callByte = (trap, v) => {
    cpu.a[7] = SP; cpu.w16(SP, (v & 0xFF) << 8); palm.traps[trap](palm);
  };
  const callText = (s, x, y) => {
    cpu.a[7] = SP;
    for (let i = 0; i < s.length; i++) cpu.w8(strP + i, s.charCodeAt(i));
    cpu.w32(SP, strP); cpu.w16(SP + 4, s.length);
    cpu.w16(SP + 6, x); cpu.w16(SP + 8, y);
    palm.traps[0xA220](palm); // WinDrawChars
  };
  const ink = (x0, y0, x1, y1, v) => {
    let n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (px(x, y) === v) n++;
    return n;
  };

  // WinSetColors with a red foreground (Benchmark's exact path):
  // RGB 128,0,0 resolves to index 226 in the 8bpp palette.
  const foreP = SP + 0x300, backP = SP + 0x310;
  cpu.w8(foreP, 0); cpu.w8(foreP + 1, 128); cpu.w8(foreP + 2, 0); cpu.w8(foreP + 3, 0);
  cpu.w8(backP, 0); cpu.w8(backP + 1, 255); cpu.w8(backP + 2, 255); cpu.w8(backP + 3, 255);
  cpu.a[7] = SP;
  cpu.w32(SP, foreP); cpu.w32(SP + 4, 0); cpu.w32(SP + 8, backP); cpu.w32(SP + 12, 0);
  palm.traps[0xA304](palm); // WinSetColors
  check('WinSetColors fore=226', palm.foreColor === 226, 'fore=' + palm.foreColor);
  check('WinSetColors text follows fore', palm.textColor === 226, 'text=' + palm.textColor);
  callText('31%', 23, 28);
  check('percentage glyphs are red, not black',
    ink(23, 28, 42, 39, 226) > 20 && ink(23, 28, 42, 39, 255) === 0,
    'red=' + ink(23, 28, 42, 39, 226) + ' black=' + ink(23, 28, 42, 39, 255));

  // WinSetForeColor likewise; explicit WinSetTextColor overrides.
  callByte(0xA398, 63); // WinSetForeColor(blue)
  check('WinSetForeColor text follows fore', palm.textColor === 63, 'text=' + palm.textColor);
  callByte(0xA39A, 255); // WinSetTextColor(black)
  callText('71%', 23, 44);
  check('explicit WinSetTextColor still wins for WinDrawChars',
    ink(23, 44, 42, 55, 255) > 20 && ink(23, 44, 42, 55, 63) === 0,
    'black=' + ink(23, 44, 42, 55, 255) + ' blue=' + ink(23, 44, 42, 55, 63));

  // WinSetForeColorRGB likewise.
  const rgbP = SP + 0x320;
  cpu.w8(rgbP, 0); cpu.w8(rgbP + 1, 128); cpu.w8(rgbP + 2, 0); cpu.w8(rgbP + 3, 0);
  cpu.a[7] = SP; cpu.w32(SP, rgbP); cpu.w32(SP + 4, 0);
  palm.traps[0xA3E8](palm); // WinSetForeColorRGB
  check('WinSetForeColorRGB text follows fore',
    palm.foreColor === 226 && palm.textColor === 226,
    'fore=' + palm.foreColor + ' text=' + palm.textColor);
}

// Real app: Benchmark.PRC startup, Pilot percentage cell.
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
  for (let y = 28; y < 39; y++) for (let x = 23; x < 42; x++) {
    const v = cpu.mem[t.base + y * t.rowBytes + x];
    if (v === 255) black++; else if (v === 226) red++; else if (v === 0) white++;
  }
  check('Benchmark 31%: red glyphs on white, no black',
    red > 20 && black === 0 && white > 100,
    'red=' + red + ' black=' + black + ' white=' + white);
}

console.log(fails ? 'FAILURES: ' + fails : 'ALL PASS');
process.exit(fails ? 1 : 0);
