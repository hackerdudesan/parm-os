'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* ToDo 511: FrmValidatePtr ($A327), detected unimplemented in
 * the 2026-12-23 rotation-40 probe (LexSpell, 45 calls in 300
 * inputs; 105 in a 1,000-input smoke).
 * Trap number from Palm OS SDK 3.5 CoreTraps.h:
 *   #define sysTrapFrmValidatePtr 0xA327
 * It is the Form Manager counterpart of WinValidateHandle
 * ($A326, ToDo 501): Boolean FrmValidatePtr(FormType *formP)
 * validates that the pointer is a form the Form Manager knows,
 * for error-check builds. Parm answers true for form pointers
 * it manages (formsByPtr) and false for NULL / unknown. */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SP = 0x2F0000;
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  return { cpu, palm };
}
function call(cpu, palm, ptr) {
  cpu.a[7] = SP;
  cpu.w32(SP, ptr);
  if (typeof palm.traps[0xA327] !== 'function') return null;
  palm.traps[0xA327](palm);
  return cpu.d[0] & 0xFFFF;
}
{
  const { palm } = makeOs();
  check('FrmValidatePtr trap handler exists',
    typeof palm.traps[0xA327] === 'function');
  check('implemented trap count matches source definitions',
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);
}
{
  const { cpu, palm } = makeOs();
  palm.formsByPtr.set(0x2E1000, { ptr: 0x2E1000 });
  check('known form pointer is valid', call(cpu, palm, 0x2E1000) === 1);
  check('NULL is invalid', call(cpu, palm, 0) === 0);
  check('unknown pointer is invalid', call(cpu, palm, 0x2E2000) === 0);
  check('screen window is not a form', call(cpu, palm, palm._screenWindow()) === 0);
}
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
