'use strict';
/*
 * §4-48 (2026-11-27): DispChars startup screen vs the real ROM
 * (Cloudpilot, OS 3.5 ROM, Palm Vx profile — measured in the dev
 * VM / reference emulator). The character table must match the
 * ROM pixel for pixel. Two Parm OS bugs broke that:
 *  (1) Undefined characters were drawn as '?' in text fonts.
 *      Hardware always draws the font's own missing glyph (the
 *      hollow box stored after the last character of every NFNT);
 *      _missingGlyphIdx now returns that glyph for every font.
 *  (2) WinDrawChars stopped at an embedded NUL byte: readStr
 *      treated the explicit length as a C-string cap, so char
 *      0x00 (passed with len 1) drew nothing. The WinDrawChars
 *      family now reads exactly len bytes (readStrLen).
 * Pins: char 0x00 and an undefined char (0x01) draw the 22-ink
 * missing-glyph box; a defined special glyph (0x14) and the real
 * '?' character (0x3F) still draw themselves; blank glyphs
 * (0x09 tab, 0x20 space) stay blank; no errors are logged.
 * Cell grid (traced): labels at x 0.., chars at x = 15 + 18k,
 * rows at y = 25 + 16r; ink counted in x 14+18k..31+18k,
 * y 25+16r..40+16r bands, black = palette index 255 at 8bpp.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const BASE = path.join(__dirname, '..');
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.evtRateLimit = false;
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(BASE, 'testapp/DispChar.prc'))),
  { systemBytes: new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/System.prc'))) });
const FB = 0xF00000;
const run = virtualRun(cpu, palm);
function cellInk(r, k) { // black pixels in table cell (row r 0..7, col k 0..7)
  let n = 0;
  for (let y = 25 + 16 * r; y <= 40 + 16 * r; y++)
    for (let x = 14 + 18 * k; x <= 31 + 18 * k; x++)
      if (cpu.r8(FB + y * 160 + x) === 255) n++;
  return n;
}

run(25000000);
check('char 0x00 draws the missing-glyph box (WinDrawChars len honored)', cellInk(0, 0) === 22, 'ink=' + cellInk(0, 0));
check('undefined char 0x01 draws the missing-glyph box, not ?', cellInk(0, 1) === 22, 'ink=' + cellInk(0, 1));
check('undefined char 0x1A draws the missing-glyph box', cellInk(3, 2) === 22, 'ink=' + cellInk(3, 2));
check('defined glyph 0x14 (key) draws itself', cellInk(2, 4) === 45, 'ink=' + cellInk(2, 4));
check('real ? char (0x3F) still draws ?', cellInk(7, 7) === 8, 'ink=' + cellInk(7, 7));
check('tab (0x09) stays blank', cellInk(1, 1) === 0, 'ink=' + cellInk(1, 1));
check('space (0x20) stays blank', cellInk(4, 0) === 0, 'ink=' + cellInk(4, 0));
check('no errors logged', (palm.errorLog || []).length === 0, JSON.stringify(palm.errorLog || []));

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
