'use strict';
/*
 * §4-183 pin: CtlSetUsable ($A118) changes only the usable attribute;
 * it does not itself draw or erase the control.
 *
 * Documented prototype (Palm OS SDK Reference 3003-002, Controls):
 *   void CtlSetUsable(ControlType *controlP, Boolean usable)
 * "A control that is not usable doesn't draw and doesn't respond to
 * the pen. This function doesn't usually update the control."
 * CtlShowControl / CtlHideControl are the drawing variants.
 *
 * TapStepMusic (color build) exposed Parm's immediate update: after
 * painting its own menu frame/text over four initially-unusable,
 * empty-label buttons, it calls CtlSetUsable(true) on them only to
 * make them tappable. Parm drew the empty buttons over the menu as
 * white rectangles. It likewise erased the SCORE/STAGE artwork when
 * the app called CtlSetUsable(false) on those controls. The IIIc
 * reference leaves both areas untouched.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const scratch = 0x2F0000;
const ctlPtr = 0x2E0000;
const ctl = {
  ptr: ctlPtr, type: 1, id: 1001, style: 0, text: '',
  bounds: { x: 17, y: 25, w: 45, h: 14 },
  attr: 0x4900, // standardButtonFrame (frameless buttons draw no interior, §4-184)
  hidden: false, state: 0,
};
cpu.w16(ctlPtr + 14, ctl.attr);
const form = {
  id: 1000, ptr: 0x2E1000, bounds: { x: 0, y: 0, w: 160, h: 160 },
  objects: [ctl], drawn: true, modal: false,
};
palm.forms.set(palm._formKey(form.ownerDb, form.id), form);
palm.formsByPtr.set(form.ptr, form);
palm.activeForm = form;

function callSetUsable(word) {
  cpu.a[7] = scratch;
  cpu.w32(scratch, ctlPtr);
  cpu.w16(scratch + 4, word);
  palm.traps[0xA118](palm);
}

const target = palm._screenTarget();
// App-painted artwork under the control bounds.
palm._fillRect(ctl.bounds.x, ctl.bounds.y, ctl.bounds.w, ctl.bounds.h, true);
const painted = palm._getVal(target, 30, 30);
check('artwork painted under control', painted !== 0, 'val=' + painted);

// TapStepMusic passes true as 0x01F0 (Boolean in the high byte).
callSetUsable(0x01F0);
check('CtlSetUsable(true) sets usable bit', (ctl.attr & 0x8000) !== 0,
  'attr=0x' + ctl.attr.toString(16));
check('CtlSetUsable(true) updates ControlType mirror',
  (cpu.r16(ctlPtr + 14) & 0x8000) !== 0,
  'mirror=0x' + cpu.r16(ctlPtr + 14).toString(16));
check('CtlSetUsable(true) does not draw over app artwork',
  palm._getVal(target, 30, 30) === painted,
  'val=' + palm._getVal(target, 30, 30));

// ...and false as 0x0094 / 0x00A8 for the SCORE/STAGE controls.
callSetUsable(0x0094);
check('CtlSetUsable(false) clears usable bit', (ctl.attr & 0x8000) === 0,
  'attr=0x' + ctl.attr.toString(16));
check('CtlSetUsable(false) updates ControlType mirror',
  (cpu.r16(ctlPtr + 14) & 0x8000) === 0,
  'mirror=0x' + cpu.r16(ctlPtr + 14).toString(16));
check('CtlSetUsable(false) does not erase app artwork',
  palm._getVal(target, 30, 30) === painted,
  'val=' + palm._getVal(target, 30, 30));

// The explicit show/hide variants still update the screen.
// Since ToDo 260 (§4-380) an empty-text button-family control is
// NOT interior-filled when drawn -- the artwork underneath shows
// through and only the frame is drawn -- so CtlShowControl's
// visible effect here is the frame ring 1px outside the bounds,
// with the interior artwork preserved.
const frameBefore = palm._getVal(target, 30, ctl.bounds.y - 1);
cpu.a[7] = scratch;
cpu.w32(scratch, ctlPtr);
palm.traps[0xA110](palm); // CtlShowControl
check('CtlShowControl still draws the control frame',
  frameBefore === 0 && palm._getVal(target, 30, ctl.bounds.y - 1) === painted,
  'frame=' + palm._getVal(target, 30, ctl.bounds.y - 1));
check('CtlShowControl preserves artwork inside empty control (ToDo 260)',
  palm._getVal(target, 30, 30) === painted,
  'val=' + palm._getVal(target, 30, 30));
palm._fillRect(ctl.bounds.x, ctl.bounds.y, ctl.bounds.w, ctl.bounds.h, true);
cpu.a[7] = scratch;
cpu.w32(scratch, ctlPtr);
palm.traps[0xA10F](palm); // CtlHideControl
check('CtlHideControl still erases the control',
  palm._getVal(target, 30, 30) === 0,
  'val=' + palm._getVal(target, 30, 30));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
