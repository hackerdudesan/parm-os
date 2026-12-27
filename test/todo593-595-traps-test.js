'use strict';
/* ToDo 593-595 (2026-12-25): unimplemented traps from Dudes monkey
 * total 1,000,000 (internal 374/375).
 *   593 SerialDispatch $A367 selector in d2 (SerialMgr.h):
 *       no serial/USB/IrDA hardware -> honest no-device errors,
 *       outputs initialized.
 *   594 DlkSetLogEntry $A2AA (DLServer.h void(textP,len,append)):
 *       resident log, read back via DlkGetSyncInfo.
 *   595 EvtWakeupWithoutNilEvent $A3F2 (SysEvtMgr.h Err()):
 *       success, no nil event queued. */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { EXPECTED_TRAP_COUNT, implementedTrapCount } = require('./trap-count.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  return { cpu, palm };
}
const SP = 0x2F0000, BUF = 0x2D0000;
function call(cpu, palm, trap, setup) {
  cpu.a[7] = SP;
  for (let i = 0; i < 64; i++) cpu.w8(SP + i, 0);
  if (setup) setup();
  palm._dispatchHle(trap);
  return cpu.d[0] & 0xFFFF;
}
function writeStr(cpu, p, s) {
  for (let i = 0; i < s.length; i++) cpu.w8(p + i, s.charCodeAt(i));
  cpu.w8(p + s.length, 0);
}
function readStr(cpu, p) {
  let s = '';
  for (let i = 0; cpu.r8(p + i); i++) s += String.fromCharCode(cpu.r8(p + i));
  return s;
}
{ const { palm } = makeOs();
  check('trap count 764', EXPECTED_TRAP_COUNT === 764 &&
    implementedTrapCount(palm) === 764, EXPECTED_TRAP_COUNT);
  check('names', trapName(0xA367) === 'SerialDispatch' &&
    trapName(0xA2AA) === 'DlkSetLogEntry' &&
    trapName(0xA3F2) === 'EvtWakeupWithoutNilEvent');
}
{ const { cpu, palm } = makeOs();
  const serial = (sel, setup) => call(cpu, palm, 0xA367, () => {
    cpu.d[2] = sel; if (setup) setup();
  });
  check('593 install ok', serial(0) === 0);
  cpu.w16(BUF, 0x7777);
  check('593 open no devices', serial(1, () => {
    cpu.w32(SP, 0x75736200); cpu.w32(SP + 4, 9600); cpu.w32(SP + 8, BUF);
  }) === 0x030B && cpu.r16(BUF) === 0);
  cpu.w16(BUF, 0x7777);
  check('593 device count 0', serial(6, () => cpu.w32(SP, BUF)) === 0 &&
    cpu.r16(BUF) === 0);
  cpu.w32(BUF, 0x77777777); cpu.w16(BUF + 4, 0x7777);
  check('593 status not open, outputs init', serial(8, () => {
    cpu.w16(SP, 1); cpu.w32(SP + 2, BUF); cpu.w32(SP + 6, BUF + 4);
  }) === 0x0309 && cpu.r32(BUF) === 0 && cpu.r16(BUF + 4) === 0);
  cpu.w16(BUF, 0);
  check('593 send 0 + errP', serial(11, () => {
    cpu.w16(SP, 1); cpu.w32(SP + 2, BUF + 16); cpu.w32(SP + 6, 5);
    cpu.w32(SP + 8, BUF);
  }) === 0 && cpu.r16(BUF) === 0x0309);
  cpu.w16(BUF, 0);
  check('593 receive 0 + errP', serial(15, () => {
    cpu.w16(SP, 1); cpu.w32(SP + 2, BUF + 16); cpu.w32(SP + 6, 5);
    cpu.w32(SP + 10, 0); cpu.w32(SP + 12, BUF);
  }) === 0 && cpu.r16(BUF) === 0x0309);
  check('593 close not open', serial(3, () => cpu.w16(SP, 1)) === 0x0309);
  check('593 bad selector', serial(99) === 0x030A);
}
{ const { cpu, palm } = makeOs();
  writeStr(cpu, BUF, 'sync log');
  call(cpu, palm, 0xA2AA, () => {
    cpu.w32(SP, BUF); cpu.w16(SP + 4, -1); cpu.w8(SP + 6, 0);
  });
  check('594 log stored', palm.dlkLog === 'sync log', palm.dlkLog);
  writeStr(cpu, BUF, ' more');
  call(cpu, palm, 0xA2AA, () => {
    cpu.w32(SP, BUF); cpu.w16(SP + 4, 5); cpu.w8(SP + 6, 1);
  });
  check('594 append', palm.dlkLog === 'sync log more', palm.dlkLog);
  // read back through DlkGetSyncInfo logBuf/logLen
  cpu.w32(BUF + 0x100, 64);
  const r = call(cpu, palm, 0xA2A9, () => {
    cpu.w32(SP + 16, BUF + 0x200); cpu.w32(SP + 20, BUF + 0x100);
  });
  check('594 getSyncInfo log', r === 0x0E03 &&
    readStr(cpu, BUF + 0x200) === 'sync log more' &&
    cpu.r32(BUF + 0x100) === 13, readStr(cpu, BUF + 0x200));
  writeStr(cpu, BUF, 'fresh');
  call(cpu, palm, 0xA2AA, () => {
    cpu.w32(SP, BUF); cpu.w16(SP + 4, -1); cpu.w8(SP + 6, 0);
  });
  check('594 replace', palm.dlkLog === 'fresh');
}
{ const { cpu, palm } = makeOs();
  const before = palm.eventQueue ? palm.eventQueue.length : 0;
  check('595 wakeup ok', call(cpu, palm, 0xA3F2) === 0);
  check('595 no nil queued',
    (palm.eventQueue ? palm.eventQueue.length : 0) === before);
  check('595 contrast EvtWakeup queues nil',
    call(cpu, palm, 0xA12F) === 0 &&
    palm.eventQueue.length === before + 1);
}
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
