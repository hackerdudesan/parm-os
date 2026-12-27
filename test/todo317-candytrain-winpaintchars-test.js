'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/CandyTrain.prc', 'bundleApp/System.prc');
/*
 * ToDo 317: CandyTrain HIGH SCORE screen white rectangles behind
 * text ("Easy level" / "Tap to play" green, names/scores pink,
 * each on a white box over the black/brown board; user phone
 * screenshot 2026-12-19).
 *
 * Trace of the real app: it installs a custom 256-entry palette
 * (WinPalette winPaletteSet, WinUseTableIndexes; index 0 =
 * white, 75 = light pink, 123 = green, 255 = black), then draws
 * every HIGH SCORE string in two WinPaintChars passes:
 *   1. WinSetDrawMode(winMask),    text=255, back=0
 *   2. WinSetDrawMode(winOverlay), text=75 or 123, back=0
 * Official prototypes (Palm OS SDK Reference, Window Manager):
 *   void WinPaintChars(const Char *chars, Int16 len, Coord x, Coord y)
 *   WinDrawOperation WinSetDrawMode(WinDrawOperation newMode)
 *   IndexedColorType WinSetTextColor(IndexedColorType textColor)
 *   IndexedColorType WinSetBackColor(IndexedColorType backColor)
 * The SDK 3.5 WinDrawOperation definitions are bitwise combines
 * of source pixel S (text color on glyph bits, back color on
 * cell background) with destination D -- the same definitions
 * WinCopyRectangle already used here (§4-39):
 *   winPaint S / winErase D&S / winMask D&~S / winInvert D^S /
 *   winOverlay D|S / winPaintInverse ~S / winSwap text<->back.
 * So pass 1 clears the glyph shape to index 0 and leaves the
 * cell background untouched (D & ~0 = D); pass 2 ORs the color
 * into the cleared glyph, background still untouched. Parm's
 * old shape interpretation (winMask paints the cell background
 * in the back color) stamped the white rectangle. This test
 * pins the bitwise Paint-family semantics under a custom
 * palette, the unchanged Draw-family semantics, and the real
 * CandyTrain HIGH SCORE screen.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { CPU68K } = require(path.join(ROOT, 'cpu68k.js'));
const { PalmOS } = require(path.join(ROOT, 'parmos.js'));
const { launchApp } = require(path.join(ROOT, 'prcloader.js'));
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

// ---------- trap-level Paint/Draw semantics, custom palette ----------
{
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  const scratch = 0x2F0000, strP = scratch + 0x200, palP = scratch + 0x400;
  const px = (x, y) => palm._getVal(palm._screenTarget(), x, y);
  function call(trap, setup) {
    cpu.a[7] = scratch;
    for (let i = 0; i < 128; i++) cpu.w8(scratch + i, 0);
    if (setup) setup();
    palm.traps[trap](palm);
  }
  const byte = (trap, v) => call(trap, () => cpu.w8(scratch, v));
  function chars(trap, s, x, y) {
    for (let i = 0; i < s.length; i++) cpu.w8(strP + i, s.charCodeAt(i));
    call(trap, () => {
      cpu.w32(scratch, strP); cpu.w16(scratch + 4, s.length);
      cpu.w16(scratch + 6, x); cpu.w16(scratch + 8, y);
    });
  }
  // Custom palette like CandyTrain's: 0 white, 75 pink, 123 green, 255 black.
  const entries = [[0, 255, 255, 255], [75, 253, 217, 254], [123, 156, 214, 49], [255, 0, 0, 0]];
  entries.forEach((e, i) => e.forEach((b, j) => cpu.w8(palP + i * 4 + j, b)));
  call(0xA39D, () => { // WinPalette(winPaletteSet, WinUseTableIndexes, 4, tableP)
    cpu.w8(scratch, 1); cpu.w16(scratch + 2, 0xFFFF);
    cpu.w16(scratch + 4, entries.length); cpu.w32(scratch + 6, palP);
  });
  check('custom palette installed (75 pink, 123 green)',
    JSON.stringify(palm._sysPalette()[75]) === '[253,217,254]' &&
    JSON.stringify(palm._sysPalette()[123]) === '[156,214,49]');

  const f = palm._font();
  const cellW = palm._textWidth('Rocket', f), cellH = f.height;
  function scan(x, y, w, h) {
    const counts = {};
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
      const v = px(i, j); counts[v] = (counts[v] || 0) + 1;
    }
    return counts;
  }
  // The CandyTrain two-pass over a black board, pink and green.
  for (const [label, s, color, y] of [['pink name', 'Rocket', 75, 10], ['green label', 'Easy', 123, 30]]) {
    palm._fillRectV(10, y, 60, cellH, 255); // black board
    byte(0xA397, 2); byte(0xA39A, 255); byte(0xA399, 0);   // winMask pass
    chars(0xA37F, s, 10, y);
    byte(0xA397, 4); byte(0xA39A, color); byte(0xA399, 0); // winOverlay pass
    chars(0xA37F, s, 10, y);
    const c = scan(10, y, palm._textWidth(s, f), cellH);
    check(label + ': glyph in exact palette index, no white cell, board intact',
      (c[color] || 0) > 0 && !c[0] && (c[255] || 0) > 0 &&
      Object.keys(c).every(v => +v === color || +v === 255),
      JSON.stringify(c));
  }
  check('cell width sanity', cellW > 20, 'cellW=' + cellW);

  // Every Paint mode is the bitwise combine of D with S
  // (S = text on glyph bits, back on cell background).
  const D = 0xAA, TEXT = 0x3C, BACK = 0x0F;
  const expect = {
    0: [TEXT, BACK],                       // winPaint: S
    1: [D & TEXT, D & BACK],               // winErase: D & S
    2: [D & ~TEXT & 0xFF, D & ~BACK & 0xFF], // winMask: D & ~S
    3: [D ^ TEXT, D ^ BACK],               // winInvert: D ^ S
    4: [D | TEXT, D | BACK],               // winOverlay: D | S
    5: [~TEXT & 0xFF, ~BACK & 0xFF],       // winPaintInverse: ~S
  };
  for (let mode = 0; mode <= 5; mode++) {
    const y = 50 + mode * 13;
    palm._fillRectV(10, y, 60, cellH, D);
    byte(0xA397, mode); byte(0xA39A, TEXT); byte(0xA399, BACK);
    chars(0xA37F, 'Ag', 10, y);
    const c = scan(10, y, palm._textWidth('Ag', f), cellH);
    const [glyph, paper] = expect[mode];
    check('WinPaintChars mode ' + mode + ' = bitwise combine',
      (c[glyph] || 0) > 0 && (c[paper] || 0) > 0 &&
      Object.keys(c).every(v => +v === glyph || +v === paper),
      JSON.stringify(c) + ' want glyph=' + glyph + ' paper=' + paper);
  }
  // winSwap exchanges text/back destination pixels in the cell only.
  {
    const y = 130;
    palm._fillRectV(10, y, 30, cellH, TEXT);
    palm._fillRectV(40, y, 30, cellH, BACK);
    byte(0xA397, 6); byte(0xA39A, TEXT); byte(0xA399, BACK);
    chars(0xA37F, 'Ag', 10, y);
    check('WinPaintChars winSwap swaps text/back pixels in cell',
      px(10, y) === BACK && px(50, y) === BACK, px(10, y) + '/' + px(50, y));
  }
  // Draw family unchanged: WinDrawChars paints opaque despite a
  // leftover winMask; WinEraseChars erases glyph strokes only.
  {
    palm._fillRectV(80, 10, 60, cellH, 255);
    byte(0xA397, 2); byte(0xA39A, 75); byte(0xA399, 0);
    chars(0xA220, 'Ag', 80, 10); // WinDrawChars
    let c = scan(80, 10, palm._textWidth('Ag', f), cellH);
    check('WinDrawChars opaque despite leftover winMask',
      (c[75] || 0) > 0 && (c[0] || 0) > 0, JSON.stringify(c));
    chars(0xA221, 'Ag', 80, 10); // WinEraseChars: glyph -> back (0)
    c = scan(80, 10, palm._textWidth('Ag', f), cellH);
    check('WinEraseChars erases glyph strokes to back color',
      !c[75] && (c[0] || 0) > 0, JSON.stringify(c));
  }
  check('implemented trap count matches source definitions',
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);
}

// ---------- real CandyTrain HIGH SCORE screen ----------
{
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  const PEN = 0xFF0000;
  launchApp(cpu, palm,
    new Uint8Array(fs.readFileSync(path.join(ROOT, 'testapp/CandyTrain.prc'))),
    { systemBytes: new Uint8Array(fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'))) });
  const run = (n) => { for (let i = 0; i < n && !cpu.error && !palm.appExited; i++) cpu.step(); };
  run(30000000); // title screen
  palm.queueKey(0x0105); run(5000000); // MENU
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, 40); cpu.w16(PEN + 4, 52); run(2000000); // Show High Scores
  cpu.mem[PEN] = 0; run(10000000);
  const px = (x, y) => palm._getVal(palm._screenTarget(), x, y);
  const countIn = (v, x0, y0, x1, y1) => {
    let n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (px(x, y) === v) n++;
    return n;
  };
  check('CandyTrain reached HIGH SCORE (pink names/scores present)',
    countIn(75, 15, 55, 145, 125) > 100, 'pink=' + countIn(75, 15, 55, 145, 125));
  check('CandyTrain green labels present (Easy level / Tap to play)',
    countIn(123, 40, 5, 120, 30) > 20 && countIn(123, 40, 135, 120, 160) > 20,
    'top=' + countIn(123, 40, 5, 120, 30) + ' bottom=' + countIn(123, 40, 135, 120, 160));
  // The white rectangles were index 0 filling each text cell.
  // "Tap to play" sits on plain black below the board, and
  // "Easy level" on plain black above it: no index-0 pixels may
  // remain in those bands.
  check('no white rectangle behind Tap to play',
    countIn(0, 40, 135, 120, 160) === 0, 'white=' + countIn(0, 40, 135, 120, 160));
  check('no white rectangle behind Easy level',
    countIn(0, 40, 5, 120, 30) === 0, 'white=' + countIn(0, 40, 5, 120, 30));
  check('no unimplemented traps / cpu error',
    palm.trapLog.length === 0 && !cpu.error,
    JSON.stringify(palm.trapLog) + ' err=' + cpu.error);
}

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
