'use strict';
// ToDo 199 (third report, with the color .prc in hand): Star
// Soldier's title-menu text was solid red/cyan/white bars.
// The app does not use WinDrawChars for this text: it renders
// glyphs itself from a font atlas whose pixels are palette
// indices 0 (glyph) and 255 (background), skipping a pixel
// when it equals the black index it got from
// WinRGBToIndex(0,0,0) at startup, and painting the text
// color otherwise. Parm answered 230 -- the FIRST black slot
// of the default 8bpp palette (black is at 230 and at the
// canonical 255, with the unspecified 231-254 also filled
// black) -- so no atlas pixel ever matched and every cell
// pixel painted in the text color. Documented prototype:
// `IndexedColorType WinRGBToIndex(const RGBColorType *rgbP)`
// returns the index of the closest matching color; for black
// that is the canonical 255 (white is 0), the value bitmaps
// and masking code carry. Duplicate palette entries now
// resolve to the later index in _rgbToVal.
require('./fixture-guard').need('testapp/STASOL_COLOR.PRC');
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

// ---------- unit: canonical black/white indices ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const scratch = 0x2F0000, rgbP = scratch + 0x100;
  const rgbToIndex = (r, g, b) => {
    cpu.a[7] = scratch;
    cpu.w32(scratch, rgbP);
    cpu.w8(rgbP, 0); cpu.w8(rgbP + 1, r); cpu.w8(rgbP + 2, g); cpu.w8(rgbP + 3, b);
    palm.traps[0xA39E](palm); // WinRGBToIndex
    return cpu.d[0] & 0xFF;
  };
  check('WinRGBToIndex(black) is the canonical 255, not first black slot 230',
    rgbToIndex(0, 0, 0) === 255, 'idx=' + rgbToIndex(0, 0, 0));
  check('WinRGBToIndex(white) is 0', rgbToIndex(255, 255, 255) === 0);
  check('WinRGBToIndex(near-black) also lands on 255',
    rgbToIndex(5, 5, 5) === 255, 'idx=' + rgbToIndex(5, 5, 5));
  check('WinRGBToIndex(red) is unchanged (125)', rgbToIndex(255, 0, 0) === 125);
}

// ---------- the color .prc: menu text is glyphs, not bars ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const T = __dirname + '/../testapp/';
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(T + 'STASOL_COLOR.PRC')), {
    systemBytes: new Uint8Array(fs.readFileSync(T + '../bundleApp/System.prc')),
    installedApps: [new Uint8Array(fs.readFileSync(T + '../bundleApp/Launcher.prc'))],
  });
  virtualRun(cpu, palm)(16000000);
  check('app reaches the title form (1001) at depth 8',
    !palm.appExited && palm.activeForm && palm.activeForm.id === 1001 && palm.screenDepth === 8,
    'form=' + (palm.activeForm && palm.activeForm.id) + ' depth=' + palm.screenDepth);
  const s = palm._screenTarget();
  const px = (x, y) => palm._getVal(s, x, y);
  // The three menu lines and their text colors (measured on the
  // title screen): "DEMO MODE" red (125) at y100-105,
  // "TAP SCREEN TO PLAY" cyan (90) at y116-121, "HIGH SCORE"
  // white (0) at y132-137. Before the fix each bounding box was
  // one solid bar of the text color; now glyph pixels are a
  // minority and the rest of the box is black (255).
  const lines = [
    ['DEMO MODE (red)', 125, 53, 100, 54, 6],
    ['TAP SCREEN TO PLAY (cyan)', 90, 26, 116, 108, 6],
    ['HIGH SCORE (white)', 0, 23, 132, 60, 6],
  ];
  for (const [label, color, x0, y0, w, h] of lines) {
    let glyph = 0, black = 0;
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
      if (px(x, y) === color) glyph++;
      if (px(x, y) === 255) black++;
    }
    check(label + ': glyph pixels readable on black, not a solid bar',
      glyph > 30 && glyph < (w * h) / 2 && black > (w * h) / 2,
      'glyph=' + glyph + ' black=' + black + ' box=' + (w * h));
  }
  check('no CPU error', !cpu.error, cpu.error || '');
  check('no unimplemented traps', palm.trapLog.length === 0,
    palm.trapLog.map(t => trapName(t.trap)).join(','));
  check('errorLog stayed empty', !palm.errorLog || palm.errorLog.length === 0);
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
