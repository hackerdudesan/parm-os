'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* ToDo 501: WinValidateHandle ($A326), detected unimplemented
 * in the internal 345 monkey run (PaCo, 19 calls).
 * Documented prototype (Palm OS SDK 3.5, Window.h):
 *   Boolean WinValidateHandle(WinHandle winHandle)
 *     SYS_TRAP(sysTrapWinValidateHandle)  // 0xA326
 * Window.h defines ECWinValidateHandle(winHandle) as this call
 * in error-check builds and as nothing otherwise: it validates
 * that the handle is a window the Window Manager knows, for
 * assertion-style checking. Parm therefore answers true for
 * every window it manages (screen window, form windows,
 * offscreen windows in the windows table) and false for NULL
 * and unknown pointers. */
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
function call(cpu, palm, handle) {
  cpu.a[7] = SP;
  cpu.w32(SP, handle);
  if (typeof palm.traps[0xA326] !== 'function') return null;
  palm.traps[0xA326](palm);
  return cpu.d[0] & 0xFFFF;
}
{
  const { palm } = makeOs();
  check('WinValidateHandle trap handler exists',
    typeof palm.traps[0xA326] === 'function');
  check('implemented trap count matches source definitions',
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);
}
{
  const { cpu, palm } = makeOs();
  const screen = palm._screenWindow();
  check('screen window is valid', call(cpu, palm, screen) === 1, screen.toString(16));
  palm.windows.set(0x2E0000, { bmpP: 0, bits: 0, w: 10, h: 10, rowBytes: 2, screen: false });
  check('offscreen window is valid', call(cpu, palm, 0x2E0000) === 1);
  palm.formsByPtr.set(0x2E1000, { ptr: 0x2E1000 });
  check('form window is valid', call(cpu, palm, 0x2E1000) === 1);
  check('NULL is invalid', call(cpu, palm, 0) === 0);
  check('unknown pointer is invalid', call(cpu, palm, 0x2E2000) === 0);
  check('draw window handle validates',
    call(cpu, palm, palm.drawWinPtr || screen) === 1);
}
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
