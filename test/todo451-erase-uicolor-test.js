'use strict';
/*
 * ToDo 451: hiding / erasing a form object must blank it with the
 * form background -- UIDialogFill (24) on a modal form. ToDo 523
 * (PocketDoan theme, reference-measured): on a normal form the
 * erase is the app back color, not the live UIFormFill entry. The erase also covers the
 * 1px frame ring outside the bounds for framed objects (the
 * ToDo 354 erase-outset rule, unified in _objectEraseOutset):
 * inline lists, push buttons, selector triggers, and buttons /
 * repeaters with a nonzero attr.frame. Frameless objects
 * (checkbox, field, table, ...) erase exactly their bounds.
 *
 * Covered paths: CtlHideControl ($A10F), CtlEraseControl
 * ($A10E), FrmHideObject ($A184), LstEraseList ($A1B2),
 * FldEraseField ($A136), TblEraseTable ($A1CB), the
 * FrmShowObject ($A185) list pre-erase, and the modal判定 of
 * the _repaintCtl / _repaintLabel scoped repaints (they used to
 * erase in the form pair 21/22 even on a modal form).
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const SP = 0x2F0000;
let ptrSeq = 0x2E0000;
function makeOs(modal, depth) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(depth || 8, (depth || 8) > 1);
  palm.drawTarget = palm._screenTarget();
  // Non-white fills: green form, blue dialog. The app's own back
  // color stays white (index 0), the setup that exposed the bug.
  palm.uiColorTable[22] = [0, 204, 0]; // UIFormFill
  palm.uiColorTable[24] = [0, 0, 204]; // UIDialogFill
  palm.foreColor = 255; palm.backColor = 0; palm.textColor = 255;
  const form = {
    id: 1000, ptr: ptrSeq += 0x1000,
    bounds: { x: 0, y: 0, w: 160, h: 160 },
    objects: [], drawn: true, modal: !!modal,
  };
  palm.forms.set('todo451-' + form.ptr, form);
  palm.formsByPtr.set(form.ptr, form);
  if (!palm.objByPtr) palm.objByPtr = new Map();
  const call = (trap, setup) => {
    cpu.a[7] = SP;
    for (let i = 0; i < 128; i++) cpu.w8(SP + i, 0);
    if (setup) setup();
    palm.traps[trap](palm);
  };
  const addObj = (o) => {
    o.ptr = ptrSeq += 0x100;
    o.form = form;
    if (o.attr === undefined) o.attr = 0x8000;
    if (o.hidden === undefined) o.hidden = false;
    form.objects.push(o);
    palm.objByPtr.set(o.ptr, o);
    return o;
  };
  // Paint a rect solid black in the app's colors (the object and
  // its surroundings as the app left them).
  const paintBlack = (x, y, w, h) => {
    palm.foreColor = 255; palm.backColor = 0; palm.textColor = 255;
    palm._fillRect(x, y, w, h, true);
  };
  const val = (x, y) => palm._getVal(palm._screenTarget(), x, y);
  const allVal = (x, y, w, h, v) => {
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + w; xx++)
        if (val(xx, yy) !== v) return false;
    return true;
  };
  return { cpu, palm, form, call, addObj, paintBlack, val, allVal };
}

// ---- CtlHideControl: framed button on a normal form ----
{
  const { palm, call, addObj, paintBlack, val, allVal } = makeOs(false);
  const fill = 0; // app back color (ToDo 523)
  check('setup: UIFormFill differs from app back',
    palm._uiIndex(22) !== fill, 'fill=' + palm._uiIndex(22));
  const btn = addObj({
    type: 1, style: 0, id: 1001, text: 'OK',
    bounds: { x: 20, y: 20, w: 40, h: 12 },
    attr: 0x8000 | 0x0100, // usable + standardButtonFrame
  });
  paintBlack(18, 18, 44, 16);
  call(0xA10F, () => palm.cpu.w32(SP, btn.ptr));
  check('CtlHideControl blanks bounds+frame ring with app back color',
    allVal(19, 19, 42, 14, fill));
  check('CtlHideControl leaves pixels beyond the frame ring',
    val(18, 18) === 255 && val(61, 33) === 255);
  check('CtlHideControl restores the app draw colors',
    palm.foreColor === 255 && palm.backColor === 0);
}

// ---- CtlEraseControl: push button on a modal form ----
{
  const { palm, call, addObj, paintBlack, allVal } = makeOs(true);
  const fill = palm._uiIndex(24);
  const btn = addObj({
    type: 1, style: 1, id: 1001, text: 'Day',
    bounds: { x: 20, y: 20, w: 30, h: 12 }, state: 1,
  });
  paintBlack(18, 18, 34, 16);
  call(0xA10E, () => palm.cpu.w32(SP, btn.ptr));
  check('CtlEraseControl on a modal form blanks with UIDialogFill',
    allVal(19, 19, 32, 14, fill));
}

// ---- CtlHideControl: checkbox has no frame ring ----
{
  const { palm, call, addObj, paintBlack, val, allVal } = makeOs(false);
  const fill = 0; // app back color (ToDo 523)
  const cb = addObj({
    type: 1, style: 2, id: 1001, text: 'Alarm',
    bounds: { x: 20, y: 20, w: 60, h: 12 },
  });
  paintBlack(18, 18, 64, 16);
  call(0xA10F, () => palm.cpu.w32(SP, cb.ptr));
  check('CtlHideControl checkbox blanks its bounds with app back color',
    allVal(20, 20, 60, 12, fill));
  check('CtlHideControl checkbox erase does not touch the ring outside',
    val(19, 19) === 255 && val(80, 32) === 255);
}

// ---- FrmHideObject: button (normal) and list (modal) ----
{
  const { palm, form, call, addObj, paintBlack, allVal } = makeOs(false);
  const fill = 0; // app back color (ToDo 523)
  const btn = addObj({
    type: 1, style: 0, id: 1001, text: 'OK',
    bounds: { x: 20, y: 20, w: 40, h: 12 }, attr: 0x8000 | 0x0100,
  });
  paintBlack(18, 18, 44, 16);
  call(0xA184, () => {
    palm.cpu.w32(SP, form.ptr); palm.cpu.w16(SP + 4, 0);
  });
  check('FrmHideObject blanks button+frame ring with app back color',
    btn.hidden === true && allVal(19, 19, 42, 14, fill));
}
{
  const { palm, form, call, addObj, paintBlack, allVal } = makeOs(true);
  const fill = palm._uiIndex(24);
  addObj({
    type: 2, id: 1002, items: ['A', 'B'],
    bounds: { x: 20, y: 20, w: 60, h: 22 },
  });
  paintBlack(18, 18, 64, 26);
  call(0xA184, () => {
    palm.cpu.w32(SP, form.ptr); palm.cpu.w16(SP + 4, 0);
  });
  check('FrmHideObject blanks list+frame ring with UIDialogFill',
    allVal(19, 19, 62, 24, fill));
}

// ---- LstEraseList / FldEraseField / TblEraseTable ----
{
  const { palm, call, addObj, paintBlack, val, allVal } = makeOs(false);
  const fill = 0; // app back color (ToDo 523)
  const lst = addObj({
    type: 2, id: 1002, items: ['A'],
    bounds: { x: 20, y: 20, w: 60, h: 22 },
  });
  paintBlack(18, 18, 64, 26);
  call(0xA1B2, () => palm.cpu.w32(SP, lst.ptr));
  check('LstEraseList blanks list+frame ring with app back color',
    allVal(19, 19, 62, 24, fill));
  check('LstEraseList leaves pixels beyond the frame ring',
    val(18, 18) === 255);
}
{
  const { palm, call, addObj, paintBlack, val, allVal } = makeOs(true);
  const fill = palm._uiIndex(24);
  const fld = addObj({
    type: 0, id: 1003, bounds: { x: 20, y: 20, w: 80, h: 22 },
  });
  paintBlack(18, 18, 84, 26);
  call(0xA136, () => palm.cpu.w32(SP, fld.ptr));
  check('FldEraseField on a modal form blanks bounds with UIDialogFill',
    allVal(20, 20, 80, 22, fill));
  check('FldEraseField does not touch the ring outside',
    val(19, 19) === 255 && val(100, 42) === 255);
}
{
  const { palm, call, addObj, paintBlack, val, allVal } = makeOs(false);
  const fill = 0; // app back color (ToDo 523)
  const tbl = addObj({
    type: 3, id: 1004, bounds: { x: 20, y: 20, w: 100, h: 44 },
  });
  paintBlack(18, 18, 104, 48);
  call(0xA1CB, () => palm.cpu.w32(SP, tbl.ptr));
  check('TblEraseTable blanks bounds with app back color',
    allVal(20, 20, 100, 44, fill));
  check('TblEraseTable does not touch the ring outside',
    val(19, 19) === 255);
}

// ---- FrmShowObject: list shown over black paint ----
{
  const { palm, form, call, addObj, paintBlack, val } = makeOs(false);
  const fill = 0; // app back color (ToDo 523)
  const lst = addObj({
    type: 2, id: 1002, items: ['A'], hidden: true,
    bounds: { x: 20, y: 20, w: 60, h: 22 },
  });
  paintBlack(18, 18, 64, 26);
  call(0xA185, () => {
    palm.cpu.w32(SP, form.ptr); palm.cpu.w16(SP + 4, 0);
  });
  // ToDo 452: a shown list paints its interior UIObjectFill (1,
  // white by default), no longer the form fill.
  check('FrmShowObject list interior is UIObjectFill',
    lst.hidden === false && val(75, 38) === palm._uiIndex(1),
    'val=' + val(75, 38) + ' fill=' + fill);
  check('FrmShowObject list frame ring is drawn',
    val(19, 19) === palm._uiIndex(0)); // ToDo 452: list frame is UIObjectFrame
}

// ---- _repaintCtl / _repaintLabel on a modal form ----
{
  const { palm, form, addObj, paintBlack, val } = makeOs(true);
  const fill = palm._uiIndex(24);
  const btn = addObj({
    type: 1, style: 0, id: 1001, text: 'OK',
    bounds: { x: 20, y: 20, w: 30, h: 12 }, attr: 0x8000 | 0x0100,
  });
  paintBlack(18, 18, 56, 16);
  // Old bounds were wider; the vacated strip must blank to the
  // dialog fill, not the form fill (21/22) or white.
  palm._repaintCtl({ object: btn, form }, { x: 20, y: 20, w: 50, h: 12 });
  check('_repaintCtl vacated strip blanks with UIDialogFill',
    val(65, 25) === fill, 'val=' + val(65, 25) + ' fill=' + fill);
}
{
  const { palm, form, addObj, paintBlack, val } = makeOs(true);
  const fill = palm._uiIndex(24);
  const lbl = addObj({
    type: 8, id: 1005, text: 'New', font: 0,
    bounds: { x: 20, y: 20, w: 80, h: 11 },
  });
  paintBlack(18, 18, 84, 15);
  palm._repaintLabel(form, lbl, 'OldLongerLabelText');
  check('_repaintLabel vacated area blanks with UIDialogFill',
    val(95, 25) === fill, 'val=' + val(95, 25) + ' fill=' + fill);
}

// ---- Default colors / 1bpp: pixel-identical to the old erase ----
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  const form = {
    id: 1000, ptr: ptrSeq += 0x1000,
    bounds: { x: 0, y: 0, w: 160, h: 160 },
    objects: [], drawn: true, modal: false,
  };
  palm.forms.set('todo451-def', form);
  palm.formsByPtr.set(form.ptr, form);
  const btn = {
    type: 1, style: 0, id: 1001, text: 'OK', ptr: ptrSeq += 0x100,
    bounds: { x: 20, y: 20, w: 40, h: 12 },
    attr: 0x8000 | 0x0100, hidden: false, form,
  };
  form.objects.push(btn);
  palm.foreColor = 255; palm.backColor = 0;
  palm._fillRect(18, 18, 44, 16, true);
  cpu.a[7] = SP; cpu.w32(SP, btn.ptr);
  palm.traps[0xA10F](palm);
  const t = palm._screenTarget();
  let white = true;
  for (let y = 19; y < 33; y++)
    for (let x = 19; x < 61; x++)
      if (palm._getVal(t, x, y) !== 0) white = false;
  check('default UI colors: hide still blanks to white (0)', white);
}
{
  const { palm, call, addObj, paintBlack, allVal } = makeOs(false, 1);
  const btn = addObj({
    type: 1, style: 0, id: 1001, text: 'OK',
    bounds: { x: 20, y: 20, w: 40, h: 12 }, attr: 0x8000 | 0x0100,
  });
  paintBlack(18, 18, 44, 16);
  call(0xA10F, () => palm.cpu.w32(SP, btn.ptr));
  check('1bpp: hide blanks bounds+frame ring to paper (0)',
    allVal(19, 19, 42, 14, 0));
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
