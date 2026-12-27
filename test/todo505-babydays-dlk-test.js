'use strict';
/* ToDo 505: BabyDays CPU faults on launch in multi-app monkey
 * runs (PC=0xA2FF0004 / 0xA30EFF46, trap words as address).
 * Cause: at startup BabyDays allocates a 41-byte heap buffer,
 * calls DlkGetSyncInfo(NULL,NULL,NULL,buf,NULL,NULL), ignores
 * the error, and StrToLower-copies buf into a 42-byte stack
 * buffer. Parm's DlkGetSyncInfo returned dlkErrNoSession
 * without touching buf, so when the heap chunk was reused
 * (e.g. after CryptoPad) buf held old data with no NUL and
 * the copy overran the stack buffer, overwriting the return
 * address. Fix: DlkGetSyncInfo initializes its outputs
 * (empty user name / log, zero dates/state/length) even when
 * there is no sync session, as a device with no HotSync user
 * name set would present. */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  if (!cond) { console.log('FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); fails++; }
}
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install();
const SP = 0x2F0000, BUF = 0x2D0000;
for (let i = 0; i < 64; i++) cpu.w8(BUF + i, 0x41); // poisoned heap
cpu.w32(0x2D1000, 0xFFFFFFFF); cpu.w32(0x2D1004, 0xFFFFFFFF);
cpu.w16(0x2D1008, 0xFFFF); cpu.w32(0x2D100C, 0xFFFFFFFF);
cpu.a[7] = SP;
cpu.w32(SP, 0x2D1000); cpu.w32(SP + 4, 0x2D1004);
cpu.w32(SP + 8, 0x2D1008); cpu.w32(SP + 12, BUF);
cpu.w32(SP + 16, BUF + 32); cpu.w32(SP + 20, 0x2D100C);
palm.traps[0xA2A9](palm);
check('name buffer NUL-terminated empty', cpu.r8(BUF) === 0, cpu.r8(BUF));
check('log buffer NUL-terminated empty', cpu.r8(BUF + 32) === 0, cpu.r8(BUF + 32));
check('succSyncDate zeroed', cpu.r32(0x2D1000) === 0, cpu.r32(0x2D1000));
check('lastSyncDate zeroed', cpu.r32(0x2D1004) === 0, cpu.r32(0x2D1004));
check('syncState zeroed', cpu.r16(0x2D1008) === 0, cpu.r16(0x2D1008));
check('logLen zeroed', cpu.r32(0x2D100C) === 0, cpu.r32(0x2D100C));
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
