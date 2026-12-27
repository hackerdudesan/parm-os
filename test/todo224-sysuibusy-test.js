'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 224: $A325 SysUIBusy was unimplemented; FindHack's
 * expanded Find search surfaced it (internal 249, §4-319).
 *
 * Documented prototype (SystemMgr.h):
 *   UInt16 SysUIBusy(Boolean set, Boolean value)
 * The UI-busy state is a nesting count: with set true,
 * value true raises it and value false lowers it (never
 * below zero); with set false the call only reads it.
 * The return is the count after any adjustment.
 * Boolean arguments arrive in the HIGH byte of their word
 * slots (CodeWarrior) or as a full word (gcc -mshort);
 * both forms must work.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const SP = 0x8000;
cpu.a[7] = SP;
check('SysUIBusy trap is implemented',
  typeof palm.traps[0xA325] === 'function');
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);

// CodeWarrior form: Boolean in the high byte of the word slot.
const busyCW = (set, value) => {
  cpu.w16(SP, set ? 0x0100 : 0);
  cpu.w16(SP + 2, value ? 0x0100 : 0);
  palm.traps[0xA325](palm);
  return cpu.d[0] & 0xFFFF;
};
// gcc -mshort form: Boolean as a full word.
const busyGcc = (set, value) => {
  cpu.w16(SP, set ? 1 : 0);
  cpu.w16(SP + 2, value ? 1 : 0);
  palm.traps[0xA325](palm);
  return cpu.d[0] & 0xFFFF;
};

check('initial count reads 0', busyCW(false, false) === 0);
check('read with value true does not raise', busyCW(false, true) === 0);
check('raise returns 1', busyCW(true, true) === 1);
check('nested raise returns 2', busyGcc(true, true) === 2);
check('read returns current count', busyCW(false, false) === 2);
check('lower returns 1', busyCW(true, false) === 1);
check('lower returns 0', busyGcc(true, false) === 0);
check('lower at zero stays 0', busyCW(true, false) === 0);

// Resident state: the count carries across an app switch
// through the system resident bundle.
busyCW(true, true);
busyCW(true, true);
const exported = palm.exportSystemResidentState();
check('export carries uiBusyCount 2', exported.uiBusyCount === 2);
const cpu2 = new CPU68K();
const palm2 = new PalmOS(cpu2);
palm2.importSystemResidentState(exported);
cpu2.a[7] = SP;
cpu2.w16(SP, 0); cpu2.w16(SP + 2, 0);
palm2.traps[0xA325](palm2);
check('imported count reads 2', (cpu2.d[0] & 0xFFFF) === 2);

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAIL');
process.exit(fails === 0 ? 0 : 1);
