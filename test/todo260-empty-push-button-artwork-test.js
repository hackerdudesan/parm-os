'use strict';
/*
 * ToDo 260 pins: Date@Glance's lower-left view icons (day / week /
 * month) did not display -- two blank white boxes and one solid
 * purple box (user report 2026-12-18, screenshot on
 * tatsushi.com/parmos).
 *
 * Cause: the pre-graphical-button Palm OS idiom. The month form
 * (1200) carries a bitmap object (Tbmp 1001, a 31x13 strip holding
 * the three glyphs) at (0,147), with three EMPTY-text push buttons
 * (1205/1206/1207, group 2) laid over its cells. The artwork is
 * meant to show through the empty buttons and invert on the
 * selected one -- the standard way to build graphical buttons
 * before Palm OS 4.1. Parm's text push-button draw filled the
 * interior (white unselected, UIObjectSelectedFill purple
 * selected), erasing the glyphs underneath. The reference emulator
 * (OS 3.5 ROM, DatebookDB seeded) shows the glyphs with the
 * selected cell inverted black.
 *
 * Fix (general path): a button-family control (button / push
 * button / repeater) with empty text gets NO interior fill. The
 * frame is drawn, and the selected/pressed state inverts the
 * bounds interior (tracked per object so redraws are idempotent;
 * _drawForm resets the tracking because the form redraw repaints
 * the artwork underneath in its normal form first). Non-empty
 * text buttons keep the UI-color fill exactly as before.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, palmPalette } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const pal8 = palmPalette(8);
const PURPLE = pal8.findIndex(c => c[0] === 51 && c[1] === 0 && c[2] === 153);
const BLACK = 255, WHITE = 0;

const cpu = new CPU68K(); const palm = new PalmOS(cpu);
const t = palm._screenTarget();
const px = (x, y) => palm._getVal(t, x, y);

// Paint the "bitmap strip" the empty buttons sit on: white cells
// with a black dot glyph in each, black frame lines around.
function paintStrip() {
  palm._withScreen(() => {
    palm._fillRectV(0, 147, 31, 13, WHITE);
    for (const cx of [5, 15, 25]) palm._fillRectV(cx, 153, 1, 1, BLACK); // glyph dot
    for (const fx of [0, 10, 20, 30]) palm._fillRectV(fx, 147, 1, 13, BLACK);
    palm._fillRectV(0, 147, 31, 1, BLACK);
    palm._fillRectV(0, 159, 31, 1, BLACK);
  });
}
const mkPush = (id, x, value) => ({
  type: 1, style: 1, id, text: '', value, group: 2,
  bounds: { x, y: 148, w: 9, h: 11 }, attr: 0xD100, state: 0,
});
const pushes = [mkPush(1205, 1, 0), mkPush(1206, 11, 0), mkPush(1207, 21, 1)];
const drawAll = () => palm._withScreen(() => { for (const o of pushes) palm._drawControl(o); });

// 1. Initial draw: glyphs show through; selected cell inverted.
paintStrip(); drawAll();
check('unselected empty push buttons leave the glyph visible',
  px(5, 153) === BLACK && px(15, 153) === BLACK && px(5, 150) === WHITE && px(15, 150) === WHITE,
  `dots=${px(5, 153)},${px(15, 153)} bg=${px(5, 150)},${px(15, 150)}`);
check('selected empty push button inverts the glyph (black cell, white dot)',
  px(25, 150) === BLACK && px(25, 153) === WHITE,
  `bg=${px(25, 150)} dot=${px(25, 153)}`);
check('selected empty push button is not filled UIObjectSelectedFill purple',
  px(25, 150) !== PURPLE, 'val=' + px(25, 150));

// 2. Redrawing the same state is idempotent (no double inversion).
drawAll(); drawAll();
check('repeated redraw of the same state does not re-invert',
  px(25, 150) === BLACK && px(25, 153) === WHITE && px(5, 153) === BLACK,
  `sel bg=${px(25, 150)} dot=${px(25, 153)} other dot=${px(5, 153)}`);

// 3. Selection moves: old cell restores, new cell inverts.
pushes[0].value = 1; pushes[2].value = 0;
drawAll();
check('selection move restores the old glyph and inverts the new cell',
  px(5, 150) === BLACK && px(5, 153) === WHITE &&
  px(25, 150) === WHITE && px(25, 153) === BLACK && px(15, 153) === BLACK,
  `new bg=${px(5, 150)} dot=${px(5, 153)} old bg=${px(25, 150)} dot=${px(25, 153)}`);

// 4. Form redraw: artwork repainted normal first, then the empty
//    buttons draw over it -- the selected cell must invert again.
const form = {
  id: 1200, bounds: { x: 0, y: 0, w: 160, h: 160 },
  objects: pushes, frameType: 0, modal: false, saveBehind: false, drawn: true, ptr: 0,
};
paintStrip();
palm._drawForm(form);
check('form redraw re-inverts the selected empty push button over fresh artwork',
  px(5, 150) === BLACK && px(5, 153) === WHITE && px(25, 153) === BLACK && px(15, 153) === BLACK,
  `sel bg=${px(5, 150)} dot=${px(5, 153)} others=${px(15, 153)},${px(25, 153)}`);

// 5. Non-empty text push button: unchanged UI-color behaviour.
const textPush = {
  type: 1, style: 1, id: 1501, text: 'Time', value: 1,
  bounds: { x: 60, y: 10, w: 40, h: 20 }, attr: 0xD100, state: 0,
};
palm._withScreen(() => palm._drawControl(textPush));
check('non-empty selected push button still fills UIObjectSelectedFill',
  px(75, 25) === PURPLE, 'val=' + px(75, 25));
textPush.value = 0;
palm._withScreen(() => palm._drawControl(textPush));
check('non-empty unselected push button still fills white',
  px(75, 25) === WHITE, 'val=' + px(75, 25));

// 6. Empty plain button (style 0, framed): artwork survives too.
paintStrip();
const plainBtn = {
  type: 1, style: 0, id: 1300, text: '', value: 0,
  bounds: { x: 11, y: 148, w: 9, h: 11 }, attr: 0xD100, state: 0,
};
palm._withScreen(() => palm._drawControl(plainBtn));
check('empty framed plain button leaves the glyph visible',
  px(15, 153) === BLACK && px(15, 150) === WHITE,
  `dot=${px(15, 153)} bg=${px(15, 150)}`);

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
