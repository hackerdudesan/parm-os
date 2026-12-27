'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* ToDo 502: SysReserved2 / ExpansionDispatch ($A347), detected
 * unimplemented in the internal 345 monkey run (SiEd called it
 * 5,921,079 times).
 * SDK 3.5 CoreTraps.h:
 *   #define sysTrapSysReserved2 0xA347
 *     // "Reserved" trap in Palm OS 3.0 and later trap table
 * SDK 5r4 renamed the slot sysTrapExpansionDispatch ("Reserved
 * for ExpansionMgr (was sysTrapSysReserved2)"): on OS 4+ the
 * Expansion Manager selector dispatch rides this trap. Parm is
 * Palm OS 3.5, where the slot is reserved and has no documented
 * function; there is no expansion-slot hardware to dispatch to.
 * SiEd (an editor with expansion-card support) calls it in a
 * hot loop, evidently polling; as an unimplemented trap each
 * call logged an error. The handler is therefore a quiet no-op
 * returning 0 -- the value the unimplemented path already left
 * in D0, under which SiEd ran -- so the app sees no error and
 * no state changes. */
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
  return { cpu, palm };
}
{
  const { cpu, palm } = makeOs();
  check('SysReserved2 trap handler exists',
    typeof palm.traps[0xA347] === 'function');
  check('implemented trap count matches source definitions',
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);
  if (typeof palm.traps[0xA347] === 'function') {
    for (const sel of [0, 1, 0xFFFF]) {
      cpu.a[7] = SP;
      cpu.w16(SP, sel); cpu.w32(SP + 2, 0x2D0000);
      cpu.d[0] = 0xDEADBEEF;
      palm.traps[0xA347](palm);
      check('selector ' + sel + ' returns 0 quietly',
        (cpu.d[0] >>> 0) === 0, (cpu.d[0] >>> 0).toString(16));
    }
    check('no error logged', palm.errorLog.length === 0,
      palm.errorLog.length);
  }
}
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
