'use strict';
/* UI color remaining batch (2026-12-20): ToDos 457-466.
 *
 * 457 command-bar base is menu 5/6/7. 458 OS dialogs use dialog
 * 23/24 with object-colored internals. 459 fatal alert uses
 * 25/26. 460 custom caret is 13. 461 WinDrawWindowFrame form
 * windows use 21/23, app windows keep app fore. 462 Alert/Help/
 * Progress internals are object colors. 463 SelectColor slider
 * (measured 2026-12-22: no value fill, white ground + black
 * line/thumb; see todo463-selectcolor-measured-test.js).
 * 464 highlighted table cell is selected 3/4 (measured purple on
 * CloudpilotEmu + Palm IIIc ROM). 465 gray line/frame checker
 * pixels paint fore itself. 466 a fresh session starts with UI
 * draw colors and a UIFormFill-blanked display, so the first
 * Launcher/Prefs draw is not white-backed.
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
  3: [255, 255, 0], 4: [0, 255, 255],
  5: [255, 0, 255], 6: [51, 255, 0], 7: [0, 51, 255],
  10: [255, 51, 0], 11: [0, 255, 51], 12: [51, 0, 255],
  13: [255, 153, 0], 21: [153, 255, 0], 22: [0, 153, 255],
  23: [255, 0, 153], 24: [0, 255, 153],
  25: [153, 0, 255], 26: [255, 204, 0],
};
function makeOs(depth) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(depth || 8, (depth || 8) > 1);
  palm.drawTarget = palm._screenTarget();
  for (const [k, v] of Object.entries(COLORS)) palm.uiColorTable[k] = v;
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
const px = (palm, x, y) => palm._getVal(palm._screenTarget(), x, y);

// ---- 466: fresh session initial draw colors/background ----
{
  const { palm } = makeOs();
  palm.beginAppSession({ name: 'Test', type: 'appl', creator: 'test' });
  check('466: session fore/text UIObjectForeground (2)',
    palm.foreColor === ui(palm, 2) && palm.textColor === ui(palm, 2));
  check('466: session back UIFormFill (22)',
    palm.backColor === ui(palm, 22));
  check('466: display blanked to UIFormFill (22), not white',
    countVal(palm, 0, 0, 160, 160, ui(palm, 22)) === 160 * 160);
}

// ---- 457: command bar ----
{
  const { palm } = makeOs();
  palm.cmdBar = { buttons: [{ name: 'Cut', bitmapId: 0, resultType: 1,
    result: 0x58, iconKind: '' }], saved: palm._saveScreenCopy(),
    displayed: false, feedback: '', pressed: -1, pendingAction: null };
  palm._cmdBarDraw();
  check('457: command bar fill UIMenuFill (6)',
    countVal(palm, 0, 146, 130, 14, ui(palm, 6)) > 1500);
  check('457: command bar top line UIMenuFrame (5)',
    countVal(palm, 0, 145, 160, 1, ui(palm, 5)) === 160);
  check('457: unpressed slot content UIMenuForeground (7)',
    countVal(palm, 140, 146, 20, 14, ui(palm, 7)) > 5);
  palm.cmdBar.feedback = 'Cut';
  palm._cmdBarDraw();
  check('457: feedback text UIMenuForeground (7) on fill (6)',
    countVal(palm, 0, 146, 40, 14, ui(palm, 7)) > 5 &&
    countVal(palm, 0, 146, 40, 14, ui(palm, 6)) > 300);
}

// ---- 458: SelectTime / SelectFont / Phone / CatEdit / SelectSec ----
{
  const { palm } = makeOs();
  palm.selTime = { oneTime: false, start: { h: 9, m: 0 },
    end: { h: 10, m: 0 }, untimed: false, dirty: false,
    target: 'start', activeBox: 'start', selHour: 9, hourTop: 0,
    title: 'Set Time', saved: palm._saveScreenCopy(), pressed: null };
  palm._drawSelectTime();
  check('458: SelectTime dialog fill (24), title band frame (23)',
    countVal(palm, 2, 130, 80, 8, ui(palm, 24)) > 500 &&
    countVal(palm, 2, 2, 156, 12, ui(palm, 23)) > 1500);
  check('458: SelectTime label object fg (2) on dialog fill',
    countVal(palm, 12, 19, 60, 11, ui(palm, 2)) > 10);
  check('458: SelectTime hour list object fill (1), frame (0)',
    countVal(palm, 96, 20, 29, 132, ui(palm, 1)) > 3000 &&
    px(palm, 95, 19) === ui(palm, 0));
  check('458: SelectTime unfilled selector object fill (1)',
    countVal(palm, 12, 63, 50, 13, ui(palm, 1)) > 400);
}
{
  const { palm } = makeOs();
  palm.selFont = { orig: 0, sel: 0, saved: palm._saveScreenCopy(),
    pressed: null };
  palm._drawSelectFont();
  check('458: SelectFont dialog fill (24), label fg (2)',
    countVal(palm, 2, 112, 50, 5, ui(palm, 24)) > 200 &&
    countVal(palm, 25, 118, 30, 11, ui(palm, 2)) > 10);
  check('458: SelectFont unselected font object fill (1)',
    countVal(palm, 73, 118, 12, 12, ui(palm, 1)) > 80);
}
{
  const { palm } = makeOs();
  palm.phoneLookup = { entries: [{ display: 'Ann', phone: '123' },
    { display: 'Bob', phone: '456' }], sel: 0, top: 0,
    saved: palm._saveScreenCopy(), pressed: null };
  palm._drawPhoneLookup();
  check('458: Phone Lookup dialog fill (24)',
    countVal(palm, 2, 130, 140, 8, ui(palm, 24)) > 900);
  check('458: Phone Lookup unselected row fg (2)',
    countVal(palm, 8, 27, 138, 11, ui(palm, 2)) > 10);
}
{
  const { palm } = makeOs();
  palm.catEdit = { db: null, title: 'Edit Categories',
    numUneditable: 0, sel: -1, top: 0, mode: 'name', text: 'Hi',
    editKind: 'new', mergeTarget: -1, saved: palm._saveScreenCopy(),
    pressed: null };
  palm._drawCatEdit();
  check('458: CategoryEdit list object fill (1), frame (0)',
    countVal(palm, 8, 17, 144, 20, ui(palm, 1)) > 2000 &&
    px(palm, 7, 16) === ui(palm, 0));
  check('458: CategoryEdit name field bg (10), text (11), caret (13)',
    countVal(palm, 21, 73, 118, 11, ui(palm, 10)) > 1000 &&
    countVal(palm, 23, 73, 20, 11, ui(palm, 11)) > 5 &&
    countVal(palm, 23, 73, 30, 11, ui(palm, 13)) > 5);
}
{
  const { palm } = makeOs();
  palm.selSec = { orig: 0, sel: 0, saved: palm._saveScreenCopy(),
    pressed: null };
  palm._drawSelectSec();
  check('458: Private Records dialog fill (24), frame (23)',
    countVal(palm, 12, 39, 136, 82, ui(palm, 24)) > 4000 &&
    px(palm, 12, 39) === ui(palm, 23));
  check('458: Private Records unselected option object fill (1)',
    countVal(palm, 21, 73, 118, 11, ui(palm, 1)) > 1000);
}

// ---- 459 + 462: fatal / alert / help / progress ----
{
  const { palm } = makeOs();
  palm._fatalStop('Fatal Error', ['Boom']);
  check('459: fatal fill UIAlertFill (26), frame (25)',
    countVal(palm, 0, 0, 160, 160, ui(palm, 26)) > 3000 &&
    countVal(palm, 0, 0, 160, 160, ui(palm, 25)) > 100);
  check('459: fatal body object fg (2), Reset object fill (1)',
    countVal(palm, 0, 0, 160, 160, ui(palm, 2)) > 50 &&
    countVal(palm, 0, 0, 160, 160, ui(palm, 1)) > 200);
}
{
  const { palm } = makeOs();
  palm.alert = { type: 0, title: 'Note', lines: ['Hello'],
    buttons: [{ label: 'OK', x: 20, y: 100, w: 36, h: 13 }],
    box: { x: 12, y: 40, w: 136, h: 80 },
    saved: palm._saveScreenCopy(), pressed: -1 };
  palm._drawAlert();
  check('462: alert body/icon object fg (2) on alert fill (26)',
    countVal(palm, 18, 46, 80, 40, ui(palm, 2)) > 30 &&
    countVal(palm, 12, 90, 136, 8, ui(palm, 26)) > 900);
}
{
  const { palm } = makeOs();
  palm.helpDlg = { lines: Array.from({ length: 20 }, (_, i) => 'Line ' + i),
    top: 0, visLines: 10, box: { x: 2, y: 2, w: 156, h: 156 },
    scroll: true, okBtn: { x: 8, y: 138, w: 40, h: 15 },
    track: null, thumb: null, saved: palm._saveScreenCopy(),
    pressed: false };
  palm._drawHelp();
  check('462: help body object fg (2) on dialog fill (24)',
    countVal(palm, 10, 23, 100, 100, ui(palm, 2)) > 100 &&
    countVal(palm, 2, 130, 100, 6, ui(palm, 24)) > 400);
  check('462/539: help scroll arrows fg (2), no scrollbar track',
    countVal(palm, 141, 136, 15, 20, ui(palm, 2)) > 10 &&
    countVal(palm, 146, 23, 8, 110, ui(palm, 1)) === 0);
}
{
  const { palm } = makeOs();
  const st = { title: 'Working', text: 'Please wait', error: 0,
    pressed: false, closed: false, box: { x: 4, y: 44, w: 152, h: 72 },
    button: { x: 108, y: 97, w: 40, h: 13 },
    saved: palm._saveScreenCopy() };
  palm._prgDraw(st);
  check('462: progress body object fg (2) on dialog fill (24)',
    countVal(palm, 12, 65, 100, 11, ui(palm, 2)) > 20 &&
    countVal(palm, 4, 85, 90, 8, ui(palm, 24)) > 500);
}

// ---- 460: custom caret + GSI erase pin ----
{
  const { palm } = makeOs();
  palm.activeForm = { modal: false };
  palm.insPtEnabled = true; palm.insPtCustom = true;
  palm.insPtLoc = { x: 20, y: 20 }; palm.insPtHeight = 11;
  palm.insPtRect = null;
  palm._drawCustomInsPt();
  check('460: custom caret UIFieldCaret (13)',
    countVal(palm, 20, 20, 2, 11, ui(palm, 13)) === 22);
  palm._eraseCustomInsPt();
  check('460: custom caret erase UIFormFill (22)',
    countVal(palm, 20, 20, 2, 11, ui(palm, 22)) === 22);
  const form = { modal: true, objects: [{ type: 11,
    bounds: { x: 40, y: 40, w: 8, h: 9 } }] };
  palm._drawGsi(form);
  check('460: GSI erase UIDialogFill (24) on modal form',
    countVal(palm, 40, 40, 8, 9, ui(palm, 24)) === 72);
}

// ---- 461: WinDrawWindowFrame classification ----
{
  const { cpu, palm } = makeOs();
  const form = { id: 1000, ptr: 0x30000, modal: false,
    bounds: { x: 20, y: 20, w: 60, h: 40 }, frameType: 1, objects: [] };
  palm.formsByPtr.set(form.ptr, form);
  palm.drawWinPtr = form.ptr;
  palm.traps[0xA205](palm);
  check('461: plain form frame UIFormFrame (21)',
    px(palm, 19, 19) === ui(palm, 21));
  form.modal = true; form.frameType = 1;
  palm.traps[0xA205](palm);
  check('461: modal form frame UIDialogFrame (23)',
    px(palm, 19, 19) === ui(palm, 23));
  // App-owned window keeps app fore (200).
  const bounds = 0x6000, errp = 0x6010;
  cpu.w16(bounds, 100); cpu.w16(bounds + 2, 100);
  cpu.w16(bounds + 4, 40); cpu.w16(bounds + 6, 30);
  cpu.a[7] = 0x31000;
  cpu.w32(0x31000, bounds); cpu.w16(0x31004, 1);
  cpu.w16(0x31006, 0); cpu.w16(0x31008, 0x0100);
  cpu.w32(0x3100A, errp);
  palm.traps[0xA1F6](palm); // WinCreateWindow
  const win = cpu.d[0] >>> 0;
  cpu.a[7] = 0x31000; cpu.w32(0x31000, win);
  palm.traps[0xA1FD](palm); // WinSetDrawWindow
  palm.foreColor = 200; palm.backColor = 201; palm.textColor = 200;
  palm.traps[0xA205](palm);
  check('461: app window frame keeps app fore color',
    px(palm, 99, 99) === 200, 'px=' + px(palm, 99, 99));
}

// ---- 463: SelectColor ----
{
  const { palm } = makeOs();
  palm.selColor = { indexP: 0, rgbP: 1, title: 'Pick Color',
    mode: 'rgb', sel: 42, rgb: [255, 128, 0],
    saved: palm._saveScreenCopy(), pressed: null };
  palm._drawSelectColor();
  const L = palm._selColorLayout(), sl = L.sliders[0];
  // Full-screen measured layout: purple UIDialogFrame (23)
  // title band + frame, UIDialogFill (24) RGB background.
  check('463: SelectColor dialog fill (24), frame (23)',
    countVal(palm, 2, 14, 156, 144, ui(palm, 24)) > 8000 &&
    px(palm, 80, 1) === ui(palm, 23) && px(palm, 0, 80) === ui(palm, 23));
  check('463: slider has no value fill, white ground (measured)',
    countVal(palm, sl.x + 1, sl.y + 1, sl.w - 2, sl.h - 2, ui(palm, 3)) === 0 &&
    countVal(palm, sl.x + 1, sl.y + 1, sl.w - 2, sl.h - 2, ui(palm, 24)) > 800);
  const sl2 = L.sliders[2];
  check('463: empty slider dialog-fill ground, object-fg line (2)',
    countVal(palm, sl2.x + 1, sl2.y + 1, sl2.w - 2, sl2.h - 2, ui(palm, 24)) > 800 &&
    px(palm, sl2.x + 50, sl2.y + 6) === ui(palm, 2));
  check('463: slider hex label object fg (2) at right',
    countVal(palm, sl.x + sl.w + 5, sl.y, 34, 11, ui(palm, 2)) > 3);
}

// ---- 464: highlighted table cell ----
{
  const { palm } = makeOs();
  const o = { type: 3, id: 1000, ptr: 0, bounds: { x: 10, y: 10, w: 60, h: 22 },
    numColumns: 1, numRows: 1, colWidths: [60], colSpacings: [0] };
  const t = palm._tblState(o);
  t.rows[0].usable = true; t.rows[0].height = 11;
  t.items[0][0] = { style: 8, font: 0, intVal: (11 << 8) | 0, ptrVal: 0 };
  t.currentRow = 0; t.currentColumn = 0; t.highlighted = true;
  palm._tblDrawItem(o, 0, 0);
  check('464: highlighted cell selected fill (3)',
    countVal(palm, 10, 10, 60, 11, ui(palm, 3)) > 500);
  check('464: highlighted cell text selected fg (4)',
    countVal(palm, 10, 10, 60, 11, ui(palm, 4)) > 10);
  check('464: no black-inversion residue (object pair gone)',
    countVal(palm, 10, 10, 60, 11, ui(palm, 1)) === 0 &&
    countVal(palm, 10, 10, 60, 11, ui(palm, 2)) === 0);
}

// ---- 465: gray line/frame with white fore ----
{
  const { cpu, palm } = makeOs();
  palm.foreColor = 0; palm.backColor = 255; palm.textColor = 0;
  palm.drawWinPtr = 0;
  palm._grayLine(10, 10, 19, 10);
  check('465: gray line checker pixels are white fore, gaps untouched',
    px(palm, 10, 10) === 0 && px(palm, 12, 10) === 0 &&
    px(palm, 11, 10) !== 255);
  // WinDrawGrayRectangleFrame $A21C: frame@0, rectP@2.
  const rect = 0x6000;
  cpu.w16(rect, 30); cpu.w16(rect + 2, 30);
  cpu.w16(rect + 4, 20); cpu.w16(rect + 6, 12);
  // Paint the frame area black first so white checker shows.
  palm._withObjColors(2, 2, () => palm._fillRect(28, 28, 24, 16, false));
  cpu.a[7] = 0x31000;
  cpu.w16(0x31000, 1); cpu.w32(0x31002, rect);
  palm.foreColor = 0; palm.backColor = 255;
  palm.traps[0xA21C](palm);
  check('465: gray frame checker pixels are white fore, not back',
    countVal(palm, 28, 28, 24, 16, 0) > 10 &&
    countVal(palm, 28, 28, 24, 16, 255) === 0);
}

// ---- 1bpp legacy pins ----
{
  const { palm } = makeOs(1);
  palm.beginAppSession({ name: 'Test', type: 'appl', creator: 'test' });
  check('1bpp: session colors/display legacy white',
    palm.foreColor === 255 && palm.backColor === 0 &&
    countVal(palm, 0, 0, 160, 160, 0) === 160 * 160);
  const o = { type: 3, id: 1000, ptr: 0, bounds: { x: 10, y: 10, w: 60, h: 22 },
    numColumns: 1, numRows: 1, colWidths: [60], colSpacings: [0] };
  const t = palm._tblState(o);
  t.rows[0].usable = true; t.rows[0].height = 11;
  t.items[0][0] = { style: 8, font: 0, intVal: (11 << 8) | 0, ptrVal: 0 };
  t.currentRow = 0; t.currentColumn = 0; t.highlighted = true;
  palm._tblDrawItem(o, 0, 0);
  check('1bpp: highlighted cell still black inversion',
    countVal(palm, 10, 10, 60, 11, 1) > 500);
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
