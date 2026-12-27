'use strict';
/*
 * ToDo 315: stack-overflow guard. The app stack grows down from
 * 0x0F0000 (prcloader APP_STACK_TOP) into low RAM, where the
 * exit sentinel (0x2000), callback sentinels (0x2008) and trap
 * trampolines (0x2100) live. Progect's cyclic task tree made
 * TaskRemoveSaved recurse without bound inside a frmClose
 * callback: SP marched to 0x2, overwriting the callback
 * sentinel, and the fault surfaced as garbage-PC callback
 * errors. The guard faults cleanly when a step starts with SP
 * below STACK_FLOOR (0x8000, ~950 KB of stack -- below the
 * deepest legitimate use measured, Secret! at SP=0xFFC4, and
 * far above the sentinels), so the ordinary fault isolation
 * applies: a callback error inside call68k, a top-level CPU
 * fault otherwise. Sentinels are never overwritten.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { CPU68K } = require(path.join(ROOT, 'cpu68k.js'));
const { PalmOS, STACK_FLOOR } = require(path.join(ROOT, 'parmos.js'));
const { launchApp, APP_BASE } = require(path.join(ROOT, 'prcloader.js'));
const { assembleWithSymbols } = require(path.join(ROOT, 'asm68k.js'));
const { wrapPrc } = require(path.join(ROOT, 'testapp/make-prc.js'));

const SYS = fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'));
const MEMO = fs.readFileSync(path.join(ROOT, 'bundleApp/MemoPad.prc'));
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};
function makeApp(name, creator, src) {
  const a = assembleWithSymbols(src);
  return wrapPrc(name, creator, [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: a.bytes.slice(APP_BASE) },
  ]);
}
function launch(prc) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, prc, {
    systemBytes: SYS, installedApps: [prc, MEMO], embeddedApps: [MEMO],
  });
  // Plant sentinel/trampoline markers the runaway must not touch.
  cpu.w16(0x2008, 0xAFFE);
  cpu.w16(0x2100, 0xA0C7);
  return { cpu, palm };
}
const sentinelsIntact = (cpu) =>
  cpu.r16(0x2000) === 0xAFFF && cpu.r16(0x2008) === 0xAFFE &&
  cpu.r16(0x2100) === 0xA0C7;

check('STACK_FLOOR leaves ~950 KB of stack, clear of sentinels',
  STACK_FLOOR === 0x8000 && 0x0F0000 - STACK_FLOOR >= 950000);

// ---- top-level runaway recursion ----
{
  const prc = makeApp('Recurse', 'RECU', `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        bne     pm_done
        bsr     rec
pm_done:
        moveq   #0, d0
        rts
rec:
        link    a6, #-16
        bsr     rec
        unlk    a6
        rts
`);
  const { cpu, palm } = launch(prc);
  check('guard armed by install', cpu.stackFloor === STACK_FLOOR);
  for (let i = 0; i < 5000000 && !cpu.halted && !cpu.error; i++) cpu.step();
  check('runaway recursion faults cleanly as stack overflow',
    cpu.halted && /stack overflow/.test(cpu.error || ''),
    cpu.error || 'no error');
  check('fault lands at the floor, before low RAM',
    (cpu.a[7] >>> 0) < STACK_FLOOR &&
    (cpu.a[7] >>> 0) >= STACK_FLOOR - 64,
    'SP=0x' + (cpu.a[7] >>> 0).toString(16));
  check('sentinels/trampoline untouched', sentinelsIntact(cpu));
  palm.checkCpuError();
  check('top-level overflow logged once as kind cpu',
    palm.errorLog.filter(e => e.kind === 'cpu' &&
      /stack overflow/.test(e.detail)).length === 1,
    JSON.stringify(palm.errorLog.map(e => e.kind + ':' + e.detail)));
}

// ---- callback isolation (the Progect frmClose shape) ----
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, MEMO, {
    systemBytes: SYS, installedApps: [MEMO], embeddedApps: [MEMO],
  });
  for (let i = 0; i < 4000000 && !palm.activeForm && !cpu.error; i++)
    cpu.step();
  cpu.w16(0x2008, 0xAFFE);
  cpu.w16(0x2100, 0xA0C7);
  // Stub in the dynamic heap: the descending stack (from
  // 0x0F0000) would overwrite a stub placed in low RAM.
  const stubAddr = palm.heap.alloc(32);
  const stub = assembleWithSymbols(`
        .org $${stubAddr.toString(16)}
rec:
        link    a6, #-16
        jsr     rec
        unlk    a6
        rts
`);
  cpu.mem.set(stub.bytes.slice(stubAddr, stubAddr + 32), stubAddr);
  const outerSp = cpu.a[7] >>> 0;
  palm.call68k(stubAddr, 0);
  check('callback overflow isolated as a callback error',
    palm.errorLog.some(e => e.kind === 'callback' &&
      /stack overflow/.test(e.detail)),
    JSON.stringify(palm.errorLog.map(e => e.kind + ':' + e.detail)));
  check('outer CPU state restored after callback overflow',
    !cpu.error && !cpu.halted && (cpu.a[7] >>> 0) === outerSp,
    'SP=0x' + (cpu.a[7] >>> 0).toString(16) + ' ' + (cpu.error || ''));
  check('sentinels untouched by callback overflow', sentinelsIntact(cpu));
  for (let i = 0; i < 200000 && !cpu.error; i++) cpu.step();
  check('app keeps running after isolated callback overflow',
    !cpu.error && !!palm.activeForm, cpu.error || '');
}

// ---- legitimate deep stack use is not faulted ----
// Secret! reaches SP=0xFFC4 in the monkey run; SP exactly at the
// floor is also allowed (the guard is SP < floor).
for (const [label, addr] of [['0xFFC4 (Secret! depth)', 0xFFC4],
                             ['the floor itself', STACK_FLOOR]]) {
  const prc = makeApp('DeepStack', 'DEEP', `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        bne     pm_done
        movea.l sp, a6
        lea     $${addr.toString(16)}, sp
        move.l  #$44454550, (sp)
        move.l  (sp), $52000
        movea.l a6, sp
pm_done:
        moveq   #0, d0
        rts
`);
  const { cpu, palm } = launch(prc);
  for (let i = 0; i < 2000000 && !palm.appExited && !cpu.error; i++)
    cpu.step();
  check('deep stack at ' + label + ' runs and exits cleanly',
    palm.appExited && !cpu.error && cpu.r32(0x52000) === 0x44454550,
    cpu.error || '');
}

// ---- one huge allocation below the floor / wrapping past zero ----
for (const [label, body] of [
  ['SP set below the floor', 'lea     $4000, sp'],
  ['frame allocation wrapping past zero',
   'move.l  sp, d0\n        sub.l   #$100000, d0\n        movea.l d0, sp'],
]) {
  const prc = makeApp('HugeFrame', 'HUGE', `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        bne     pm_done
        ${body}
        move.l  #$42414421, $52000
pm_done:
        moveq   #0, d0
        rts
`);
  const { cpu, palm } = launch(prc);
  for (let i = 0; i < 2000000 && !cpu.halted && !cpu.error; i++) cpu.step();
  check(label + ' faults before the next write',
    /stack overflow/.test(cpu.error || '') &&
    cpu.r32(0x52000) !== 0x42414421 && sentinelsIntact(cpu),
    cpu.error || 'no error');
}

// ---- guard is opt-in via PalmOS install ----
{
  const cpu = new CPU68K();
  check('bare CPU has no stack floor', cpu.stackFloor === 0);
  const palm = new PalmOS(cpu);
  palm.install();
  const armed = cpu.stackFloor === STACK_FLOOR;
  palm.uninstall();
  check('install arms, uninstall clears the guard',
    armed && cpu.stackFloor === 0);
}

console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
process.exit(failures ? 1 : 0);
