'use strict';
/*
 * Enigma/BGammon focus-32 monkey faults: the PSG framework
 * (BGammon/Enigma) patches MenuEraseStatus ($A1C1) with its own
 * code only while dispatching an event and restores the saved
 * original afterwards and again on app exit. A host app switch
 * (resetAppSession / ResidentState recreate) that teleports away
 * from the still-running app never runs that restore, so the
 * temporary self-patch leaked resident: the next PSG app saved
 * the leaked patch body as its "original" MenuEraseStatus and
 * jumped into the other app's code with its own A5 when the
 * command bar opened (DA action), faulting.
 *
 * A real switch always delivers appStopEvent first, so the app
 * restores its temporary patch before exiting. Parm therefore
 * drops an app's own-code self-patch at the host-switch
 * boundary. ToDo 315: that holds even when the app already
 * exited on the host path and whichever session installed it.
 * Qed patches SysUIAppSwitch ($A0A7; Err SysUIAppSwitch(UInt16
 * cardNo, LocalID dbID, UInt16 cmd, MemPtr cmdPBP), SystemMgr.h)
 * with its own code, reading its saved original through the
 * caller's A5 (Err SysSetTrapAddress(UInt16 trapNum, void
 * *procP) is the install trap). Qed left via a host switch
 * after appStop, the patch leaked resident, and Agenda's
 * SysUIAppSwitch ran Qed's body with Agenda's A5, reinstalling
 * a garbage handler address and dispatching into it (10
 * callback faults, seed 0x308309). A manager-installed Hack
 * patch (owner != installer) and a heap/resource-body patch
 * stay resident until reset as before (ToDo 218).
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { CPU68K } = require(path.join(ROOT, 'cpu68k.js'));
const { PalmOS } = require(path.join(ROOT, 'parmos.js'));
const { launchApp, beginAppSession, parsePrc, parseDbImage, APP_BASE } =
  require(path.join(ROOT, 'prcloader.js'));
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

// Installs a StrLen self-patch, then stays running (event-loop
// stand-in), like BGammon mid-dispatch.
const patchSrc = `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        bne     pm_done
        pea     patch_len
        move.w  #$A0C7, -(sp)
        sys     #$92
        lea     6(sp), sp
        move.l  #$50415443, $52000
pm_loop:
        bra     pm_loop
pm_done:
        moveq   #0, d0
        rts
patch_len:
        addq.l  #1, $52008
        movea.l #$1000031C, a0
        jmp     (a0)
`;
const assembled = assembleWithSymbols(patchSrc);
const patchPrc = wrapPrc('PatchApp', 'PTCH', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: assembled.bytes.slice(APP_BASE) },
]);

function launchPatcher() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const opts = {
    systemBytes: SYS, installedApps: [patchPrc, MEMO],
    embeddedApps: [MEMO],
  };
  launchApp(cpu, palm, patchPrc, opts);
  for (let i = 0; i < 200000 && cpu.r32(0x52000) !== 0x50415443; i++)
    cpu.step();
  return { cpu, palm, opts };
}

{
  const { cpu, palm, opts } = launchPatcher();
  check('running app installed its self-patch',
    palm._trapOverrides.has(0xA0C7) && !palm.appExited && !cpu.error,
    cpu.error || '');
  check('ResidentState export excludes the temporary self-patch',
    palm.exportTrapPatches().length === 0,
    JSON.stringify(palm.exportTrapPatches().map(e => e.trap)));
  const reset = palm.resetAppSession({
    installedPrCs: opts.installedApps
      .map(b => parseDbImage(new Uint8Array(b))),
    nextPrc: parsePrc(new Uint8Array(MEMO)),
    systemPrc: parsePrc(new Uint8Array(SYS)),
  });
  check('persistent switch drops the temporary self-patch',
    reset.ok === true && !palm._trapOverrides.has(0xA0C7),
    JSON.stringify(reset.reasons));
}

// ---- ToDo 315 (a): patcher already exited (appStop) before the
// host switch; the code self-patch still drops, on both the
// persistent (resetAppSession) and recreate (export) paths, and
// regardless of the installing session id.
const exitPatchSrc = `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        bne     pm_done
        pea     patch_len
        move.w  #$A0C7, -(sp)
        sys     #$92
        lea     6(sp), sp
        move.l  #$50415443, $52000
pm_done:
        moveq   #0, d0
        rts
patch_len:
        addq.l  #1, $52008
        movea.l #$1000031C, a0
        jmp     (a0)
`;
function makeApp(name, creator, src) {
  const a = assembleWithSymbols(src);
  return wrapPrc(name, creator, [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: a.bytes.slice(APP_BASE) },
  ]);
}
const exitPatchPrc = makeApp('ExitPatch', 'EXPT', exitPatchSrc);
function launchToExit(prc, installed) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const opts = {
    systemBytes: SYS, installedApps: installed, embeddedApps: [MEMO],
  };
  launchApp(cpu, palm, prc, opts);
  for (let i = 0; i < 2000000 && !palm.appExited && !cpu.error; i++)
    cpu.step();
  return { cpu, palm, opts };
}
function hostSwitch(palm, opts, nextBytes) {
  return palm.resetAppSession({
    installedPrCs: opts.installedApps
      .map(b => parseDbImage(new Uint8Array(b))),
    nextPrc: parsePrc(new Uint8Array(nextBytes)),
    systemPrc: parsePrc(new Uint8Array(SYS)),
  });
}
{
  const { cpu, palm, opts } =
    launchToExit(exitPatchPrc, [exitPatchPrc, MEMO]);
  check('(a) patcher exited with its self-patch still installed',
    palm.appExited && palm._trapOverrides.has(0xA0C7) && !cpu.error,
    cpu.error || '');
  // Session independence: pretend an earlier session installed it.
  palm._trapPatchOwners.get(0xA0C7).sessionId += 1000;
  check('(a) export excludes exited app self-patch (any session)',
    palm.exportTrapPatches().length === 0,
    JSON.stringify(palm.exportTrapPatches().map(e => e.trap)));
  const reset = hostSwitch(palm, opts, MEMO);
  check('(a) host switch drops exited app self-patch',
    reset.ok === true && !palm._trapOverrides.has(0xA0C7),
    JSON.stringify(reset.reasons));
}

// ---- ToDo 315 (b): Qed shape. The patcher self-patches
// SysUIAppSwitch ($A0A7) with a body that counts and swallows
// the call, then exits; after a host switch the next app's
// SysUIAppSwitch must reach the original HLE handler (bogus
// dbID -> dmErrInvalidParam-style ERR_INVALID 0x0203, no launch
// request), never the leaked body.
const qedPatchSrc = `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        bne     pm_done
        pea     patch_switch
        move.w  #$A0A7, -(sp)
        sys     #$92
        lea     6(sp), sp
        move.l  #$51454421, $52000
pm_done:
        moveq   #0, d0
        rts
patch_switch:
        addq.l  #1, $52008
        moveq   #0, d0
        rts
`;
const switcherSrc = `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        bne     pm_done
        pea     0
        move.w  #0, -(sp)
        move.l  #$12345678, -(sp)
        move.w  #0, -(sp)
        sys     #$A7
        lea     12(sp), sp
        move.w  d0, $52010
        move.l  #$53574954, $52014
pm_loop:
        bra     pm_loop
pm_done:
        moveq   #0, d0
        rts
`;
{
  const qedPrc = makeApp('QedLike', 'QEDL', qedPatchSrc);
  const switcherPrc = makeApp('Switcher', 'SWIT', switcherSrc);
  const { cpu, palm, opts } =
    launchToExit(qedPrc, [qedPrc, switcherPrc, MEMO]);
  check('(b) Qed-like patcher exited with SysUIAppSwitch self-patch',
    palm.appExited && palm._trapOverrides.has(0xA0A7) && !cpu.error,
    cpu.error || '');
  const reset = hostSwitch(palm, opts, switcherPrc);
  check('(b) host switch drops the SysUIAppSwitch self-patch',
    reset.ok === true && !palm._trapOverrides.has(0xA0A7),
    JSON.stringify(reset.reasons));
  beginAppSession(cpu, palm, parsePrc(new Uint8Array(switcherPrc)), {});
  for (let i = 0; i < 200000 && cpu.r32(0x52014) !== 0x53574954; i++)
    cpu.step();
  check('(b) next app SysUIAppSwitch reached the original handler',
    cpu.r32(0x52014) === 0x53574954 &&
    cpu.r16(0x52010) === 0x0203 && !palm.launchRequest && !cpu.error,
    'err=0x' + cpu.r16(0x52010).toString(16) + ' ' + (cpu.error || ''));
  check('(b) leaked patch body never ran in the next app',
    cpu.r32(0x52008) === 0, 'count=' + cpu.r32(0x52008));
}

// ---- ToDo 315 (c): what stays resident. A heap-body self-patch
// (owner == installer, body deliberately copied out of the code
// area) and a manager-installed resource-body Hack patch
// (owner != installer) survive the host switch and the export.
{
  const { cpu, palm, opts } = launchPatcher(); // running PatchApp
  const chunk = palm.heap.alloc(24);
  // addq.l #1,$52008; movea.l #synth(StrLen),a0; jmp (a0)
  const code = [0x52, 0xB9, 0x00, 0x05, 0x20, 0x08,
                0x20, 0x7C, 0x10, 0x00, 0x03, 0x1C, 0x4E, 0xD0];
  code.forEach((b, i) => cpu.w8(chunk + i, b));
  cpu.a[7] = 0x60000;
  cpu.w16(0x60000, 0xA0C8); // StrCat: a different trap than the code patch
  cpu.w32(0x60002, chunk);
  palm.traps[0xA092](palm);
  const heapOwner = palm._trapPatchOwners.get(0xA0C8);
  check('(c) heap-body patch classified as chunk, self-installed',
    !!heapOwner && heapOwner.source.kind === 'chunk' &&
    heapOwner.ownerDb.name === 'PatchApp' &&
    heapOwner.installerDb.name === 'PatchApp');
  check('(c) export keeps heap body, drops code self-patch',
    JSON.stringify(palm.exportTrapPatches().map(e => e.trap)) ===
      JSON.stringify([0xA0C8]),
    JSON.stringify(palm.exportTrapPatches().map(e => e.trap)));
  const reset = hostSwitch(palm, opts, MEMO);
  check('(c) host switch keeps heap-body patch, drops code self-patch',
    reset.ok === true && palm._trapOverrides.has(0xA0C8) &&
    !palm._trapOverrides.has(0xA0C7),
    JSON.stringify(reset.reasons));
}
{
  const DA = fs.readFileSync(path.join(ROOT, 'bundleApp/DALauncher.prc'));
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const opts = {
    systemBytes: SYS, installedApps: [MEMO, DA], embeddedApps: [MEMO],
  };
  launchApp(cpu, palm, MEMO, opts);
  for (let i = 0; i < 4000000 && !palm.activeForm && !cpu.error; i++)
    cpu.step();
  const daDb = palm.databases.find(d => d.name === 'DA Launcher');
  const body = palm._newHandleBlock(24, true,
    palm._storageTags(daDb, 'resource-copy'));
  daDb.resCache.set('code/9', body.cell);
  palm._resCells.add(body.cell);
  const code = [0x52, 0xB9, 0x00, 0x05, 0x20, 0x08,
                0x20, 0x7C, 0x10, 0x00, 0x03, 0x1C, 0x4E, 0xD0];
  code.forEach((b, i) => cpu.w8(body.addr + i, b));
  cpu.a[7] = 0x60000;
  cpu.w16(0x60000, 0xA0C7);
  cpu.w32(0x60002, body.addr);
  palm.traps[0xA092](palm);
  const owner = palm._trapPatchOwners.get(0xA0C7);
  check('(c) manager Hack patch: owner DA Launcher, installer MemoPad',
    !!owner && owner.source.kind === 'resource' &&
    owner.ownerDb.name === 'DA Launcher' &&
    owner.installerDb.name === 'MemoPad');
  check('(c) export keeps manager Hack patch',
    palm.exportTrapPatches().some(e => e.trap === 0xA0C7));
  palm.appExited = true; // installer exited before the host switch
  const reset = hostSwitch(palm, opts, MEMO);
  check('(c) host switch keeps manager Hack patch after installer exit',
    reset.ok === true && palm._trapOverrides.has(0xA0C7),
    JSON.stringify(reset.reasons));
}

console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
process.exit(failures ? 1 : 0);
