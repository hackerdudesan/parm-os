'use strict';
/* ToDo 463: SelectColor (UIPickColor $A3AC) direct measurement
 * on the reference emulator (CloudpilotEmu + Palm IIIc 4.0
 * English ROM, development VM; evidence images in the goal's
 * hidden_files/todo463-selectcolor/).
 * Measured: the palette selection frame is a 1px frame OUTSIDE
 * the cell (in the grid gap), black for white/yellow selections
 * and white for black/red/mid-tone (153,102,51) -- not an XOR
 * inversion. The RGB sliders have no value fill: white ground,
 * black line/ticks/thumb only.
 * Layout (background real-device form, same measurement):
 * full-screen dialog, purple title band, palette content
 * background = selected color, 18-column grid of 7x7 cells on
 * an 8px pitch from (8,16); RGB white with a large preview
 * band (10,20,142x22), hex values at the slider right, mode
 * switch trigger labelled with the current mode.
 * Signature confirmed:
 *   Boolean UIPickColor(IndexedColorType *indexP,
 *     RGBColorType *rgbP, UIPickColorStartType start,
 *     const Char *titleP, const Char *tipP)  ($A3AC)
 * start is the low byte of its word slot (Parm's a16 read is
 * correct). */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  return { cpu, palm };
}
function show(palm, sel, mode, rgb) {
  palm.selColor = {
    indexP: 1, rgbP: 1, title: 'Pick Color', mode, sel,
    rgb: rgb || palm._sysPalette()[sel].slice(),
    result: null, saved: palm._saveScreenCopy(), pressed: null,
    phase: 'waitDown',
  };
  palm._drawSelectColor();
}
const rgbAt = (palm, x, y) =>
  palm.screenPaletteRGB()[palm._getVal(palm._screenTarget(), x, y)];
const isBlack = (palm, x, y) => { const c = rgbAt(palm, x, y); return c && c[0] === 0 && c[1] === 0 && c[2] === 0; };
const isWhite = (palm, x, y) => { const c = rgbAt(palm, x, y); return c && c[0] === 255 && c[1] === 255 && c[2] === 255; };

// Selection frame: outside the cell, luminance-switched.
for (const [name, rgb, frame] of [
  ['white', [255, 255, 255], 'black'],
  ['yellow', [255, 255, 0], 'black'],
  ['black', [0, 0, 0], 'white'],
  ['red', [255, 0, 0], 'white'],
  ['mid-tone', [153, 102, 51], 'white'],
]) {
  const { palm } = makeOs();
  const sel = palm._rgbToVal(rgb[0], rgb[1], rgb[2], 8);
  show(palm, sel, 'palette', rgb);
  const L = palm._selColorLayout(), g = L.grid;
  const sx = g.x + (sel % g.cols) * g.pitchX;
  const sy = g.y + ((sel / g.cols) | 0) * g.pitchY;
  const midX = sx + (g.cellW >> 1);
  const ok = frame === 'black'
    ? isBlack(palm, midX, sy - 1) && isBlack(palm, sx - 1, sy + 2)
    : isWhite(palm, midX, sy - 1) && isWhite(palm, sx - 1, sy + 2);
  check(name + ' selection frame is ' + frame + ' outside the cell', ok,
    JSON.stringify(rgbAt(palm, midX, sy - 1)));
  // The cell interior keeps the selected color (no XOR border
  // eating the cell edge): center pixel is the palette color.
  const center = rgbAt(palm, midX, sy + (g.cellH >> 1));
  check(name + ' cell center keeps palette color',
    JSON.stringify(center) === JSON.stringify(palm._sysPalette()[sel]),
    JSON.stringify(center));
}
// RGB sliders: no value fill, white ground.
{
  const { palm } = makeOs();
  const sel = palm._rgbToVal(255, 0, 0, 8);
  show(palm, sel, 'rgb', [255, 0, 0]);
  const L = palm._selColorLayout();
  const sl = L.sliders[0]; // R = 255, formerly fully filled
  check('R slider ground is white left of thumb',
    isWhite(palm, sl.x + 2, sl.y + 2), JSON.stringify(rgbAt(palm, sl.x + 2, sl.y + 2)));
  check('R slider ground is white mid-track',
    isWhite(palm, sl.x + (sl.w >> 1), sl.y + 2),
    JSON.stringify(rgbAt(palm, sl.x + (sl.w >> 1), sl.y + 2)));
  check('R slider has a black line',
    isBlack(palm, sl.x + (sl.w >> 1), sl.y + 6),
    JSON.stringify(rgbAt(palm, sl.x + (sl.w >> 1), sl.y + 6)));
}
// Layout: full-screen shell, palette background = selected
// color, RGB preview band, hex readout, switch trigger label.
{
  const { palm } = makeOs();
  const sel = palm._rgbToVal(255, 255, 0, 8); // yellow
  show(palm, sel, 'palette', [255, 255, 0]);
  const L = palm._selColorLayout();
  check('layout is full-screen 18-col 7x7 pitch-8 grid',
    L.box.w === 160 && L.box.h === 160 && L.grid.cols === 18 &&
    L.grid.cellW === 7 && L.grid.pitchX === 8 &&
    L.grid.x === 8 && L.grid.y === 16);
  check('title band is dialog frame purple (51,0,153)',
    JSON.stringify(rgbAt(palm, 80, 1)) === '[51,0,153]',
    JSON.stringify(rgbAt(palm, 80, 1)));
  check('palette background is the selected color',
    JSON.stringify(rgbAt(palm, 4, 100)) === '[255,255,0]' &&
    JSON.stringify(rgbAt(palm, 155, 130)) === '[255,255,0]');
  check('button strip stays dialog fill white',
    isWhite(palm, 100, 145));
  check('grid first cell is palette index 0 (white)',
    isWhite(palm, L.grid.x + 3, L.grid.y + 3));
  check('grid tail padding cells are black',
    isBlack(palm, L.grid.x + 17 * 8 + 3, L.grid.y + 13 * 8 + 3));
}
{
  const { palm } = makeOs();
  const sel = palm._rgbToVal(51, 153, 204, 8);
  show(palm, sel, 'rgb', [51, 153, 204]);
  const L = palm._selColorLayout(), p = L.preview;
  check('RGB preview band is the selected color',
    JSON.stringify(rgbAt(palm, p.x + 70, p.y + 11)) ===
      JSON.stringify(palm._sysPalette()[sel]),
    JSON.stringify(rgbAt(palm, p.x + 70, p.y + 11)));
  check('RGB background is white',
    isWhite(palm, 80, 130) && isWhite(palm, 4, 100));
  check('preview band has a black frame',
    isBlack(palm, p.x, p.y + 11) && isBlack(palm, p.x + p.w - 1, p.y + 11));
}
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
