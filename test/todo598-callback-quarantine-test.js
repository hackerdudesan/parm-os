'use strict';
/* ToDo 598: corrupted callback entry quarantine.
 * internal 377/378 monkey: same first entry at input 168,061
 * (DALauncher->Date2), then 764 callback errors + 9 CPU faults.
 * A dead entry must be reported/faulted once per (owner, entry),
 * then return unhandled silently; a stale notify registration
 * whose database is gone must not be called directly into the
 * foreground app's code area. */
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
palm.install();
cpu.a[7] = 0x2F0000;
let logs = 0;
const origLog = palm.logError.bind(palm);
palm.logError = (...a) => { logs++; return origLog(...a); };
// Wild entry: first call logs, repeats are silent.
check('wild entry first returns 0', palm.call68k(0x20F0004B, 0) === 0 && logs === 1, 'logs=' + logs);
check('wild entry repeat silent', palm.call68k(0x20F0004B, 0) === 0 && logs === 1, 'logs=' + logs);
check('wild entry Args repeat silent', palm.call68kArgs(0x20F0004B, []) === 0 && logs === 1, 'logs=' + logs);
// Faulting plausible entry (illegal opcode in heap): faults once,
// then quarantined.
cpu.w16(0x210000, 0xFFFF);
const r1 = palm.call68k(0x210000, 0);
check('faulting entry reported once', logs === 2, 'logs=' + logs + ' r=' + r1);
cpu.w16(0x210000, 0x4E75); // RTS: would succeed if re-entered
const r2 = palm.call68k(0x210000, 0);
check('faulting entry not re-entered', logs === 2 && !cpu.error, 'logs=' + logs);
// Arithmetic fault in a legitimate handler: NOT quarantined.
// DIVU.W D1,D0 with D1=0 faults divide-by-zero; the same entry
// must run again afterwards (J-DOC menu recovery).
cpu.w16(0x220000, 0x80C1); // DIVU.W D1,D0
cpu.w16(0x220002, 0x4E75); // RTS
cpu.d[1] = 0;
palm.call68k(0x220000, 0);
check('divide fault reported', logs === 3, 'logs=' + logs);
cpu.d[1] = 2; cpu.d[0] = 10;
const rd = palm.call68k(0x220000, 0);
check('handler re-entered after divide fault', rd === 5 && logs === 3,
  'r=' + rd + ' logs=' + logs);
// Owner scoping: same address under another owner is not quarantined.
palm.appDb = { name: 'Other', type: 'appl', creator: 'Othr' };
check('other owner not quarantined', palm._cbQuarantined(0x20F0004B) === false);
palm.appDb = null;
// Stale notify registration: dbID names a missing database.
const np = 0x220000;
cpu.w32(np, 0x12345678); // notify type
palm.notifyRegs = [{ cardNo: 0, dbID: 0xDEAD, type: 0x12345678, cb: 0x210000, prio: 0, userData: 0 }];
palm._notifyBroadcastParam(np);
check('stale notify registration dropped, not called',
  palm.notifyRegs.length === 0 && logs === 3, 'regs=' + palm.notifyRegs.length + ' logs=' + logs);
console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
