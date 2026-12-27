'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
// ToDo 199 (second report): Star Soldier color text still solid bars
// after the live-palette fix. The Draw text family always paints;
// only WinPaint* honours WinSetDrawMode. Parm applied the current
// draw mode to WinDrawChars too, so a mode left over from sprite
// masking (winMask/winErase) turned menu text into a solid cell.
// Also pins WinPaintChar ($A37E, previously unimplemented) and
// WinPaintChars window-relative coordinates.
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
const cpu = new CPU68K(); const palm = new PalmOS(cpu);
const scratch = 0x2F0000;
function call(trap, setup) { cpu.a[7] = scratch; for (let i = 0; i < 128; i++) cpu.w8(scratch + i, 0); if (setup) setup(); palm.traps[trap](palm); }
const byte = (trap, v) => call(trap, () => cpu.w8(scratch, v));
const px = (x, y) => palm._getVal(palm._screenTarget(), x, y);
function drawChars(trap, s, x, y) {
  const p = scratch + 0x200;
  for (let i = 0; i < s.length; i++) cpu.w8(p + i, s.charCodeAt(i));
  call(trap, () => { cpu.w32(scratch, p); cpu.w16(scratch + 4, s.length); cpu.w16(scratch + 6, x); cpu.w16(scratch + 8, y); });
}
byte(0xA39A, 125); // text red
byte(0xA399, 255); // back black
byte(0xA397, 2);   // winMask left over
drawChars(0xA220, 'Ag', 10, 10);
let ink = 0, bg = 0;
for (let y = 10; y < 21; y++) for (let x = 10; x < 22; x++) { if (px(x, y) === 125) ink++; if (px(x, y) === 255) bg++; }
check('WinDrawChars paints glyph+background despite winMask', ink > 0 && bg > 0, `ink=${ink} bg=${bg}`);
// Transparent colored text (ToDo 317): WinPaintChars combines
// bitwise (winMask = D & ~S, winOverlay = D | S), so the mask
// pass (text=255, back=0) clears the glyph shape over the black
// patch without touching the cell background, and the overlay
// pass (text=red, back=0) ORs the color into the cleared glyph.
palm._fillRectV(40, 10, 20, 11, 255);
byte(0xA397, 2); byte(0xA39A, 255); byte(0xA399, 0);
drawChars(0xA37F, 'Ag', 40, 10);
byte(0xA397, 4); byte(0xA39A, 125);
drawChars(0xA37F, 'Ag', 40, 10);
ink = 0; bg = 0;
for (let y = 10; y < 21; y++) for (let x = 40; x < 52; x++) { if (px(x, y) === 125) ink++; if (px(x, y) === 255) bg++; }
check('WinPaintChars winMask+winOverlay transparent text', ink > 0 && bg > 0, `ink=${ink} bg=${bg}`);
check('WinPaintChar implemented', typeof palm.traps[0xA37E] === 'function');
check('implemented trap count matches source definitions', Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);
console.log(fails ? `${fails} FAIL` : 'ALL PASS');
process.exit(fails ? 1 : 0);
