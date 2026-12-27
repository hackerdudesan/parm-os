'use strict';
/*
 * §4-169 pins: UIColorPushTable ($A3A7) / UIColorPopTable ($A3A8)
 * and CtlEraseControl ($A10E) — direct trap calls, in the style of
 * traps-39-test.js.
 *
 * Documented prototypes (verified before implementation):
 *   Err  UIColorPushTable(void)   -- UIColor.h; CoreTraps.h
 *        sysTrapUIColorPushTable = 0xA3A7 (public trap tables: 935)
 *   Err  UIColorPopTable(void)    -- UIColor.h; sysTrapUIColorPopTable
 *        = 0xA3A8 (936). Push saves the whole current UI color table;
 *        Pop restores the most recently pushed one.
 *   void CtlEraseControl(ControlType *controlP)  -- Control.h /
 *        Palm OS Programmer's API Reference, Controls chapter:
 *        "Erase a usable and visible control object and its frame
 *        from the screen. This function sets the visible attribute
 *        to false. If 3.5 New Feature Set is present, it also sets
 *        the drawnAsSelected attribute to false." CtlHideControl is
 *        documented as "the same as CtlEraseControl() except that it
 *        also sets usable to false" — so Erase must NOT clear the
 *        usable bit (contrast §4-147's CtlHideControl lesson).
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const scratch = 0x2F0000;
function call(trap, setup) {
  cpu.a[7] = scratch;
  for (let i = 0; i < 128; i++) cpu.w8(scratch + i, 0);
  if (setup) setup();
  palm.traps[trap](palm);
  return cpu.d[0] & 0xFFFF;
}
function setEntry(which, r, g, b) {
  const rgbP = scratch + 0x100;
  cpu.w8(rgbP, 0); cpu.w8(rgbP + 1, r); cpu.w8(rgbP + 2, g); cpu.w8(rgbP + 3, b);
  call(0xA3A6, () => { cpu.w8(scratch, which); cpu.w32(scratch + 2, rgbP); });
}
function getEntry(which) {
  const rgbP = scratch + 0x100;
  call(0xA3A5, () => { cpu.w8(scratch, which); cpu.w32(scratch + 2, rgbP); });
  return [cpu.r8(rgbP + 1), cpu.r8(rgbP + 2), cpu.r8(rgbP + 3)];
}

// ---------- trap registration / names ----------
check('UIColorPushTable registered as $A3A7', typeof palm.traps[0xA3A7] === 'function');
check('UIColorPopTable registered as $A3A8', typeof palm.traps[0xA3A8] === 'function');
check('CtlEraseControl registered as $A10E', typeof palm.traps[0xA10E] === 'function');
check('trap names resolve', trapName(0xA3A7) === 'UIColorPushTable' && trapName(0xA3A8) === 'UIColorPopTable' && trapName(0xA10E) === 'CtlEraseControl',
  [trapName(0xA3A7), trapName(0xA3A8), trapName(0xA10E)].join('/'));

// ---------- UIColorPushTable / UIColorPopTable ----------
{
  setEntry(2, 10, 20, 30);
  check('UIColorSetTableEntry baseline', JSON.stringify(getEntry(2)) === '[10,20,30]', JSON.stringify(getEntry(2)));
  const e1 = call(0xA3A7);
  check('UIColorPushTable returns errNone', e1 === 0, 'got ' + e1);
  setEntry(2, 200, 100, 50);
  check('entry changed after push', JSON.stringify(getEntry(2)) === '[200,100,50]');
  const e2 = call(0xA3A8);
  check('UIColorPopTable returns errNone', e2 === 0, 'got ' + e2);
  check('pop restores the pushed table', JSON.stringify(getEntry(2)) === '[10,20,30]', JSON.stringify(getEntry(2)));

  // Nested pushes restore in LIFO order.
  call(0xA3A7); setEntry(2, 1, 2, 3);
  call(0xA3A7); setEntry(2, 4, 5, 6);
  call(0xA3A8);
  check('nested pop restores inner save first', JSON.stringify(getEntry(2)) === '[1,2,3]', JSON.stringify(getEntry(2)));
  call(0xA3A8);
  check('nested pop restores outer save second', JSON.stringify(getEntry(2)) === '[10,20,30]', JSON.stringify(getEntry(2)));

  // Pop on an empty stack: no crash, table untouched, errNone.
  const e3 = call(0xA3A8);
  check('pop on empty stack is a harmless errNone', e3 === 0 && JSON.stringify(getEntry(2)) === '[10,20,30]');
  check('no unimplemented traps logged', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
}

// ---------- CtlEraseControl ----------
{
  const ctlPtr = 0x2E0000;
  const ctl = {
    ptr: ctlPtr, type: 1, id: 1000, style: 0, text: 'OK',
    bounds: { x: 20, y: 20, w: 40, h: 12 },
    attr: 0x8000 | 0x4000 | 0x2000, hidden: false, state: 1,
  };
  cpu.w16(ctlPtr + 14, ctl.attr);
  const form = { id: 1000, ptr: 0x2E1000, bounds: { x: 0, y: 0, w: 160, h: 160 }, objects: [ctl], drawn: true, modal: false };
  palm.forms.set(palm._formKey(form.ownerDb, 1000), form);
  palm.formsByPtr.set(form.ptr, form);

  const t = palm._screenTarget();
  palm._fillRect(20, 20, 40, 12, true);
  check('control area painted before erase', palm._getVal(t, 25, 25) !== 0, 'val=' + palm._getVal(t, 25, 25));

  call(0xA10E, () => cpu.w32(scratch, ctlPtr));
  check('erase sets the control invisible (hidden)', ctl.hidden === true);
  check('erase clears the drawn/selected state', ctl.state === 0);
  check('erase does NOT clear the usable bit (vs CtlHideControl)', (ctl.attr & 0x8000) !== 0, 'attr=0x' + ctl.attr.toString(16));
  // ToDo 451: the erase blanks with UIFormFill (22), not the app
  // back color; at the default table that is still white (0).
  check('erase removes the control pixels from the screen', palm._getVal(t, 25, 25) === palm._uiIndex(22), 'val=' + palm._getVal(t, 25, 25));

  // Erasing again (already invisible) is a no-op, and a NULL pointer
  // is tolerated.
  call(0xA10E, () => cpu.w32(scratch, ctlPtr));
  call(0xA10E, () => cpu.w32(scratch, 0));
  check('repeated / NULL erase does not throw', true);

  // CtlDrawControl redraws an erased-but-usable control and marks
  // it visible again (ToDo 537, Moon Phase); CtlShowControl also
  // shows it (and keeps it usable).
  call(0xA10D, () => cpu.w32(scratch, ctlPtr));
  check('CtlDrawControl redraws an erased control', ctl.hidden === false &&
    palm._getVal(t, 35, 22) !== palm._uiIndex(22)); // label ink repainted
  call(0xA110, () => cpu.w32(scratch, ctlPtr));
  check('CtlShowControl shows the control again', ctl.hidden === false && (ctl.attr & 0x8000) !== 0);
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
