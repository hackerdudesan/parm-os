'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 180: unimplemented traps reported 2026-12-09 --
 *   Fun2 (KG42) $A12D x4, McFile (McFL) $A3D7 x2,
 *   Rally 1000 (Rall) $A3D7 x77.
 * Identified in SDK CoreTraps.h: $A12D EvtEnqueueKey,
 * $A3D7 MenuAddItem. Official prototypes (Palm OS SDK
 * Reference, Document 3003-002):
 *   Err EvtEnqueueKey (WChar ascii, UInt16 keycode,
 *     UInt16 modifiers)
 *   Err MenuAddItem (UInt16 positionId, UInt16 id, Char cmd,
 *     const Char *textP)
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
check('trap $A12D is named EvtEnqueueKey', trapName(0xA12D) === 'EvtEnqueueKey', trapName(0xA12D));
check('trap $A3D7 is named MenuAddItem', trapName(0xA3D7) === 'MenuAddItem', trapName(0xA3D7));

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
check('both traps registered',
  typeof palm.traps[0xA12D] === 'function' && typeof palm.traps[0xA3D7] === 'function');
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
  'count=' + Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);

const MEMO = fs.readFileSync(__dirname + '/../bundleApp/MemoPad.prc');
const SYS = fs.readFileSync(__dirname + '/../bundleApp/System.prc');
launchApp(cpu, palm, MEMO, { systemBytes: SYS, installedApps: [MEMO] });
for (let i = 0; i < 8000000 && !cpu.halted && !palm.appExited; i++) cpu.step();
check('Memo Pad boots', !!palm.activeForm && !cpu.error, String(cpu.error || ''));

const SP = 0x80000;
function callTrap(num, setup) {
  cpu.a[7] = SP;
  for (let i = 0; i < 32; i++) cpu.w8(SP + i, 0);
  setup(SP);
  palm.traps[num](palm);
  return cpu.d[0] & 0xFFFF;
}

// EvtEnqueueKey('A', 0x1234, 0x0008) queues a keyDown with all fields.
const before = palm.eventQueue.length;
let err = callTrap(0xA12D, (sp) => {
  cpu.w16(sp, 0x41); cpu.w16(sp + 2, 0x1234); cpu.w16(sp + 4, 0x0008);
});
check('EvtEnqueueKey returns 0', err === 0, 'err=' + err);
const ev = palm.eventQueue[palm.eventQueue.length - 1];
const u16 = (b, o) => (b[o] << 8) | b[o + 1];
check('keyDown queued with chr/keyCode/modifiers',
  palm.eventQueue.length === before + 1 && u16(ev, 0) === 4 &&
  u16(ev, 8) === 0x41 && u16(ev, 10) === 0x1234 && u16(ev, 12) === 0x0008,
  JSON.stringify([...ev.slice(0, 14)]));

// MenuAddItem against Memo Pad's active menu.
const cm = palm._currentMenu();
check('active menu exists', !!cm && !!cm.bar);
const pd = cm.bar.pulldowns.find(p => p.items.length > 0);
const firstId = pd.items[0].id;
const TEXT = 0x81000;
palm.writeStr(TEXT, 'Added Item\tZ');
err = callTrap(0xA3D7, (sp) => {
  cpu.w16(sp, firstId); cpu.w16(sp + 2, 9999);
  cpu.w8(sp + 4, 0x5A); cpu.w32(sp + 6, TEXT);
});
check('MenuAddItem returns 0', err === 0, 'err=0x' + err.toString(16));
check('item inserted after positionId with cmd and text',
  pd.items[1] && pd.items[1].id === 9999 && pd.items[1].cmd === 0x5A &&
  pd.items[1].text === 'Added Item', JSON.stringify(pd.items[1]));
err = callTrap(0xA3D7, (sp) => {
  cpu.w16(sp, firstId); cpu.w16(sp + 2, 9999);
  cpu.w8(sp + 4, 0); cpu.w32(sp + 6, TEXT);
});
check('duplicate id returns menuErrSameId', err === 0x2602, 'err=0x' + err.toString(16));
err = callTrap(0xA3D7, (sp) => {
  cpu.w16(sp, 8888); cpu.w16(sp + 2, 9998);
  cpu.w8(sp + 4, 0); cpu.w32(sp + 6, TEXT);
});
check('unknown positionId returns menuErrNotFound', err === 0x2603, 'err=0x' + err.toString(16));
err = callTrap(0xA3D7, (sp) => {
  cpu.w16(sp, firstId); cpu.w16(sp + 2, 9997);
  cpu.w8(sp + 4, 0); cpu.w32(sp + 6, 0);
});
check('NULL textP returns menuErrNoMenu', err === 0x2601, 'err=0x' + err.toString(16));

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
