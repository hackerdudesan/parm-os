'use strict';
/* Selection colors (2026-12-20): ToDo 440, 441, 442, 443, 450.
 *
 * The monochrome-era black fill / rectangle inversion for
 * selected rows is replaced by the UI color table entries that
 * were defined but unused: menu rows UIMenuSelectedFill (8) /
 * UIMenuSelectedForeground (9), popup rows the same pair, inline
 * list rows UIObjectSelectedFill (3) / UIObjectSelectedForeground
 * (4), field selection UIFieldTextHighlightBackground (14) /
 * UIFieldTextHighlightForeground (15). Custom-draw rows receive
 * the selected colors as their draw state instead of being
 * inverted after the callback. ToDo 450 (user decision, differs
 * from hardware inversion tracking): a pressed plain button
 * redraws in the selected colors. 1bpp keeps the legacy
 * black/white behaviour.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function makeOs(depth) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(depth, depth > 1);
  palm.drawTarget = palm._screenTarget();
  // Distinct colors per entry under test.
  palm.uiColorTable[3] = [255, 0, 0];
  palm.uiColorTable[4] = [0, 255, 255];
  palm.uiColorTable[8] = [0, 255, 0];
  palm.uiColorTable[9] = [255, 0, 255];
  palm.uiColorTable[14] = [0, 0, 255];
  palm.uiColorTable[15] = [255, 255, 0];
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

// ---- 440: menu open title + highlighted row ----
{
  const { palm } = makeOs(8);
  const bar = { pulldowns: [{ title: 'File', items: [
    { text: 'Open', id: 1, cmd: 0x4F }, { text: 'Close', id: 2 },
  ] }] };
  palm.menuUI = {
    id: 1000, bar, saved: palm._saveScreenCopy(),
    titleXs: palm._menuLayout(bar), open: 0, hi: 0, pull: null,
  };
  palm._menuDraw();
  const pull = palm.menuUI.pull;
  const fill8 = palm._uiIndex(8), fg9 = palm._uiIndex(9);
  check('440: open title painted UIMenuSelectedFill',
    countVal(palm, palm.menuUI.titleXs[0].x, 0, palm.menuUI.titleXs[0].w, 12, fill8) > 100);
  check('440: open title text UIMenuSelectedForeground',
    countVal(palm, palm.menuUI.titleXs[0].x, 0, palm.menuUI.titleXs[0].w, 12, fg9) > 5);
  check('440: highlighted row painted UIMenuSelectedFill',
    countVal(palm, pull.x + 1, pull.y + 1, pull.w - 2, 11, fill8) > 100);
  check('440: highlighted row text UIMenuSelectedForeground',
    countVal(palm, pull.x + 1, pull.y + 1, pull.w - 2, 11, fg9) > 5);
  check('440: no black fill in highlighted row',
    countVal(palm, pull.x + 1, pull.y + 1, pull.w - 2, 11, 255) === 0);
}

// ---- 441: popup selected row ----
{
  const { palm } = makeOs(8);
  const listObj = { items: ['a', 'b', 'c'], font: 0, bounds: { x: 0, y: 0, w: 60, h: 33 } };
  palm._drawPopupBox({ listObj, items: listObj.items, box: { x: 10, y: 10, w: 60, h: 35 }, vis: 3, top: 0, hi: 1, rowH: 11 });
  const fill8 = palm._uiIndex(8), fg9 = palm._uiIndex(9);
  check('441: popup selected row UIMenuSelectedFill',
    countVal(palm, 11, 22, 58, 11, fill8) > 400);
  check('441: popup selected text UIMenuSelectedForeground',
    countVal(palm, 11, 22, 58, 11, fg9) > 3);
  check('441: popup unselected row not selected fill',
    countVal(palm, 11, 11, 58, 11, fill8) === 0);
}

// ---- 442: inline list selected row ----
{
  const { palm } = makeOs(8);
  const o = {
    type: 2, bounds: { x: 10, y: 10, w: 80, h: 33 },
    items: ['one', 'two', 'three'], selection: 1, topItem: 0, font: 0,
  };
  palm._withUIColors(21, 22, () => palm._drawListItems(o));
  const fill3 = palm._uiIndex(3), fg4 = palm._uiIndex(4);
  check('442: list selected row UIObjectSelectedFill',
    countVal(palm, 10, 21, 80, 11, fill3) > 600);
  check('442: list selected text UIObjectSelectedForeground',
    countVal(palm, 10, 21, 80, 11, fg4) > 5);
  check('442: list unselected row not selected fill',
    countVal(palm, 10, 10, 80, 11, fill3) === 0);
}

// ---- 443: field selection highlight ----
{
  const { palm } = makeOs(8);
  const o = {
    type: 0, bounds: { x: 10, y: 10, w: 100, h: 22 }, font: 0,
    fieldText: 'Hello world', selFirst: 0, selLast: 5, scrollPos: 0,
    insPt: 5, form: null,
  };
  palm._withUIColors(21, 22, () => palm._fldDraw(o));
  const fill14 = palm._uiIndex(14), fg15 = palm._uiIndex(15);
  const wHello = palm._textWidth('Hello');
  check('443: field selection UIFieldTextHighlightBackground',
    countVal(palm, 10, 10, wHello, 11, fill14) > wHello * 5);
  check('443: field selection text UIFieldTextHighlightForeground',
    countVal(palm, 10, 10, wHello, 11, fg15) > 5);
  check('443: unselected text not highlight fill',
    countVal(palm, 10 + wHello, 10, 30, 11, fill14) === 0);
}

// ---- 450: pressed plain button redraws in selected colors ----
{
  const { palm } = makeOs(8);
  const button = {
    type: 1, id: 1001, ptr: 0x30000, attr: 0xC100, hidden: false, style: 0,
    bounds: { x: 10, y: 130, w: 40, h: 12 }, text: 'OK', state: 0,
  };
  const form = {
    id: 9000, ptr: 0x30200, objects: [button], handler: 0,
    bounds: { x: 0, y: 0, w: 160, h: 160 }, modal: false, drawn: true,
  };
  button.form = form;
  const fill3 = palm._uiIndex(3), fg4 = palm._uiIndex(4);
  const ev = (eType, x, y) => ({ eType, x, y });
  // EV.penDown / penUp numeric values from parmos EV table.
  const handled = palm._ctlHandleEvent(form, button, ev(1, 30, 136));
  check('450: penDown handled, no inversion tracking',
    handled === true && !button._invTrack && button.state === 1);
  check('450: pressed button painted UIObjectSelectedFill',
    countVal(palm, 9, 129, 42, 14, fill3) > 300);
  check('450: pressed button text UIObjectSelectedForeground',
    countVal(palm, 9, 129, 42, 14, fg4) > 5);
  palm._ctlHandleEvent(form, button, ev(2, 30, 136));
  check('450: released button back to unselected (no selected fill)',
    countVal(palm, 9, 129, 42, 14, fill3) === 0 && button.state === 0);
}

// ---- 1bpp legacy: list selection stays black fill ----
{
  const { palm } = makeOs(1);
  const o = {
    type: 2, bounds: { x: 10, y: 10, w: 80, h: 33 },
    items: ['one', 'two'], selection: 0, topItem: 0, font: 0,
  };
  palm._drawListItems(o);
  check('1bpp: selected row still black-filled',
    countVal(palm, 10, 10, 80, 11, 1) > 600);
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
