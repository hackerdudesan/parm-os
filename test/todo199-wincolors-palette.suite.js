'use strict';
// ToDo 199: Star Soldier (color) menu text rendered in the same
// color as its background bar, unreadable. Two general-path color
// ABI gaps could produce exactly that:
//  After WinPalette installs a custom display palette,
//     WinRGBToIndex / WinSet*ColorRGB must resolve RGB values
//     against the LIVE palette (the same table WinIndexToRGB
//     reads), not the default system palette. Parm matched
//     against the default palette, so the returned index showed
//     as whatever color the custom palette holds at that slot --
//     text and background could collapse to the same color
//     (measured below: black text and red background both
//     displayed red, a solid bar).
// This test pins the live-palette resolution and the old-color
// reporting of the RGB color setters. (WinSetColors itself takes
// four pointers in OS 3.5 -- measured on TapStepMusic, whose
// stack slots past the fourth argument hold return addresses;
// reading them as text-color pointers corrupts the app.)
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const scratch = 0x2F0000;
function call(trap, setup) {
  cpu.a[7] = scratch;
  for (let i = 0; i < 128; i++) cpu.w8(scratch + i, 0);
  if (setup) setup();
  palm.traps[trap](palm);
  return cpu.d[0];
}
const px = (x, y) => palm._getVal(palm._screenTarget(), x, y);
function putRGB(p, idx, r, g, b) { cpu.w8(p, idx); cpu.w8(p + 1, r); cpu.w8(p + 2, g); cpu.w8(p + 3, b); }
function getRGB(p) { return [cpu.mem[p], cpu.mem[p + 1], cpu.mem[p + 2], cpu.mem[p + 3]]; }

check('boot depth is 8 (color)', palm.screenDepth === 8, 'depth=' + palm.screenDepth);

// ---------- 1. WinSetColors old-color reporting follows the live palette ----------
{
  const newFore = scratch + 0x200, oldFore = scratch + 0x210;
  const newBack = scratch + 0x220, oldBack = scratch + 0x230;
  call(0xA398, () => cpu.w8(scratch, 125)); // WinSetForeColor(125) (pure red, default palette)
  call(0xA304, () => { // WinSetColors(NULL, &oldFore, NULL, &oldBack): four pointers only
    cpu.w32(scratch + 0, 0); cpu.w32(scratch + 4, oldFore);
    cpu.w32(scratch + 8, 0); cpu.w32(scratch + 12, oldBack);
    putRGB(oldFore, 0xEE, 0xEE, 0xEE, 0xEE);
  });
  check('WinSetColors reports the old fore color as its palette RGB',
    getRGB(oldFore)[0] === 125 && getRGB(oldFore).slice(1).join() === '255,0,0',
    'oldFore=' + getRGB(oldFore).join(','));
}

// ---------- 2. RGB resolution follows the live WinPalette ----------
{
  // Install a small custom palette: index 10 = black, 11 = red,
  // and make the default palette's black slot (230) show red, so
  // resolving against the default palette visibly collapses.
  const tableP = scratch + 0x400;
  const setEntry = (idx, r, g, b) => call(0xA39D, () => { // WinPalette(winPaletteSet, idx, 1, tableP)
    cpu.w16(scratch + 0, 1 << 8); cpu.w16(scratch + 2, idx);
    cpu.w16(scratch + 4, 1); cpu.w32(scratch + 6, tableP);
    putRGB(tableP, idx, r, g, b);
  });
  setEntry(10, 0, 0, 0);
  setEntry(11, 255, 0, 0);
  setEntry(230, 255, 0, 0);
  const rgbP = scratch + 0x480;
  const blackIdx = call(0xA39E, () => { // WinRGBToIndex(black)
    cpu.w32(scratch + 0, rgbP); putRGB(rgbP, 0, 0, 0, 0);
  }) & 0xFF;
  // Black also sits at the canonical index 255 (unchanged here),
  // and duplicate entries resolve to the later index (ToDo 199
  // third report: WinRGBToIndex(black) must answer 255, the
  // value bitmaps carry for black, not the first black slot).
  // The live-palette point stands: the answer shows black in
  // the live palette, not the red now at the default slot 230.
  check('WinRGBToIndex resolves against the live palette (black -> canonical 255, not red slot 230)',
    blackIdx === 255 && palm._sysPalette()[blackIdx].join() === '0,0,0', 'idx=' + blackIdx);
  const redIdx = call(0xA39E, () => {
    cpu.w32(scratch + 0, rgbP); putRGB(rgbP, 0, 255, 0, 0);
  }) & 0xFF;
  check('WinRGBToIndex(red) finds a slot that shows red in the live palette',
    palm._sysPalette()[redIdx].join() === '255,0,0', 'idx=' + redIdx);
  // WinSetTextColorRGB(black) + WinSetBackColorRGB(red): the two
  // must not collapse to one displayed color.
  const newP = scratch + 0x4A0, oldP = scratch + 0x4B0;
  const setRGB = (trap, r, g, b) => call(trap, () => {
    cpu.w32(scratch + 0, newP); cpu.w32(scratch + 4, oldP);
    putRGB(newP, 0, r, g, b);
  });
  setRGB(0xA3EA, 0, 0, 0);   // WinSetTextColorRGB(black)
  setRGB(0xA3E9, 255, 0, 0); // WinSetBackColorRGB(red)
  const pal = palm._sysPalette();
  check('text/back RGB setters resolve in the live palette (black text on red, not collapsed)',
    pal[palm.textColor].join() === '0,0,0' && pal[palm.backColor].join() === '255,0,0',
    'text=' + palm.textColor + ' (' + pal[palm.textColor] + ') back=' + palm.backColor + ' (' + pal[palm.backColor] + ')');
  // End to end: glyphs readable on the bar (before the fix both
  // roles displayed red and the cell was one solid bar).
  const strP = scratch + 0x300;
  cpu.w8(strP, 65); cpu.w8(strP + 1, 0); // "A"
  call(0xA220, () => { // WinDrawChars("A", 1, 10, 10)
    cpu.w32(scratch + 0, strP); cpu.w16(scratch + 4, 1);
    cpu.w16(scratch + 6, 10); cpu.w16(scratch + 8, 10);
  });
  let glyph = 0, cell = 0;
  for (let y = 10; y < 25; y++) for (let x = 10; x < 20; x++) {
    if (px(x, y) === palm.textColor) glyph++;
    if (px(x, y) === palm.backColor) cell++;
  }
  check('WinDrawChars: glyph pixels distinct from the cell background', glyph > 5 && cell > 5,
    'glyph=' + glyph + ' cell=' + cell);
  // Restore the default palette for any later blocks.
  call(0xA39D, () => { cpu.w16(scratch + 0, 2 << 8); cpu.w16(scratch + 2, 0); cpu.w16(scratch + 4, 0); cpu.w32(scratch + 6, 0); });
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
