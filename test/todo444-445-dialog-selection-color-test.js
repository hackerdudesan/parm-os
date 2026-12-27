'use strict';
/* OS-dialog / control selection colors (2026-12-20): ToDo 444, 445.
 *
 * The monochrome-era black fill / white text for selected rows
 * and pressed buttons in the OS-drawn dialogs (alert, help,
 * Progress, SelectDay, SelectTime, FontSelect, Phone Lookup,
 * CategoryEdit, Private Records, UIPickColor) now paints
 * UIObjectSelectedFill (3) / UIObjectSelectedForeground (4),
 * the same pair a selected text button uses (ToDo 450), via
 * the shared _dlgButton / _paintSelRow helpers (toward the
 * ToDo 355 dialog-shell commonization). ToDo 445: a pressed
 * checkbox box and a selected popup trigger do the same.
 * Title bands paint the frame entry (UIDialogFrame, purple
 * since the ToDo 472 IIIc measurement), and
 * 1bpp keeps the legacy black/white behaviour bit-exact.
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
  // Distinct colors for the entries under test.
  palm.uiColorTable[3] = [255, 0, 0];   // UIObjectSelectedFill
  palm.uiColorTable[4] = [0, 255, 255]; // UIObjectSelectedForeground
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
// A pressed/selected rect is mostly selected fill, carries some
// selected-foreground ink (label/mark), and no black fill.
function checkSel(palm, name, r) {
  const fill3 = palm._uiIndex(3), fg4 = palm._uiIndex(4);
  check(name + ': UIObjectSelectedFill',
    countVal(palm, r.x, r.y, r.w, r.h, fill3) > r.w * r.h / 3,
    countVal(palm, r.x, r.y, r.w, r.h, fill3));
  check(name + ': UIObjectSelectedForeground ink',
    countVal(palm, r.x, r.y, r.w, r.h, fg4) > 2,
    countVal(palm, r.x, r.y, r.w, r.h, fg4));
  check(name + ': no black fill',
    countVal(palm, r.x + 1, r.y + 1, r.w - 2, r.h - 2, 255) === 0,
    countVal(palm, r.x + 1, r.y + 1, r.w - 2, r.h - 2, 255));
}

// ---- 445: pressed checkbox + selected popup trigger ----
{
  const { palm } = makeOs(8);
  const cb = {
    type: 1, style: 2, attr: 0, font: 0, text: 'Alarm',
    bounds: { x: 10, y: 10, w: 60, h: 12 }, state: 1, value: 1,
  };
  palm._drawControl(cb);
  // Checkbox box geometry (EventInspector reference measurement
  // 2026-12-25): 8x8 at bounds+(2,2), label at bounds.x+17.
  checkSel(palm, '445 checkbox box pressed', { x: 12, y: 12, w: 8, h: 8 });
  check('445 checkbox frame stays foreground (black)',
    countVal(palm, 12, 12, 8, 1, 255) === 7);
  cb.state = 0;
  palm._drawControl(cb);
  check('445 checkbox unpressed: no selected fill',
    countVal(palm, 12, 12, 8, 8, palm._uiIndex(3)) === 0);

  const pt = {
    type: 1, style: 3, attr: 0, font: 0, text: 'Business',
    bounds: { x: 10, y: 30, w: 70, h: 12 }, state: 1,
  };
  palm._drawControl(pt);
  checkSel(palm, '445 popup trigger selected', pt.bounds);
  pt.state = 0;
  palm._drawControl(pt);
  check('445 popup trigger unselected: no selected fill',
    countVal(palm, 10, 30, 70, 12, palm._uiIndex(3)) === 0);
}

// ---- 444: alert / help / Progress pressed buttons ----
{
  const { palm } = makeOs(8);
  palm.alert = {
    type: 0, title: 'Note', lines: ['Hello'], pressed: 0,
    buttons: [{ label: 'OK', x: 20, y: 100, w: 36, h: 13 }],
    box: { x: 10, y: 80, w: 100, h: 50 }, saved: palm._saveScreenCopy(),
  };
  palm._drawAlert();
  checkSel(palm, '444 alert pressed button', { x: 19, y: 99, w: 38, h: 15 });

  palm.helpDlg = {
    lines: ['Help text'], top: 0, visLines: 10, scroll: false,
    box: { x: 2, y: 2, w: 156, h: 156 },
    okBtn: { x: 8, y: 138, w: 36, h: 15 }, pressed: true,
    saved: palm._saveScreenCopy(),
  };
  palm._drawHelp();
  checkSel(palm, '444 help pressed Done', { x: 7, y: 137, w: 38, h: 17 });
  check('444 help title band is dialog frame colour',
    countVal(palm, 5, 3, 150, 12, palm._uiIndex(23)) > 1000);

  const st = {
    box: { x: 4, y: 44, w: 152, h: 72 },
    button: { x: 108, y: 97, w: 40, h: 13 },
    title: 'Working', text: 'Please wait', error: 0,
    pressed: true, closed: false, saved: palm._saveScreenCopy(),
  };
  palm._prgDraw(st);
  checkSel(palm, '444 Progress pressed Cancel', { x: 107, y: 96, w: 42, h: 15 });
  check('444 Progress title band is dialog frame colour',
    countVal(palm, 7, 47, 146, 13, palm._uiIndex(23)) > 1000);
}

// ---- 444: SelectDay month / day / button / year arrow ----
{
  const { palm } = makeOs(8);
  palm.selDay = {
    by: 0, title: 'Go To Date', dispYear: 2026, dispMonth: 12,
    sel: { y: 2026, m: 12, d: 20 },
    pressed: { x: 7, y: 141, w: 40, h: 13 }, saved: palm._saveScreenCopy(),
  };
  palm._drawSelectDay();
  const L = palm._selDayLayout();
  const dec = L.months[11], day20 = L.days.find(r => r.day === 20);
  checkSel(palm, '444 SelectDay selected month',
    { x: dec.x - 1, y: dec.y - 1, w: dec.w + 2, h: dec.h + 2 });
  checkSel(palm, '444 SelectDay selected day',
    { x: day20.x, y: day20.y, w: 20, h: 11 });
  checkSel(palm, '444 SelectDay pressed Cancel', { x: 6, y: 140, w: 42, h: 15 });
  check('444 SelectDay title band is dialog frame colour',
    countVal(palm, 2, 2, 156, 12, palm._uiIndex(23)) > 1000);
  palm.selDay.pressed = { x: L.yearPrev.x, y: L.yearPrev.y, w: L.yearPrev.w, h: L.yearPrev.h };
  palm._drawSelectDay();
  checkSel(palm, '444 SelectDay pressed year arrow',
    { x: L.yearPrev.x - 1, y: L.yearPrev.y - 1, w: L.yearPrev.w + 2, h: L.yearPrev.h + 2 });
}

// ---- 444: SelectTime selector box / hour+minute rows / button ----
{
  const { palm } = makeOs(8);
  palm.selTime = {
    oneTime: false, untimed: false, dirty: true, target: 'start',
    activeBox: 'start', selHour: 9, start: { h: 9, m: 30 },
    end: { h: 10, m: 30 }, hourTop: 0, title: 'Set Time',
    pressed: { rect: { x: 7, y: 140, w: 37, h: 13 } },
    saved: palm._saveScreenCopy(),
  };
  palm._drawSelectTime();
  const L = palm._selTimeLayout();
  checkSel(palm, '444 SelectTime active Start box', L.startSel);
  checkSel(palm, '444 SelectTime selected hour row',
    { x: L.hourList.x + 1, y: L.hourList.y + 1 + 9 * 11, w: L.hourList.w - 2, h: 11 });
  checkSel(palm, '444 SelectTime selected minute row',
    { x: L.minList.x + 1, y: L.minList.y + 1 + 6 * 11, w: L.minList.w - 2, h: 11 });
  checkSel(palm, '444 SelectTime pressed OK', { x: 6, y: 139, w: 39, h: 15 });
}

// ---- 444: FontSelect selected font / pressed OK ----
{
  const { palm } = makeOs(8);
  palm.selFont = {
    sel: 0, pressed: { rect: { x: 7, y: 141, w: 37, h: 12 } },
    saved: palm._saveScreenCopy(),
  };
  palm._drawSelectFont();
  const L = palm._selFontLayout();
  const r = L.fonts[0].rect;
  checkSel(palm, '444 FontSelect selected font',
    { x: r.x - 1, y: r.y - 1, w: r.w + 2, h: r.h + 2 });
  checkSel(palm, '444 FontSelect pressed OK', { x: 6, y: 140, w: 39, h: 14 });
}

// ---- 444: Phone Lookup selected row / pressed Paste ----
{
  const { palm } = makeOs(8);
  palm.phoneLookup = {
    entries: [{ display: 'Alice', phone: '123' }, { display: 'Bob', phone: '456' }],
    sel: 0, top: 0, pressed: { rect: { x: 7, y: 141, w: 40, h: 13 } },
    saved: palm._saveScreenCopy(),
  };
  palm._drawPhoneLookup();
  const L = palm._phoneLookupLayout();
  checkSel(palm, '444 Phone Lookup selected row',
    { x: L.list.x - 2, y: L.list.y, w: L.list.w + 4, h: L.rowH });
  checkSel(palm, '444 Phone Lookup pressed Paste', { x: 6, y: 140, w: 42, h: 15 });
}

// ---- 444: CategoryEdit selected row / pressed OK ----
{
  const { palm } = makeOs(8);
  const labels = new Array(16).fill('');
  labels[1] = 'Business'; labels[2] = 'Personal';
  palm._catLabels = () => labels;
  palm.catEdit = {
    db: null, title: 'Edit Categories', numUneditable: 1,
    sel: 1, top: 0, mode: 'list',
    pressed: { rect: { x: 7, y: 141, w: 32, h: 13 } },
    saved: palm._saveScreenCopy(),
  };
  palm._drawCatEdit();
  const L = palm._catEditLayout();
  checkSel(palm, '444 CategoryEdit selected row',
    { x: L.list.x + 1, y: L.list.y + 1, w: L.list.w - 2, h: L.rowH });
  checkSel(palm, '444 CategoryEdit pressed OK', { x: 6, y: 140, w: 34, h: 15 });
}

// ---- 444: Private Records option / UIPickColor pressed OK ----
{
  const { palm } = makeOs(8);
  const secL = palm._selSecLayout();
  palm.selSec = {
    sel: 1, pressed: { rect: secL.ok }, saved: palm._saveScreenCopy(),
  };
  palm._drawSelectSec();
  checkSel(palm, '444 Private Records selected option', secL.opts[1].rect);
  checkSel(palm, '444 Private Records pressed OK', secL.ok);

  const colL = palm._selColorLayout();
  palm.selColor = {
    title: 'Pick Color', mode: 'palette', sel: 5, rgb: [0, 0, 0],
    indexP: 1, rgbP: 1, pressed: { rect: colL.ok },
    saved: palm._saveScreenCopy(),
  };
  palm._drawSelectColor();
  checkSel(palm, '444 UIPickColor pressed OK', colL.ok);
}

// ---- 1bpp legacy: black fill / white text unchanged ----
{
  const { palm } = makeOs(1);
  const cb = {
    type: 1, style: 2, attr: 0, font: 0, text: 'Alarm',
    bounds: { x: 10, y: 10, w: 60, h: 12 }, state: 1, value: 1,
  };
  palm._drawControl(cb);
  check('1bpp checkbox pressed still black-filled',
    countVal(palm, 12, 12, 8, 8, 1) > 30);
  const pt = {
    type: 1, style: 3, attr: 0, font: 0, text: 'Business',
    bounds: { x: 10, y: 30, w: 70, h: 12 }, state: 1,
  };
  palm._drawControl(pt);
  check('1bpp popup trigger still black-filled',
    countVal(palm, 10, 30, 70, 12, 1) > 600);
  palm.alert = {
    type: 0, title: 'Note', lines: ['Hello'], pressed: 0,
    buttons: [{ label: 'OK', x: 20, y: 100, w: 36, h: 13 }],
    box: { x: 10, y: 80, w: 100, h: 50 }, saved: palm._saveScreenCopy(),
  };
  palm._drawAlert();
  check('1bpp alert pressed button still black-filled',
    countVal(palm, 19, 99, 38, 15, 1) > 400);
  palm.selDay = {
    by: 0, title: 'Go To Date', dispYear: 2026, dispMonth: 12,
    sel: { y: 2026, m: 12, d: 20 }, pressed: null,
    saved: palm._saveScreenCopy(),
  };
  palm._drawSelectDay();
  const L = palm._selDayLayout(), dec = L.months[11];
  check('1bpp SelectDay selected month still black-filled',
    countVal(palm, dec.x - 1, dec.y - 1, dec.w + 2, dec.h + 2, 1) > 250);
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
