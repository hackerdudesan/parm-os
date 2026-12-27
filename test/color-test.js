'use strict';
// Parm OS color/grayscale regression test (2026-11-24):
// WinScreenMode depth switching (1/2/4/8bpp), the grayscale ramps and
// the Palm standard 256-color palette, cross-depth bitmap drawing,
// bitmap color tables + transparency, offscreen windows and
// WinCopyRectangle between depths, and the fore/back/text color
// traps. Direct trap calls only (no app launch), in the style of
// amida-flow-test's WinScreenMode block. The 1bpp path must stay
// bit-exact: the final block pins a hand-computed mono pattern.
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, palmPalette } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const FB = 0xF00000;
const scratch = 0x2F0000;
const wP = scratch + 0x100, hP = scratch + 0x104, dP = scratch + 0x108, cP = scratch + 0x10C;
function call(trap, setup) {
  cpu.a[7] = scratch;
  for (let i = 0; i < 64; i++) cpu.w8(scratch + i, 0);
  if (setup) setup();
  palm.traps[trap](palm);
  return cpu.d[0];
}
const scr = () => palm._screenTarget();
const px = (x, y) => palm._getVal(scr(), x, y);

// ---------- palettes ----------
{
  const p2 = palmPalette(2), p4 = palmPalette(4), p8 = palmPalette(8);
  check('2bpp palette is the 4-step gray ramp', JSON.stringify(p2) ===
    JSON.stringify([[255, 255, 255], [170, 170, 170], [85, 85, 85], [0, 0, 0]]), JSON.stringify(p2));
  check('4bpp palette endpoints + step', p4[0][0] === 255 && p4[15][0] === 0 && p4[1][0] === 238 && p4[8][0] === 119,
    'p4[1]=' + p4[1][0] + ' p4[8]=' + p4[8][0]);
  check('8bpp palette: entry 0 white, entry 255 black', p8[0].join() === '255,255,255' && p8[255].join() === '0,0,0',
    'p8[0]=' + p8[0] + ' p8[255]=' + p8[255]);
  check('8bpp palette has the pure primaries', p8.some(c => c[0] === 255 && c[1] === 0 && c[2] === 0) &&
    p8.some(c => c[0] === 0 && c[1] === 255 && c[2] === 0) && p8.some(c => c[0] === 0 && c[1] === 0 && c[2] === 255));
}

// ---------- WinScreenMode queries + switching ----------
function screenMode(op, setup) {
  return call(0xA33E, () => {
    cpu.w16(scratch + 0, op);
    cpu.w32(scratch + 2, wP); cpu.w32(scratch + 6, hP);
    cpu.w32(scratch + 10, dP); cpu.w32(scratch + 14, cP);
    if (setup) setup();
  });
}
check('boot state is 160x160x8 color (color-device power-on mode, SS4-31)',
  palm.screenDepth === 8 && palm.screenColor && palm.drawTarget.rowBytes === 160);
screenMode(4); check('GetSupportedDepths mask covers depths {1,2,4,8} (0x8B: depth d is bit (d-1))', cpu.r32(dP) === 0x8B, 'mask=0x' + cpu.r32(dP).toString(16));
screenMode(5); check('GetSupportsColor is true', cpu.r8(cP) === 1, 'color=' + cpu.r8(cP));
screenMode(0); check('GetDefaults reports the 8bpp color device default (SS4-31)',
  cpu.r32(wP) === 160 && cpu.r32(hP) === 160 && cpu.r32(dP) === 8 && cpu.r8(cP) === 1,
  cpu.r32(wP) + 'x' + cpu.r32(hP) + 'x' + cpu.r32(dP) + ' c=' + cpu.r8(cP));
screenMode(1); check('Get reports the current mode (depth 8)', cpu.r32(dP) === 8, 'd=' + cpu.r32(dP));
for (const [d, rb] of [[2, 40], [4, 80], [8, 160], [1, 20]]) {
  const err = screenMode(3, () => { cpu.w32(wP, 160); cpu.w32(hP, 160); cpu.w32(dP, d); cpu.w8(cP, d === 8 ? 1 : 0); }) & 0xFFFF;
  check('Set depth ' + d + ' succeeds and retiles the framebuffer',
    err === 0 && palm.screenDepth === d && palm.drawTarget.rowBytes === rb && scr().rowBytes === rb,
    'err=0x' + err.toString(16) + ' depth=' + palm.screenDepth + ' rb=' + palm.drawTarget.rowBytes);
  let nonwhite = 0; for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) if (px(x, y)) nonwhite++;
  check('Set depth ' + d + ' clears the screen to white', nonwhite === 0, nonwhite + ' px');
}
{
  const err = screenMode(3, () => { cpu.w32(wP, 160); cpu.w32(hP, 160); cpu.w32(dP, 3); }) & 0xFFFF;
  check('Set depth 3 is rejected (0x0203) and the mode is unchanged', err === 0x0203 && palm.screenDepth === 1,
    'err=0x' + err.toString(16) + ' depth=' + palm.screenDepth);
  const err2 = screenMode(3, () => { cpu.w32(wP, 320); cpu.w32(hP, 160); cpu.w32(dP, 2); }) & 0xFFFF;
  check('Set 320x160 is rejected (0x0203)', err2 === 0x0203 && palm.screenDepth === 1, 'err=0x' + err2.toString(16));
  screenMode(2); check('SetToDefaults lands on the 8bpp color default (SS4-31)', palm.screenDepth === 8 && palm.screenColor,
    'depth=' + palm.screenDepth);
  screenMode(3, () => { cpu.w32(wP, 160); cpu.w32(hP, 160); cpu.w32(dP, 1); });
}
// §4-174: the default depth is the sysFtrNumDisplayDepth feature.
// Palm's documented SetDefaultDepth pattern (KB "Seeing Gray"):
// FtrSet('psys', 7, d) then SetToDefaults must land on d, and
// GetDefaults must report d; removing the feature (FtrUnregister)
// restores the 8bpp color device default. FtrGet('psys',7) keeps
// reporting the CURRENT depth throughout (§4-110).
{
  const ftrSet7 = (v) => call(0xA27C, () => { // FtrSet('psys', 7, v)
    cpu.w32(scratch + 0, 0x70737973); cpu.w16(scratch + 4, 7); cpu.w32(scratch + 6, v);
  });
  const ftrGet7 = () => { call(0xA27B, () => { // FtrGet('psys', 7, &val)
    cpu.w32(scratch + 0, 0x70737973); cpu.w16(scratch + 4, 7); cpu.w32(scratch + 6, scratch + 0x40);
  }); return cpu.r32(scratch + 0x40); };
  ftrSet7(2);
  check('FtrSet(psys,7,2) reads back as the stored default but does not itself change the current depth',
    palm.screenDepth === 1 && ftrGet7() === 2,
    'depth=' + palm.screenDepth + ' ftr=' + ftrGet7());
  screenMode(0); check('GetDefaults reports the FtrSet default depth 2', cpu.r32(dP) === 2 && cpu.r8(cP) === 0,
    'd=' + cpu.r32(dP) + ' c=' + cpu.r8(cP));
  screenMode(2); check('SetToDefaults lands on the FtrSet default depth 2', palm.screenDepth === 2 && !palm.screenColor,
    'depth=' + palm.screenDepth);
  check('FtrGet(psys,7) now reports the current depth 2', ftrGet7() === 2, 'ftr=' + ftrGet7());
  call(0xA27A, () => { cpu.w32(scratch + 0, 0x70737973); cpu.w16(scratch + 4, 7); }); // FtrUnregister('psys',7)
  screenMode(2); check('after FtrUnregister, SetToDefaults is the 8bpp color device default again',
    palm.screenDepth === 8 && palm.screenColor, 'depth=' + palm.screenDepth);
}

// ---------- color state + rectangle drawing at depth 4 ----------
screenMode(3, () => { cpu.w32(wP, 160); cpu.w32(hP, 160); cpu.w32(dP, 4); cpu.w8(cP, 0); });
const rect = scratch + 0x200;
function drawRect(trap, x, y, w, h) {
  return call(trap, () => {
    cpu.w16(rect + 0, x); cpu.w16(rect + 2, y); cpu.w16(rect + 4, w); cpu.w16(rect + 6, h); // RectangleType: topLeft + extent
    cpu.w32(scratch + 0, rect);
  });
}
call(0xA398, () => cpu.w8(scratch, 9)); // WinSetForeColor(9)
check('WinSetForeColor returns the old color and stores the new one', palm.foreColor === 9);
drawRect(0xA218, 10, 10, 20, 20); // WinDrawRectangle
check('WinDrawRectangle fills with the fore color value', px(15, 15) === 9 && px(10, 10) === 9 && px(29, 29) === 9 && px(30, 30) === 0,
  'px(15,15)=' + px(15, 15));
{
  const got = call(0xA381, () => { cpu.w16(scratch + 0, 15); cpu.w16(scratch + 2, 15); }) & 0xFF; // WinGetPixel
  check('WinGetPixel reports the value in screen palette space', got === 9, 'got=' + got);
}
drawRect(0xA21A, 10, 10, 20, 20); // WinInvertRectangle: 9 ^ 15 = 6
check('WinInvertRectangle XORs the raw pixel values', px(15, 15) === 6, 'px=' + px(15, 15));
call(0xA399, () => cpu.w8(scratch, 3)); // WinSetBackColor(3)
drawRect(0xA219, 10, 10, 20, 20); // WinEraseRectangle
check('WinEraseRectangle fills with the back color value', px(15, 15) === 3, 'px=' + px(15, 15));
call(0xA399, () => cpu.w8(scratch, 0));

// ---------- text color at depth 4 ----------
call(0xA39A, () => cpu.w8(scratch, 12)); // WinSetTextColor(12)
call(0xA350, () => { cpu.w16(scratch + 0, 'A'.charCodeAt(0)); cpu.w16(scratch + 2, 40); cpu.w16(scratch + 4, 40); }); // WinDrawChar('A', 40, 40)
{
  let found = 0; for (let y = 38; y < 52; y++) for (let x = 38; x < 52; x++) if (px(x, y) === 12) found++;
  check('WinDrawChar paints glyph pixels with the text color', found > 5, found + ' px');
}

// ---------- cross-depth bitmap drawing ----------
// Craft a 2bpp BitmapType in memory: 8x2, values [0,1,2,3,3,2,1,0] x2.
const bmp = scratch + 0x400;
function putBitmapHeader(p, w, h, rowBytes, flags, depth, transparentIdx) {
  cpu.w16(p + 0, w); cpu.w16(p + 2, h); cpu.w16(p + 4, rowBytes); cpu.w16(p + 6, flags);
  cpu.w8(p + 8, depth); cpu.w8(p + 9, 2); cpu.w16(p + 10, 0);
  cpu.w8(p + 12, transparentIdx || 0); cpu.w8(p + 13, 0); cpu.w16(p + 14, 0);
}
putBitmapHeader(bmp, 8, 2, 2, 0, 2, 0);
cpu.w8(bmp + 16, 0x1B); cpu.w8(bmp + 17, 0xE4); // 0,1,2,3,3,2,1,0
cpu.w8(bmp + 18, 0x1B); cpu.w8(bmp + 19, 0xE4);
function drawBitmap(p, x, y) {
  return call(0xA226, () => { cpu.w32(scratch + 0, p); cpu.w16(scratch + 4, x); cpu.w16(scratch + 6, y); });
}
drawBitmap(bmp, 20, 60); // screen is depth 4: gray 255-85v -> 4bpp 5v
check('2bpp bitmap on a 4bpp screen converts through the gray ramp',
  [0, 1, 2, 3, 4, 5, 6, 7].map(i => px(20 + i, 60)).join(',') === '0,5,10,15,15,10,5,0',
  [0, 1, 2, 3, 4, 5, 6, 7].map(i => px(20 + i, 60)).join(','));
// Same bitmap on an 8bpp screen: each pixel's palette RGB is the gray.
screenMode(3, () => { cpu.w32(wP, 160); cpu.w32(hP, 160); cpu.w32(dP, 8); cpu.w8(cP, 1); });
drawBitmap(bmp, 20, 60);
{
  const pal = palmPalette(8);
  const grays = [0, 1, 2, 3].map(i => pal[px(20 + i, 60)]);
  check('2bpp bitmap on an 8bpp screen lands on true grays',
    grays.every((c, i) => Math.abs(c[0] - (255 - 85 * i)) <= 8 && c[0] === c[1] && c[1] === c[2]),
    JSON.stringify(grays));
}
// RGB -> index at depth 8 round-trips through WinSetForeColor + fill.
{
  const rgbP = scratch + 0x300;
  const idx = call(0xA39E, () => { cpu.w32(scratch + 0, rgbP); cpu.w8(rgbP + 0, 0); cpu.w8(rgbP + 1, 255); cpu.w8(rgbP + 2, 0); cpu.w8(rgbP + 3, 0); }) & 0xFF;
  const pal = palmPalette(8);
  check('WinRGBToIndex(255,0,0) finds the pure red palette entry', pal[idx] && pal[idx][0] === 255 && pal[idx][1] === 0 && pal[idx][2] === 0,
    'idx=' + idx + ' rgb=' + (pal[idx] || []).join(','));
  call(0xA398, () => cpu.w8(scratch, idx));
  drawRect(0xA218, 100, 100, 8, 8);
  check('WinDrawRectangle at 8bpp fills with the red index', px(103, 103) === idx, 'px=' + px(103, 103));
}
// WinSetForeColorRGB / WinSetBackColorRGB / WinSetTextColorRGB:
// the RGB variants color apps call once color support is reported.
{
  const newP = scratch + 0x380, oldP = scratch + 0x390;
  const setRGB = (trap, r, g, b) => call(trap, () => {
    cpu.w32(scratch + 0, newP); cpu.w32(scratch + 4, oldP);
    cpu.w8(newP, 0); cpu.w8(newP + 1, r); cpu.w8(newP + 2, g); cpu.w8(newP + 3, b);
    cpu.w8(oldP, 0xEE); cpu.w8(oldP + 1, 0xEE); cpu.w8(oldP + 2, 0xEE); cpu.w8(oldP + 3, 0xEE);
  });
  const rgbP2 = scratch + 0x3A0;
  const redIdx = call(0xA39E, () => { cpu.w32(scratch + 0, rgbP2); cpu.w8(rgbP2 + 0, 0); cpu.w8(rgbP2 + 1, 255); cpu.w8(rgbP2 + 2, 0); cpu.w8(rgbP2 + 3, 0); }) & 0xFF;
  setRGB(0xA3E8, 255, 0, 0);
  check('WinSetForeColorRGB(255,0,0) sets the fore color to the red index', palm.foreColor === redIdx,
    'fore=' + palm.foreColor);
  check('WinSetForeColorRGB reports the previous color as RGB',
    cpu.mem[oldP] === redIdx && cpu.mem[oldP + 1] === 255 && cpu.mem[oldP + 2] === 0 && cpu.mem[oldP + 3] === 0,
    'old=' + [cpu.mem[oldP], cpu.mem[oldP + 1], cpu.mem[oldP + 2], cpu.mem[oldP + 3]].join(','));
  drawRect(0xA218, 110, 100, 6, 6);
  check('rectangle after WinSetForeColorRGB fills red', px(112, 102) === redIdx, 'px=' + px(112, 102));
  setRGB(0xA3E9, 0, 0, 255);
  const blueIdx = palm.backColor;
  check('WinSetBackColorRGB(0,0,255) resolves to a blue palette entry',
    palmPalette(8)[blueIdx] && palmPalette(8)[blueIdx][2] === 255 && palmPalette(8)[blueIdx][0] === 0,
    'back=' + blueIdx);
  drawRect(0xA219, 120, 100, 6, 6); // WinEraseRectangle paints backColor
  check('WinEraseRectangle paints the RGB-set back color', px(122, 102) === blueIdx, 'px=' + px(122, 102));
  setRGB(0xA3EA, 0, 200, 0);
  check('WinSetTextColorRGB sets the text color', palm.textColor !== 0xEE && palmPalette(8)[palm.textColor] &&
    palmPalette(8)[palm.textColor][1] > 150 && palmPalette(8)[palm.textColor][0] < 100,
    'text=' + palm.textColor);
}

// ---------- bitmap color table + transparency (8bpp on 8bpp) ----------
{
  const cb = scratch + 0x500;
  putBitmapHeader(cb, 2, 1, 2, 0x4000 | 0x2000, 8, 1); // table + transparency, transparent = 1
  cpu.w16(cb + 16, 2); // two table entries
  cpu.w8(cb + 18, 0); cpu.w8(cb + 19, 255); cpu.w8(cb + 20, 0); cpu.w8(cb + 21, 0); // idx0 = red
  cpu.w8(cb + 22, 1); cpu.w8(cb + 23, 0); cpu.w8(cb + 24, 0); cpu.w8(cb + 25, 255); // idx1 = blue
  cpu.w8(cb + 26, 0); cpu.w8(cb + 27, 1); // pixels: red, transparent
  drawRect(0xA218, 60, 100, 4, 4); // fore color (red index) underneath
  call(0xA398, () => cpu.w8(scratch, 0));
  drawRect(0xA218, 60, 100, 4, 4); // clear the area to palette 0 (white)
  drawBitmap(cb, 60, 100);
  const pal = palmPalette(8);
  const under = px(61, 100);
  check('color-table bitmap: table color is used, transparent index is skipped',
    pal[px(60, 100)] && pal[px(60, 100)][0] === 255 && pal[px(60, 100)][1] === 0 && under === 0,
    'px(60)=' + px(60, 100) + ' rgb=' + (pal[px(60, 100)] || []) + ' px(61)=' + under);
}

// ---------- offscreen windows + cross-depth WinCopyRectangle ----------
// Back to 4bpp; build a 2bpp bitmap window from the crafted bitmap and
// copy it onto the screen: values convert 0,5,10,15 as with DrawBitmap.
screenMode(3, () => { cpu.w32(wP, 160); cpu.w32(hP, 160); cpu.w32(dP, 4); cpu.w8(cP, 0); });
{
  const winH = call(0xA3E4, () => { cpu.w32(scratch + 0, bmp); cpu.w32(scratch + 4, scratch + 0x600); }); // WinCreateBitmapWindow
  check('WinCreateBitmapWindow accepts the 2bpp bitmap', winH !== 0, 'win=0x' + winH.toString(16));
  const dstWin = call(0xA200, () => {}); // WinGetDisplayWindow
  const rP = scratch + 0x700;
  cpu.w16(rP + 0, 0); cpu.w16(rP + 2, 0); cpu.w16(rP + 4, 8); cpu.w16(rP + 6, 2);
  call(0xA209, () => { // WinCopyRectangle(src, dst, rectP, dstX, dstY, mode)
    cpu.w32(scratch + 0, winH); cpu.w32(scratch + 4, dstWin); cpu.w32(scratch + 8, rP);
    cpu.w16(scratch + 12, 40); cpu.w16(scratch + 14, 100); cpu.w8(scratch + 16, 0);
  });
  check('WinCopyRectangle 2bpp window -> 4bpp screen converts values',
    [0, 1, 2, 3].map(i => px(40 + i, 100)).join(',') === '0,5,10,15',
    [0, 1, 2, 3].map(i => px(40 + i, 100)).join(','));
  const osH = call(0xA1F7, () => { // WinCreateOffscreenWindow(16, 16, screenFormat, &err)
    cpu.w16(scratch + 0, 16); cpu.w16(scratch + 2, 16); cpu.w16(scratch + 4, 1); cpu.w32(scratch + 6, scratch + 0x600);
  });
  const osBmp = osH ? call(0xA3A2, () => { cpu.w32(scratch + 0, osH); }) : 0; // WinGetBitmap
  check('WinCreateOffscreenWindow(screenFormat) follows the screen depth',
    osH !== 0 && osBmp !== 0 && cpu.r8(osBmp + 8) === 4,
    'win=0x' + osH.toString(16) + ' bmpDepth=' + (osBmp ? cpu.r8(osBmp + 8) : -1));
}

// ---------- WinRGBToIndex at depth 1 keeps the legacy answers ----------
screenMode(3, () => { cpu.w32(wP, 160); cpu.w32(hP, 160); cpu.w32(dP, 1); cpu.w8(cP, 0); });
{
  const rgbP = scratch + 0x300;
  const dark = call(0xA39E, () => { cpu.w32(scratch + 0, rgbP); cpu.w8(rgbP + 1, 10); cpu.w8(rgbP + 2, 10); cpu.w8(rgbP + 3, 10); }) & 0xFF;
  const light = call(0xA39E, () => { cpu.w32(scratch + 0, rgbP); cpu.w8(rgbP + 1, 250); cpu.w8(rgbP + 2, 250); cpu.w8(rgbP + 3, 250); }) & 0xFF;
  check('WinRGBToIndex at 1bpp: dark -> 255, light -> 0', dark === 255 && light === 0, 'dark=' + dark + ' light=' + light);
}

// ---------- 1bpp bit-exactness of the legacy bitmap path ----------
// A 1bpp 8x2 bitmap with rows 0xAA / 0x55 drawn at (3, 5) must set the
// exact framebuffer bits the pre-color build produced.
{
  const mb = scratch + 0x800;
  putBitmapHeader(mb, 8, 2, 2, 0, 1, 0);
  cpu.w8(mb + 16, 0xAA); cpu.w8(mb + 17, 0x00); cpu.w8(mb + 18, 0x55); cpu.w8(mb + 19, 0x00); // rowBytes=2: pixel byte + pad
  // clear the whole screen first via a full erase at default colors
  // (fore/back reset explicitly: earlier sections changed them)
  call(0xA398, () => cpu.w8(scratch, 0));
  call(0xA399, () => cpu.w8(scratch, 0));
  drawRect(0xA219, 0, 0, 160, 160);
  drawBitmap(mb, 3, 5);
  // pixels at x=3..10: row 0xAA (on at i=0,2,4,6 -> x=3,5,7,9):
  // byte0 = 0x15, byte1 = 0x40; row 0x55 (on at i=1,3,5,7 -> x=4,6,8,10):
  // byte0 = 0x0A, byte1 = 0xA0 (hand-computed from the bit layout)
  check('1bpp bitmap draw is bit-exact (row 5)', cpu.mem[FB + 5 * 20] === 0x15 && cpu.mem[FB + 5 * 20 + 1] === 0x40,
    'b0=0x' + cpu.mem[FB + 5 * 20].toString(16) + ' b1=0x' + cpu.mem[FB + 5 * 20 + 1].toString(16));
  check('1bpp bitmap draw is bit-exact (row 6)', cpu.mem[FB + 6 * 20] === 0x0A && cpu.mem[FB + 6 * 20 + 1] === 0xA0,
    'b0=0x' + cpu.mem[FB + 6 * 20].toString(16) + ' b1=0x' + cpu.mem[FB + 6 * 20 + 1].toString(16));
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
