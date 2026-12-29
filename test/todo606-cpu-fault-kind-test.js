'use strict';
/* ToDo 606: CPU fault kinds and callback-entry quarantine.
 * Every fault kind in CPU_FAULT_POLICY is pinned from both
 * sides: a quarantined kind's entry is never re-entered (even
 * after the bytes at the entry become a valid RTS), and a
 * re-enterable kind's entry runs normally after the fault
 * (the J-DOC Reader recovery shape). Core-gap kinds
 * (unsupported op, CHK) quarantine but log as a CPU core gap
 * (os.errorLog.cpuCoreGap template, ToDo 599-16 follow-up)
 * with faultKind/coreGap on the error-log entry, so a missing
 * instruction is not hidden as app corruption. The decision
 * must come from the kind, not the message text: parmos.js
 * must not regex-match cpu.error for quarantine. */
const fs = require('fs');
const path = require('path');
const { CPU68K, CPU_FAULT_KIND, CPU_FAULT_POLICY } =
  require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

// Table completeness: every kind has a policy, no extras.
check('policy covers every fault kind exactly',
  JSON.stringify(Object.keys(CPU_FAULT_POLICY).sort()) ===
  JSON.stringify(Object.values(CPU_FAULT_KIND).sort()),
  Object.keys(CPU_FAULT_POLICY).join(','));
check('parmos.js does not regex-match cpu.error for quarantine',
  !/test\(cpu\.error\)/.test(
    fs.readFileSync(path.join(__dirname, '..', 'parmos.js'), 'utf8')));

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install();
cpu.a[7] = 0x2F0000;
let logs = 0;
const origLog = palm.logError.bind(palm);
palm.logError = (...a) => { logs++; return origLog(...a); };

let nextAddr = 0x210000;
function entry(words) {
  const addr = nextAddr; nextAddr += 0x1000;
  words.forEach((w, i) => cpu.w16(addr + i * 2, w));
  return addr;
}
// Quarantined kind: fault once, then even a valid RTS at the
// same entry is not re-entered and nothing more is logged.
function quarantinedCase(name, kind, words, setup) {
  const addr = entry(words);
  if (setup) setup();
  const before = logs;
  palm.call68k(addr, 0);
  check(name + ': fault logged once with kind ' + kind,
    logs === before + 1 && palm.lastCbError !== null &&
    palm.errorLog[palm.errorLog.length - 1].faultKind === kind,
    'logs=' + logs + ' last=' + palm.lastCbError);
  cpu.w16(addr, 0x4E75); // RTS: would succeed if re-entered
  cpu.d[0] = 0x1234;
  const r = palm.call68k(addr, 0);
  check(name + ': entry quarantined, not re-entered',
    logs === before + 1 && r === 0 && !cpu.error, 'r=' + r);
  return palm.errorLog[palm.errorLog.length - 1];
}
// Re-enterable kind: fault logged, same entry then runs.
function reenterableCase(name, kind, words, setup, fixup, want) {
  const addr = entry(words);
  if (setup) setup();
  const before = logs;
  palm.call68k(addr, 0);
  check(name + ': fault logged with kind ' + kind,
    logs === before + 1 &&
    palm.errorLog[palm.errorLog.length - 1].faultKind === kind,
    'logs=' + logs + ' last=' + palm.lastCbError);
  if (fixup) fixup();
  const r = palm.call68k(addr, 0);
  check(name + ': same entry re-entered and runs',
    r === want && logs === before + 1 && !cpu.error,
    'r=' + r + ' want=' + want);
}

quarantinedCase('illegal opcode', CPU_FAULT_KIND.ILLEGAL_OPCODE,
  [0xFFFF]);
quarantinedCase('bad EA (JMP #imm)', CPU_FAULT_KIND.BAD_EA,
  [0x4EFC, 0x0000]);
const unsup = quarantinedCase('unsupported op',
  CPU_FAULT_KIND.UNSUPPORTED_OP, [0x00C0]); // ORI sizeCode 3
check('unsupported op logged as core gap, not app corruption',
  unsup.coreGap === true &&
  unsup.detail.id === 'os.errorLog.cpuCoreGap' &&
  typeof unsup.detail.params.detail === 'string',
  JSON.stringify(unsup.detail));
quarantinedCase('immediate op to An',
  CPU_FAULT_KIND.IMMEDIATE_OP_TO_AN, [0x0008, 0x0001]); // ORI.B #1,A0
const chk = quarantinedCase('CHK not supported',
  CPU_FAULT_KIND.CHK_NOT_SUPPORTED, [0x4180]);
check('CHK logged as core gap, not app corruption',
  chk.coreGap === true &&
  chk.detail.id === 'os.errorLog.cpuCoreGap' &&
  typeof chk.detail.params.detail === 'string',
  JSON.stringify(chk.detail));

// Divide by zero: legitimate handler, recovery re-entry (J-DOC).
reenterableCase('divide by zero', CPU_FAULT_KIND.DIVIDE_BY_ZERO,
  [0x80C1, 0x4E75], // DIVU.W D1,D0; RTS
  () => { cpu.d[1] = 0; cpu.d[0] = 10; },
  () => { cpu.d[1] = 2; cpu.d[0] = 10; }, 5);

// Stack overflow guard: real handler, stack ran away; the
// entry stays callable once the stack is sane again.
const savedFloor = cpu.stackFloor;
reenterableCase('stack overflow', CPU_FAULT_KIND.STACK_OVERFLOW,
  [0x7007, 0x4E75], // MOVEQ #7,D0; RTS
  () => { cpu.stackFloor = 0x2F1000; cpu.a[7] = 0x2F0000; },
  () => { cpu.stackFloor = savedFloor; cpu.a[7] = 0x2F0000; }, 7);

// faultKind survives error-log export/import (persistence).
const exported = palm.exportErrorLog();
const palm2 = new PalmOS(new CPU68K());
palm2.importErrorLog(JSON.parse(JSON.stringify(exported)));
check('faultKind/coreGap survive error-log persistence',
  palm2.errorLog.some(e =>
    e.faultKind === CPU_FAULT_KIND.CHK_NOT_SUPPORTED &&
    e.coreGap === true));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
