'use strict';
/* Object UI color pairs (2026-12-20): ToDo 452-456.
 *
 * 452 form objects pick their pair by kind (label 2/form-fill,
 * field 11/10 with lines 12 and caret 13, list/table/scrollbar
 * 2/1 with frame 0, rectangle/frame/line 0) instead of borrowing
 * the form pair 21/22. 453 direct redraw paths (_fldDraw,
 * _drawListItems, _tblDraw*, _drawScrollBar, erase paths) set
 * their colors themselves instead of borrowing the app's
 * fore/back. 454 menu/popup unselected text is
 * UIMenuForeground (7), not the frame color (5). 455 control
 * frames are UIObjectFrame (0), not UIObjectForeground (2).
 * 456 unpressed dialog buttons are 0/1/2, not the enclosing
 * dialog pair. 1bpp keeps the legacy rendering.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const COLORS = {
  0: [255, 0, 0], 1: [0, 255, 0], 2: [0, 0, 255],
  5: [255, 255, 0], 6: [0, 255, 255], 7: [255, 0, 255],
  10: [51, 255, 0], 11: [0, 51, 255], 12: [255, 51, 0],
  13: [0, 255, 51], 21: [153, 153, 0], 22: [0, 153, 153],
  23: [153, 0, 153], 24: [51, 51, 255],
};
function makeOs(depth) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(depth || 8, (depth || 8) > 1);
  palm.drawTarget = palm._screenTarget();
  for (const [k, v] of Object.entries(COLORS)) palm.uiColorTable[k] = v;
  // App colors that must never leak into OS drawing.
  palm.foreColor = 200; palm.backColor = 201; palm.textColor = 200;
  return { cpu, palm };
}
function countVal(palm, x, y, w, h, v) {
  const t = palm._screenTarget();
  let n = 0;
  for (let yy = y; yy < y + h; yy++)
    for (let xx = x; xx < x + w; xx++)
      if (palm._getVal(t, xx, yy) === v) n++;
  return n;
}
const ui = (palm, e) => palm._uiIndex(e);

// ---- 452: label / rectangle / frame / line ----
{
  const { palm } = makeOs();
  const form = { id: 1000, ptr: 0x30000, bounds: { x: 0, y: 0, w: 160, h: 160 },
    objects: [], modal: false, drawn: true };
  const label = { type: 8, attr: 0x8000, hidden: false, text: 'Hi',
    bounds: { x: 10, y: 10, w: 20, h: 11 }, font: 0 };
  palm._drawObject(form, label);
  check('452: label ink UIObjectForeground (2)',
    countVal(palm, 10, 10, 20, 11, ui(palm, 2)) > 5);
  check('452: label cell bg app back, not UIFormFill (ToDo 523)',
    countVal(palm, 10, 10, 20, 11, 201) > 50 &&
    countVal(palm, 10, 10, 20, 11, ui(palm, 22)) === 0);
  const rect = { type: 7, attr: 0x8000, hidden: false,
    bounds: { x: 10, y: 30, w: 20, h: 10 } };
  palm._drawObject(form, rect);
  check('452: rectangle UIObjectFrame (0)',
    countVal(palm, 10, 30, 20, 10, ui(palm, 0)) === 200);
  const frame = { type: 6, attr: 0x8000, hidden: false,
    bounds: { x: 40, y: 30, w: 20, h: 10 } };
  palm._drawObject(form, frame);
  check('452: frame object UIObjectFrame (0)',
    countVal(palm, 40, 30, 20, 10, ui(palm, 0)) > 40);
}

// ---- 452/453: field direct draw ----
{
  const { palm } = makeOs();
  const form = { id: 1000, bounds: { x: 0, y: 0, w: 160, h: 160 }, modal: false };
  const o = { type: 0, bounds: { x: 10, y: 10, w: 100, h: 22 }, font: 0,
    fieldText: 'Hello', selFirst: 0, selLast: 0, scrollPos: 0,
    insPt: 5, form, attr: 0x8000 | (2 << 6) };
  form.focusObj = o;
  palm._fldDraw(o); // direct, app colors set: must not leak
  check('452/538: field ground is the app back color, not themed UIFieldBackground',
    countVal(palm, 10, 10, 100, 22, palm._appDrawColors.back) > 1500);
  check('452: field text UIFieldText (11)',
    countVal(palm, 10, 10, 40, 11, ui(palm, 11)) > 5);
  check('452: field underline UIFieldTextLines (12)',
    countVal(palm, 10, 20, 100, 1, ui(palm, 12)) > 90);
  check('452: field caret UIFieldCaret (13)',
    countVal(palm, 10, 10, 100, 11, ui(palm, 13)) > 10);
  check('453: field direct draw leaks no app colors',
    countVal(palm, 10, 10, 100, 22, 200) === 0 &&
    countVal(palm, 10, 10, 100, 22, 201) === 0);
}

// ---- 452/453: list + scrollbar direct draw ----
{
  const { palm } = makeOs();
  const o = { type: 2, bounds: { x: 10, y: 10, w: 80, h: 33 },
    items: ['one', 'two'], selection: -1, topItem: 0, font: 0 };
  palm._drawListItems(o);
  check('452: list bg UIObjectFill (1)',
    countVal(palm, 10, 10, 80, 33, ui(palm, 1)) > 2000);
  check('452: list text UIObjectForeground (2)',
    countVal(palm, 10, 10, 80, 11, ui(palm, 2)) > 5);
  check('452: list frame UIObjectFrame (0)',
    countVal(palm, 9, 9, 82, 1, ui(palm, 0)) === 82);
  const sb = { type: 13, bounds: { x: 140, y: 10, w: 7, h: 60 },
    sclMin: 0, sclMax: 100, sclPage: 10, sclValue: 0 };
  palm._drawScrollBar(sb);
  check('452: scrollbar bg UIObjectFill (1), ink 2',
    countVal(palm, 140, 10, 7, 60, ui(palm, 1)) > 200 &&
    countVal(palm, 140, 10, 7, 60, ui(palm, 2)) > 30);
  check('453: list/scrollbar leak no app colors',
    countVal(palm, 9, 9, 140, 70, 200) === 0 &&
    countVal(palm, 9, 9, 140, 70, 201) === 0);
}

// ---- 454: menu + popup unselected text ----
{
  const { palm } = makeOs();
  const bar = { pulldowns: [{ title: 'File', items: [
    { text: 'Open', id: 1, cmd: 0x4F }, { text: 'Close', id: 2 },
  ] }] };
  palm.menuUI = { id: 1000, bar, saved: palm._saveScreenCopy(),
    titleXs: palm._menuLayout(bar), open: 0, hi: 0, pull: null };
  palm._menuDraw();
  const pull = palm.menuUI.pull;
  check('454: menu unselected text UIMenuForeground (7)',
    countVal(palm, pull.x + 1, pull.y + 12, pull.w - 2, 11, ui(palm, 7)) > 5);
  check('454: menu frame still UIMenuFrame (5)',
    countVal(palm, pull.x, pull.y, pull.w, 1, ui(palm, 5)) === pull.w);
  const listObj = { items: ['a', 'b'], font: 0, bounds: { x: 0, y: 0, w: 60, h: 22 } };
  palm._drawPopupBox({ listObj, items: listObj.items,
    box: { x: 10, y: 60, w: 60, h: 24 }, vis: 2, top: 0, hi: 0, rowH: 11 });
  check('454: popup unselected text UIMenuForeground (7)',
    countVal(palm, 11, 72, 58, 11, ui(palm, 7)) > 2);
}

// ---- 455: control frames ----
{
  const { palm } = makeOs();
  const btn = { type: 1, style: 0, attr: 0xC100, hidden: false,
    bounds: { x: 20, y: 20, w: 40, h: 12 }, text: 'OK', state: 0, font: 0 };
  palm._drawControl(btn);
  check('455: button frame UIObjectFrame (0)',
    countVal(palm, 19, 19, 42, 14, ui(palm, 0)) > 30);
  check('455: button label UIObjectForeground (2) on fill (1)',
    countVal(palm, 20, 20, 40, 12, ui(palm, 2)) > 5 &&
    countVal(palm, 20, 20, 40, 12, ui(palm, 1)) > 200);
  const cb = { type: 1, style: 2, attr: 0x8000, hidden: false,
    bounds: { x: 20, y: 50, w: 60, h: 12 }, text: 'On', state: 0,
    value: 1, font: 0 };
  palm._drawControl(cb);
  check('455: checkbox frame UIObjectFrame (0)',
    countVal(palm, 22, 52, 8, 8, ui(palm, 0)) > 20);
  const sel = { type: 1, style: 4, attr: 0x8000, hidden: false,
    bounds: { x: 20, y: 80, w: 50, h: 11 }, text: 'Cat', state: 0, font: 0 };
  palm._drawControl(sel);
  check('455: selector dotted frame UIObjectFrame (0)',
    countVal(palm, 19, 79, 52, 1, ui(palm, 0)) > 20);
}

// ---- 456: dialog button unpressed ----
{
  const { palm } = makeOs();
  palm._withUIColors(23, 24, () =>
    palm._dlgButton({ x: 20, y: 20, w: 40, h: 12 }, 'OK', false));
  check('456: dialog button fill UIObjectFill (1)',
    countVal(palm, 20, 20, 40, 12, ui(palm, 1)) > 200);
  check('456: dialog button label UIObjectForeground (2)',
    countVal(palm, 20, 20, 40, 12, ui(palm, 2)) > 5);
  check('456: dialog button frame UIObjectFrame (0)',
    countVal(palm, 19, 19, 42, 14, ui(palm, 0)) > 30);
  palm._dlgButton({ x: 20, y: 50, w: 40, h: 12 }, 'OK', false,
    { frame: 'stroke' });
  check('456: stroke dialog button frame UIObjectFrame (0)',
    countVal(palm, 20, 50, 40, 1, ui(palm, 0)) === 40);
}

// ---- 1bpp legacy ----
{
  const { palm } = makeOs(1);
  const o = { type: 2, bounds: { x: 10, y: 10, w: 80, h: 22 },
    items: ['one'], selection: -1, topItem: 0, font: 0 };
  palm._drawListItems(o);
  check('1bpp: list still black text on white',
    countVal(palm, 10, 10, 80, 11, 1) > 5 &&
    countVal(palm, 10, 10, 80, 11, 0) > 500);
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
