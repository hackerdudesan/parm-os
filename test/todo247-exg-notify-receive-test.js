'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 247: $A400 ExgNotifyReceive was unimplemented;
 * PipeFrenzy called it 3 times in the focus-32 monkey run
 * (§4-345, internal 265, 91,564 inputs).
 *
 * Documented prototype (SDK 5r4 ExgMgr.h, 4.0 New Feature
 * Set; CoreTraps.h 5r4 numbers it sysTrapExgNotifyReceive
 * 0xA400 -- the 3.5 form ExgNotifyReceive(socketP) was
 * $A310, renamed ExgNotifyReceiveV35):
 *   Err ExgNotifyReceive(ExgSocketType *socketP,
 *     UInt16 flags)
 * On a real unit the Exchange Manager notifies the target
 * application that data has been received (launching it
 * with sysAppLaunchCmdExgReceive, or queueing a goto).
 *
 * User instruction (2026-12-17): implement it as a dummy.
 * Parm has no exchange transport (no IrDA/Bluetooth) and
 * no incoming-data path, so there is never a received
 * socket to notify about and no target launch to perform.
 * The dummy is a no-op returning errNone so callers do not
 * treat the absence of a transport as an error; it does
 * not dereference socketP or read flags, so even a wild
 * call (garbage/NULL socket) cannot fault here.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp, APP_BASE } = require('../prcloader.js');
const { assembleWithSymbols } = require('../asm68k.js');
const { wrapPrc } = require('../testapp/make-prc.js');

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
check('ExgNotifyReceive trap is implemented and named',
  typeof palm.traps[0xA400] === 'function' &&
  trapName(0xA400) === 'ExgNotifyReceive',
  trapName(0xA400));
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);

// Direct calls: socketP/flags are ignored (never
// dereferenced), so NULL and garbage sockets both succeed.
const SOCK = 0x9000;
for (let i = 0; i < 0x80; i++) cpu.w8(SOCK + i, 0xA5);
function call(socketP, flags) {
  cpu.w32(SP, socketP);
  cpu.w16(SP + 4, flags);
  cpu.d[0] = 0xDEAD;
  palm.traps[0xA400](palm);
  return cpu.d[0] & 0xFFFF;
}
check('socket + flags 0 returns errNone', call(SOCK, 0) === 0);
check('socket bytes untouched',
  cpu.r8(SOCK) === 0xA5 && cpu.r8(SOCK + 0x7F) === 0xA5);
check('NULL socket returns errNone', call(0, 0) === 0);
check('garbage socket + flags returns errNone',
  call(0xDEADBEEF, 0xFFFF) === 0);
check('repeatable', call(SOCK, 1) === 0 && call(SOCK, 1) === 0);

// The dummy must not disturb the existing loopback Exg
// path: ExgPut/ExgSend/ExgReceive still round-trip.
const BUF = 0x9100, OUT = 0x9200, ERRP = 0x9300;
palm.writeStr(BUF, 'hello');
cpu.w32(SP, SOCK);
palm.traps[0xA309](palm); // ExgPut
check('ExgPut still errNone', (cpu.d[0] & 0xFFFF) === 0);
cpu.w32(SP, SOCK); cpu.w32(SP + 4, BUF);
cpu.w32(SP + 8, 6); cpu.w32(SP + 12, ERRP);
palm.traps[0xA30D](palm); // ExgSend
check('ExgSend still sends 6', (cpu.d[0] >>> 0) === 6);
call(SOCK, 0); // notify in the middle: no effect
cpu.w32(SP, SOCK); cpu.w32(SP + 4, OUT);
cpu.w32(SP + 8, 6); cpu.w32(SP + 12, ERRP);
palm.traps[0xA30E](palm); // ExgReceive
check('ExgReceive still receives 6', (cpu.d[0] >>> 0) === 6);
check('loopback bytes intact', palm.readStr(OUT) === 'hello',
  palm.readStr(OUT));

// Guest code path: call the trap with a socket pointer
// and flags, then with NULL; both must return errNone
// with no unimplemented-trap log entry.
const src = `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        move.w  #1, -(sp)
        pea     $51000
        sys     #$400
        addq.l  #6, sp
        move.w  d0, $52000
        clr.w   -(sp)
        clr.l   -(sp)
        sys     #$400
        addq.l  #6, sp
        move.w  d0, $52002
        moveq   #0, d0
        rts
`;
const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('ExgNotifyTest', 'EXNT', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);
const cpu2 = new CPU68K();
const palm2 = new PalmOS(cpu2);
launchApp(cpu2, palm2, prcBytes);
let steps = 0;
while (!cpu2.halted && !palm2.appExited && steps < 2000000) { cpu2.step(); steps++; }
check('guest call returns errNone', cpu2.r16(0x52000) === 0,
  'd0=' + cpu2.r16(0x52000));
check('guest NULL call returns errNone', cpu2.r16(0x52002) === 0,
  'd0=' + cpu2.r16(0x52002));
check('no CPU error', !cpu2.error, cpu2.error || '');
check('no unimplemented traps logged', palm2.trapLog.length === 0,
  JSON.stringify(palm2.trapLog));
check('trap counted as implemented call',
  (palm2.callCounts.get(0xA400) || 0) === 2,
  'calls=' + (palm2.callCounts.get(0xA400) || 0));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAIL');
process.exit(fails === 0 ? 0 : 1);
