'use strict';
/*
 * §4-201 (ToDo 133): SysSetTrapAddress full implementation --
 * guest patch execution and chaining to the saved original.
 *
 * Documented prototypes (Palm OS SDK Reference, Document Number
 * 3003-002, System Manager pp.763-764; SDK 3.5 SystemMgr.h /
 * CoreTraps.h):
 *   Err   SysSetTrapAddress(UInt16 trapNum, void *procP)  $A092
 *   void *SysGetTrapAddress(UInt16 trapNum)               $A093
 * Save the original via SysGetTrapAddress, install the patch,
 * restore the original before exit; a trap number past the table
 * is sysErrParamErr (0x0502, pinned in unimplemented-traps-131).
 *
 * A synthetic guest app pins, through the general OS path only:
 *   - install -> patch body runs (counter, A5 seen unchanged),
 *     chains via JSR to the saved synthetic original, HLE runs,
 *     return value reaches the caller;
 *   - reentrancy: the patch calls the patched trap once nested;
 *   - tail-JMP chaining (StrLen patch);
 *   - patching SysGetTrapAddress and SysSetTrapAddress themselves
 *     (the latter chains to its own original to install/restore);
 *   - patching an unimplemented trap ($A019 MemPtrCardNo): patch
 *     result first, then a chaining patch whose saved original is
 *     SysUnimplemented's synthetic address (logs $A08A, returns 0);
 *   - restore -> plain HLE again, counter frozen; direct JSR to the
 *     saved synthetic original also runs the HLE handler.
 * A second, JS-side section pins modal chaining: a fake modal trap
 * suspends by rewinding onto its A-line word (the FrmAlert model);
 * chained through a patch, the patch body runs exactly once and
 * the modal result returns through it. A fresh PalmOS instance
 * (reset relaunch, no ResidentState) starts with no patches;
 * residency across app switches is pinned by
 * todo218-219-223-test.js (ToDo 218).
 */
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp, APP_BASE } = require(path.join(BASE, 'prcloader.js'));
const { assembleWithSymbols } = require(path.join(BASE, 'asm68k.js'));
const { wrapPrc } = require(path.join(BASE, 'testapp/make-prc.js'));

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
const SYNTH = (n) => 0x10000000 + (n - 0xA000) * 4;

// Results at $52000 (longs):
//  04 orig StrCopy   08 orig StrLen    0C orig GetTrapAddr  10 orig SetTrapAddr
//  14 orig $A019     18 Get while patched  1C Get after restore
//  20 Set-patch count  24 StrLen result  28 unimpl patch result
//  2C unimpl chain result  30 StrCopy return  34 copy counter snapshot
//  38 copy counter at end  3C A5 seen by patch  40 StrLen patch count
//  44 StrCopy patch counter (live)
const src = `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        ; save originals (documented pattern)
        move.w  #$A0C5, -(sp)
        sys     #$93
        addq.l  #2, sp
        move.l  d0, $52004
        move.w  #$A0C7, -(sp)
        sys     #$93
        addq.l  #2, sp
        move.l  d0, $52008
        move.w  #$A093, -(sp)
        sys     #$93
        addq.l  #2, sp
        move.l  d0, $5200C
        move.w  #$A092, -(sp)
        sys     #$93
        addq.l  #2, sp
        move.l  d0, $52010
        move.w  #$A019, -(sp)
        sys     #$93
        addq.l  #2, sp
        move.l  d0, $52014
        ; install StrCopy patch, call it with a marked A5
        pea     patch_copy
        move.w  #$A0C5, -(sp)
        sys     #$92
        lea     6(sp), sp
        movea.l #$12345678, a5
        pea     src1
        pea     $53000
        sys     #$C5
        lea     8(sp), sp
        move.l  d0, $52030
        move.l  $52044, $52034
        ; restore StrCopy, call again (patch must not run)
        move.l  $52004, -(sp)
        move.w  #$A0C5, -(sp)
        sys     #$92
        lea     6(sp), sp
        pea     src1
        pea     $53200
        sys     #$C5
        lea     8(sp), sp
        ; direct JSR to the saved synthetic original
        pea     src2
        pea     $53300
        movea.l $52004, a0
        jsr     (a0)
        lea     8(sp), sp
        move.l  $52044, $52038
        ; patch SysGetTrapAddress itself
        pea     patch_get
        move.w  #$A093, -(sp)
        sys     #$92
        lea     6(sp), sp
        move.w  #$A0C5, -(sp)
        sys     #$93
        addq.l  #2, sp
        move.l  d0, $52018
        move.l  $5200C, -(sp)
        move.w  #$A093, -(sp)
        sys     #$92
        lea     6(sp), sp
        move.w  #$A0C5, -(sp)
        sys     #$93
        addq.l  #2, sp
        move.l  d0, $5201C
        ; patch SysSetTrapAddress itself; use it (chaining) to
        ; install the StrLen tail-JMP patch, then to restore itself
        pea     patch_set
        move.w  #$A092, -(sp)
        sys     #$92
        lea     6(sp), sp
        pea     patch_len
        move.w  #$A0C7, -(sp)
        sys     #$92
        lea     6(sp), sp
        pea     src2
        sys     #$C7
        addq.l  #4, sp
        move.l  d0, $52024
        move.l  $52008, -(sp)
        move.w  #$A0C7, -(sp)
        sys     #$92
        lea     6(sp), sp
        move.l  $52010, -(sp)
        move.w  #$A092, -(sp)
        sys     #$92
        lea     6(sp), sp
        ; patch an unimplemented trap: plain result, then chaining
        pea     patch_unimpl
        move.w  #$A019, -(sp)
        sys     #$92
        lea     6(sp), sp
        moveq   #0, d0
        move.w  d0, -(sp)
        sys     #$19
        addq.l  #2, sp
        move.l  d0, $52028
        pea     patch_unimpl_chain
        move.w  #$A019, -(sp)
        sys     #$92
        lea     6(sp), sp
        moveq   #0, d0
        move.w  d0, -(sp)
        sys     #$19
        addq.l  #2, sp
        move.l  d0, $5202C
        move.l  $52014, -(sp)
        move.w  #$A019, -(sp)
        sys     #$92
        lea     6(sp), sp
        move.l  #$53544B50, $52000      ; 'STKP'
        moveq   #0, d0
        rts
patch_copy:                             ; StrCopy(dst, src), chaining
        move.l  a5, $5203C
        addq.l  #1, $52044
        cmpi.l  #1, $52044
        bne     pc_chain
        pea     src1                    ; nested patched call (reentrancy)
        pea     $53100
        sys     #$C5
        lea     8(sp), sp
pc_chain:
        move.l  8(sp), -(sp)            ; src
        move.l  8(sp), -(sp)            ; dst
        movea.l $52004, a0
        jsr     (a0)                    ; chain to the original
        lea     8(sp), sp
        rts
patch_len:                              ; StrLen(s), tail-JMP chain
        addq.l  #1, $52040
        movea.l $52008, a0
        jmp     (a0)
patch_get:                              ; SysGetTrapAddress: fixed answer
        move.l  #$0DEADBEEF, d0
        rts
patch_set:                              ; SysSetTrapAddress, chaining
        addq.l  #1, $52020
        move.l  6(sp), -(sp)            ; procP
        move.w  8(sp), -(sp)            ; trapNum
        movea.l $52010, a0
        jsr     (a0)
        lea     6(sp), sp
        rts
patch_unimpl:
        move.l  #$1234, d0
        rts
patch_unimpl_chain:
        movea.l $52014, a0              ; SysUnimplemented synthetic
        jmp     (a0)
src1:   .dc.b "abc", 0
        .align 2
src2:   .dc.b "hello", 0
        .align 2
`;

const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('SysTrapPatch', 'STKP', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, prcBytes);
let steps = 0;
while (!cpu.halted && steps < 2000000) { cpu.step(); steps++; }
check('app exits cleanly', palm.appExited === true && !cpu.error, cpu.error || '');
check('app completed (STKP magic)', cpu.r32(0x52000) === 0x53544B50,
  'magic=0x' + cpu.r32(0x52000).toString(16));
const R = (off) => cpu.r32(0x52000 + off) >>> 0;
check('saved StrCopy original is its synthetic address', R(0x04) === SYNTH(0xA0C5));
check('saved StrLen original is its synthetic address', R(0x08) === SYNTH(0xA0C7));
check('unimplemented trap original is SysUnimplemented synthetic', R(0x14) === SYNTH(0xA08A));
check('patch body ran, nested once (counter 2)', R(0x34) === 2, 'count=' + R(0x34));
check('patched StrCopy copied via chain', palm.readStr(0x53000, 16) === 'abc', palm.readStr(0x53000, 16));
check('nested patched StrCopy copied via chain', palm.readStr(0x53100, 16) === 'abc', palm.readStr(0x53100, 16));
check('StrCopy return value reached the caller', R(0x30) === 0x53000, '0x' + R(0x30).toString(16));
check('patch saw the caller A5 unchanged', R(0x3C) === 0x12345678, '0x' + R(0x3C).toString(16));
check('after restore, plain HLE copies', palm.readStr(0x53200, 16) === 'abc', palm.readStr(0x53200, 16));
check('direct JSR to synthetic original copies', palm.readStr(0x53300, 16) === 'hello', palm.readStr(0x53300, 16));
check('patch counter frozen after restore', R(0x38) === 2, 'count=' + R(0x38));
check('HLE StrCopy ran once per chain/plain/direct call (4)',
  palm.callCounts.get(0xA0C5) === 4, 'count=' + palm.callCounts.get(0xA0C5));
check('patched SysGetTrapAddress answered', R(0x18) === 0x0DEADBEEF, '0x' + R(0x18).toString(16));
check('SysGetTrapAddress restored', R(0x1C) === SYNTH(0xA0C5));
check('patched SysSetTrapAddress chained 3 installs/restores', R(0x20) === 3, 'count=' + R(0x20));
check('tail-JMP StrLen patch ran and chained', R(0x40) === 1 && R(0x24) === 5,
  'count=' + R(0x40) + ' len=' + R(0x24));
check('patched unimplemented trap returned patch result', R(0x28) === 0x1234, '0x' + R(0x28).toString(16));
check('chaining to SysUnimplemented original returns 0', R(0x2C) === 0);
check('exactly one unimplemented log entry, for $A08A',
  palm.trapLog.length === 1 && palm.trapLog[0].trap === 0xA08A, JSON.stringify(palm.trapLog));
check('no patches left installed at exit', palm._trapOverrides.size === 0,
  'size=' + palm._trapOverrides.size);
check('no chain frames left parked', palm._trapChainStack.length === 0);

// ---------- modal chaining (JS-side fake modal trap) ----------
// FrmAlert-model handler: first entry suspends with PC rewound onto
// its A-line word; the re-dispatch returns the result. Chained
// through a guest patch, the patch must run exactly once.
{
  const cpu2 = new CPU68K();
  const palm2 = new PalmOS(cpu2);
  palm2.install();
  let modalResult = null;
  palm2.traps[0xA700] = (os) => {
    if (modalResult !== null) { os.ret32(modalResult); return; }
    os.cpu.suspended = true;
    os.cpu.pc = (os.cpu.pc - 2) & 0xFFFFFF;
    os.ret32(0); // dummy
  };
  const src2 = `
        .org $100000
caller:
        move.w  #7, -(sp)
        sys     #$700
        addq.l  #2, sp
        move.l  d0, $52060
        move.l  #$4D4F444C, $52064      ; 'MODL'
spin:   bra     spin
patch_modal:
        addq.l  #1, $52068
        movea.l #$${SYNTH(0xA700).toString(16).toUpperCase()}, a0
        jmp     (a0)
`;
  const a2 = assembleWithSymbols(src2);
  cpu2.mem.set(a2.bytes.slice(APP_BASE), APP_BASE);
  palm2._trapOverrides.set(0xA700, a2.symbols.get('patch_modal'));
  cpu2.a[7] = 0x30000;
  cpu2.pc = a2.symbols.get('caller');
  let guard = 0;
  while (!cpu2.suspended && guard++ < 100000) cpu2.step();
  check('modal chain suspended inside the original', cpu2.suspended === true);
  check('patch ran once before the modal wait', cpu2.r32(0x52068) === 1,
    'count=' + cpu2.r32(0x52068));
  modalResult = 42;
  cpu2.suspended = false;
  guard = 0;
  while (cpu2.r32(0x52064) !== 0x4D4F444C && guard++ < 100000) cpu2.step();
  check('modal result returned through the patch', cpu2.r32(0x52060) === 42,
    'result=' + cpu2.r32(0x52060));
  check('patch did not re-run on modal re-dispatch', cpu2.r32(0x52068) === 1,
    'count=' + cpu2.r32(0x52068));
  check('no chain frames left after modal chain', palm2._trapChainStack.length === 0);
}

// ---------- reset: fresh instance without ResidentState, no patches ----------
{
  const cpu3 = new CPU68K();
  const palm3 = new PalmOS(cpu3);
  check('fresh PalmOS instance starts with no patches',
    palm3._trapOverrides.size === 0 && palm3._trapChainStack.length === 0);
}

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
