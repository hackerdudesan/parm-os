'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 218/219/223 (internal 249 pre-test):
 *
 * 218: SysSetTrapAddress patches are resident until reset, as on
 * hardware (Err SysSetTrapAddress(UInt16 trapNum, void *procP),
 * SDK Reference System Manager pp.763-764 / SystemMgr.h). A
 * code-segment patch body is copied to resident storage at
 * install time so it still executes after the next app
 * overwrites the code area; the recreate path carries patch
 * descriptors + body bytes in ResidentState and imports them
 * before launch. Owner (whose code/resource holds the body) is
 * distinguished from installer (who called SysSetTrapAddress):
 * deleting/replacing the owner drops the patch, deleting the
 * installer does not. One exception (ToDo 315): an app's own
 * code-segment self-patch (owner == installer == outgoing app)
 * is dropped at the host-switch boundary even if the app
 * already exited -- the documented pattern restores the
 * original before exit, and Qed's leaked SysUIAppSwitch
 * self-patch faulted Agenda. Manager-installed Hack patches
 * (owner != installer) and heap/resource bodies stay resident;
 * the recreate coverage below therefore reinstalls the body
 * from the next app (manager shape) after pinning the drop.
 *
 * 219: PenRawToScreen/PenScreenToRaw ($A272/$A273, SDK 3.5
 * PenMgr.h: Err PenRawToScreen(PointType *penP), Err
 * PenScreenToRaw(PointType *penP); CoreTraps.h numbers). Parm
 * has one coordinate space, so both are the identity; NULL is
 * penErrBadParam (0x0B01, PenMgr.h/ErrorBase.h).
 *
 * 223: a selected command-bar command shows its feedback for
 * ~0.5 s, the bottom strip is restored, and only then does the
 * command execute (user proposal 2026-12-13; Todo2 Font Select
 * overlap). Pinned here on the genuine ToDo binary, and in
 * command-bar-test.js for button/shortcut/Copy/Paste/Delete/
 * Security/Notify paths.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { CPU68K } = require(path.join(ROOT, 'cpu68k.js'));
const { PalmOS } = require(path.join(ROOT, 'parmos.js'));
const { launchApp, parsePrc, parseDbImage, APP_BASE } =
  require(path.join(ROOT, 'prcloader.js'));
const { assembleWithSymbols } = require(path.join(ROOT, 'asm68k.js'));
const { wrapPrc } = require(path.join(ROOT, 'testapp/make-prc.js'));
const { virtualRun } = require('./vclock.js');

const SYS = fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'));
const MEMO = fs.readFileSync(path.join(ROOT, 'bundleApp/MemoPad.prc'));
const TODO = fs.readFileSync(path.join(ROOT, 'bundleApp/ToDo.prc'));
const DA = fs.readFileSync(path.join(ROOT, 'bundleApp/DALauncher.prc'));
const PEN = 0xFF0000;
const SYNTH = (n) => 0x10000000 + (n - 0xA000) * 4;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const SCR = 0x60000;
function callTrap(palm, trap, setup) {
  const cpu = palm.cpu;
  cpu.a[7] = SCR;
  for (let i = 0; i < 32; i++) cpu.w8(SCR + i, 0);
  if (setup) setup(cpu);
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}
// Invoke StrLen("hello") through the CPU A-line dispatch, so a
// resident patch body really executes and chains.
function callStrLen(cpu, palm) {
  const stub = 0x80000, str = 0x80100;
  palm.writeStr(str, 'hello');
  // move.l #str,-(sp); sys #$C7 (StrLen); addq.l #4,sp; rts
  const code = [0x2F, 0x3C, 0x00, 0x08, 0x01, 0x00, 0xA0, 0xC7,
                0x58, 0x8F, 0x4E, 0x75];
  code.forEach((b, i) => cpu.w8(stub + i, b));
  cpu.a[7] = 0x90000;
  const wasSuspended = cpu.suspended;
  cpu.suspended = false; // foreground app may be parked in EvtGetEvent
  const result = palm.call68k(stub, 0) >>> 0;
  cpu.suspended = wasSuspended;
  return result;
}
function runToExit(cpu, palm) {
  let steps = 0;
  while (!cpu.halted && !palm.appExited && steps < 2000000) {
    cpu.step(); steps++;
  }
}

// ---- 219: pen coordinate traps ----
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const pt = 0x61000;
  cpu.w16(pt, -5 & 0xFFFF); cpu.w16(pt + 2, 200);
  check('PenRawToScreen is identity in the single coordinate space',
    callTrap(palm, 0xA272, (c) => c.w32(SCR, pt)) === 0 &&
    cpu.r16(pt) === (-5 & 0xFFFF) && cpu.r16(pt + 2) === 200);
  check('PenScreenToRaw is identity, preserving out-of-screen values',
    callTrap(palm, 0xA273, (c) => c.w32(SCR, pt)) === 0 &&
    cpu.r16(pt) === (-5 & 0xFFFF) && cpu.r16(pt + 2) === 200);
  check('PenRawToScreen(NULL) is penErrBadParam 0x0B01',
    callTrap(palm, 0xA272, (c) => c.w32(SCR, 0)) === 0x0B01);
  check('PenScreenToRaw(NULL) is penErrBadParam 0x0B01',
    callTrap(palm, 0xA273, (c) => c.w32(SCR, 0)) === 0x0B01);
  check('implemented trap count matches source definitions',
    Object.keys(palm.traps)
      .filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);
}

// ---- 218: code-segment patch across persistent switch + recreate ----
const patchSrc = `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        bne     pm_done
        move.w  #$A0C7, -(sp)
        sys     #$93
        addq.l  #2, sp
        move.l  d0, $52004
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
const assembled = assembleWithSymbols(patchSrc);
const patchPrc = wrapPrc('PatchApp', 'PTCH', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: assembled.bytes.slice(APP_BASE) },
]);
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const opts = {
    systemBytes: SYS, installedApps: [patchPrc, MEMO],
    embeddedApps: [MEMO],
  };
  launchApp(cpu, palm, patchPrc, opts);
  runToExit(cpu, palm);
  const owner = palm._trapPatchOwners.get(0xA0C7);
  const dispatch = palm._trapOverrides.get(0xA0C7);
  check('synthetic patcher installed a StrLen patch and exited',
    cpu.r32(0x52000) === 0x50415443 && !!owner && !cpu.error,
    cpu.error || '');
  check('code-segment patch body copied to resident storage',
    owner.source.kind === 'code' && owner.source.segment === 1 &&
    dispatch === owner.source.copyAddr + owner.source.offset &&
    !(dispatch >= APP_BASE && dispatch < APP_BASE + 0x10000),
    'dispatch=0x' + dispatch.toString(16));
  check('patch owner and installer are the patcher app',
    owner.ownerDb.name === 'PatchApp' &&
    owner.installerDb.name === 'PatchApp');
  check('patch executes and chains before the switch',
    callStrLen(cpu, palm) === 5 && cpu.r32(0x52008) === 1,
    'count=' + cpu.r32(0x52008));

  const resetOpts = {
    installedPrCs: opts.installedApps
      .map(b => parseDbImage(new Uint8Array(b))),
    nextPrc: parsePrc(new Uint8Array(MEMO)),
    systemPrc: parsePrc(new Uint8Array(SYS)),
  };
  const reset = palm.resetAppSession(resetOpts);
  check('persistent switch drops the exited app self-patch (ToDo 315)',
    reset.ok === true && !palm._trapOverrides.has(0xA0C7),
    JSON.stringify(reset.reasons));
  launchApp(cpu, palm, MEMO, opts);
  const vrun = virtualRun(cpu, palm, { base: 0 });
  vrun(12000000);
  check('next app overwrote the code area',
    !!palm.activeForm && palm.appDb.name === 'MemoPad');
  // Low RAM (the counter) is session state and was zeroed by
  // the switch; with the self-patch dropped, StrLen is plain HLE.
  check('dropped self-patch does not execute after the switch',
    callStrLen(cpu, palm) === 5 && cpu.r32(0x52008) === 0,
    'count=' + cpu.r32(0x52008));
  // Manager shape: Memo reinstalls PatchApp's resident body
  // copy (owner PatchApp != installer MemoPad). That patch is
  // resident until reset and carries on the recreate path.
  check('manager reinstall of the resident body copy accepted',
    callTrap(palm, 0xA092, (c) => {
      c.w16(SCR, 0xA0C7); c.w32(SCR + 2, dispatch);
    }) === 0 &&
    palm._trapPatchOwners.get(0xA0C7).ownerDb.name === 'PatchApp' &&
    palm._trapPatchOwners.get(0xA0C7).installerDb.name === 'MemoPad');
  check('manager-installed patch executes and chains',
    callStrLen(cpu, palm) === 5 && cpu.r32(0x52008) === 1,
    'count=' + cpu.r32(0x52008));

  // Recreate path: ResidentState carries descriptor + body bytes.
  const resident = palm.exportResidentState();
  check('ResidentState carries the trap patch with body bytes',
    Array.isArray(resident.trapPatches) &&
    resident.trapPatches.length === 1 &&
    resident.trapPatches[0].trap === 0xA0C7 &&
    resident.trapPatches[0].bytes.length > 0 &&
    JSON.stringify(JSON.parse(JSON.stringify(resident))) ===
      JSON.stringify(resident));
  const cpu2 = new CPU68K();
  const palm2 = new PalmOS(cpu2, resident);
  palm2.importResidentStateBeforeLaunch();
  check('patch imported before launch on the recreate path',
    palm2._trapOverrides.has(0xA0C7) &&
    palm2._trapPatchOwners.get(0xA0C7).ownerDb.name === 'PatchApp');
  launchApp(cpu2, palm2, MEMO, opts);
  palm2.importResidentStateAfterLaunch();
  const vrun2 = virtualRun(cpu2, palm2, { base: 0 });
  vrun2(12000000);
  check('recreated patch executes in the next app',
    callStrLen(cpu2, palm2) === 5 && cpu2.r32(0x52008) === 1,
    'count=' + cpu2.r32(0x52008));
  const copyAddr = palm2._trapPatchOwners.get(0xA0C7).source.copyAddr;
  const patchDb = palm2.databases.find(d => d.name === 'PatchApp');
  palm2._deleteDb(patchDb);
  check('deleting the owner drops the patch and frees its copy',
    !palm2._trapOverrides.has(0xA0C7) &&
    palm2.heap.tagsOf(copyAddr) === null);
  check('plain HLE StrLen again after owner deletion',
    callStrLen(cpu2, palm2) === 5 && cpu2.r32(0x52008) === 1);
}

// ---- 218: resource-copy owner vs installer; heap body promotion ----
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, MEMO, {
    systemBytes: SYS, installedApps: [MEMO, DA], embeddedApps: [MEMO],
  });
  const vrun = virtualRun(cpu, palm, { base: 0 });
  vrun(12000000);
  const memoDb = palm.appDb;
  const daDb = palm.databases.find(d => d.name === 'DA Launcher');
  // Patch body in a DA Launcher resource copy, installed by Memo
  // (the X-Master/Hack shape: manager installs, Hack owns).
  const body = palm._newHandleBlock(24, true,
    palm._storageTags(daDb, 'resource-copy'));
  daDb.resCache.set('code/9', body.cell);
  palm._resCells.add(body.cell);
  // addq.l #1,$52008; movea.l #synth(StrLen),a0; jmp (a0)
  const code = [0x52, 0xB9, 0x00, 0x05, 0x20, 0x08,
                0x20, 0x7C, 0x10, 0x00, 0x03, 0x1C, 0x4E, 0xD0];
  code.forEach((b, i) => cpu.w8(body.addr + i, b));
  check('SysSetTrapAddress accepts a resource-copy patch body',
    callTrap(palm, 0xA092, (c) => {
      c.w16(SCR, 0xA0C7); c.w32(SCR + 2, body.addr);
    }) === 0);
  const owner = palm._trapPatchOwners.get(0xA0C7);
  check('resource-copy owner is the Hack DB, installer is Memo',
    owner.source.kind === 'resource' &&
    owner.ownerDb.name === 'DA Launcher' &&
    owner.installerDb.name === 'MemoPad' &&
    palm._trapOverrides.get(0xA0C7) === body.addr);
  check('resource-copy patch executes and chains',
    callStrLen(cpu, palm) === 5 && cpu.r32(0x52008) === 1);
  palm._deleteDb(memoDb);
  check('deleting the installer leaves the resident patch',
    palm._trapOverrides.has(0xA0C7));
  palm._deleteDb(daDb);
  check('deleting the owner drops the resource-copy patch',
    !palm._trapOverrides.has(0xA0C7));
}
{
  // Heap-chunk body allocated by the outgoing session is
  // promoted resident at reset instead of dangling.
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const opts = {
    systemBytes: SYS, installedApps: [MEMO, TODO],
    embeddedApps: [MEMO, TODO],
  };
  launchApp(cpu, palm, MEMO, opts);
  const vrun = virtualRun(cpu, palm, { base: 0 });
  vrun(12000000);
  const chunk = palm.heap.alloc(24);
  const code = [0x52, 0xB9, 0x00, 0x05, 0x20, 0x08,
                0x20, 0x7C, 0x10, 0x00, 0x03, 0x1C, 0x4E, 0xD0];
  code.forEach((b, i) => cpu.w8(chunk + i, b));
  callTrap(palm, 0xA092, (c) => {
    c.w16(SCR, 0xA0C7); c.w32(SCR + 2, chunk);
  });
  check('heap patch body classified as chunk',
    palm._trapPatchOwners.get(0xA0C7).source.kind === 'chunk');
  const reset = palm.resetAppSession({
    installedPrCs: opts.installedApps
      .map(b => parseDbImage(new Uint8Array(b))),
    nextPrc: parsePrc(new Uint8Array(TODO)),
    systemPrc: parsePrc(new Uint8Array(SYS)),
  });
  launchApp(cpu, palm, TODO, opts);
  vrun(12000000);
  check('session heap patch body promoted and executes after switch',
    reset.ok === true &&
    palm.heap.tagsOf(chunk).ownerKind === 'resident' &&
    callStrLen(cpu, palm) === 5 && cpu.r32(0x52008) === 1,
    'count=' + cpu.r32(0x52008));
  // Freeing the body chunk drops the patch instead of dangling.
  callTrap(palm, 0xA012, (c) => c.w32(SCR, chunk)); // MemChunkFree
  check('freeing the patch body chunk drops the patch',
    !palm._trapOverrides.has(0xA0C7));
}

// ---- 218: same-identity image replacement drops owner patches ----
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, MEMO, {
    systemBytes: SYS, installedApps: [MEMO, patchPrc],
    embeddedApps: [MEMO],
  });
  const patchDb = palm.databases.find(d => d.name === 'PatchApp');
  palm._codeOwnerDb = patchDb;
  callTrap(palm, 0xA092, (c) => {
    c.w16(SCR, 0xA0C7); c.w32(SCR + 2, APP_BASE + 16);
  });
  const copyAddr = palm._trapPatchOwners.get(0xA0C7).source.copyAddr;
  const modified = wrapPrc('PatchApp', 'PTCH', [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: new Uint8Array([0x4E, 0x75, 0, 0]) },
  ]);
  palm.registerInstalledDb(parseDbImage(new Uint8Array(modified)), false);
  check('replacing the owner image drops its patch and copy',
    !palm._trapOverrides.has(0xA0C7) &&
    palm.heap.tagsOf(copyAddr) === null);
}

// ---- 223: Todo2 command bar + F, Font Select after restore ----
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const vrun = virtualRun(cpu, palm, { base: 0 });
  launchApp(cpu, palm, TODO, { systemBytes: SYS });
  vrun(12000000);
  const strip = () => Buffer.from(cpu.mem.slice(
    0xF00000 + 145 * (palm._fbSize() / 160),
    0xF00000 + palm._fbSize()));
  const preBar = strip();
  palm.pressCommandButton();
  vrun(1000000);
  check('Todo2 command bar opens', !!palm.cmdBar && palm.cmdBar.displayed);
  palm.queueKey('f'.charCodeAt(0));
  for (let i = 0; i < 100 && !(palm.cmdBar && palm.cmdBar.feedback) &&
       !palm.selFont; i++) vrun(10000);
  check('F shows Font feedback; Font Select not yet open (ToDo 223)',
    !!palm.cmdBar && palm.cmdBar.feedback.replace(/\x85$/,'') === 'Font' &&
    !!palm.cmdBar.pendingAction && !palm.selFont,
    palm.cmdBar && palm.cmdBar.feedback);
  vrun.advance(2000);
  vrun(1000000);
  check('Font Select opens after the strip is restored',
    palm.cmdBar === null && !!palm.selFont);
  // Cancel (50,141,37,12): no feedback/command-bar residue.
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, 68); cpu.w16(PEN + 4, 147);
  vrun(600000);
  cpu.mem[PEN] = 0; cpu.w16(PEN + 2, 68); cpu.w16(PEN + 4, 147);
  vrun(1000000);
  check('Cancel leaves the bottom strip exactly as before the bar',
    !palm.selFont && strip().equals(preBar));
  check('no errors logged in Todo2 section', palm.errorLog.length === 0,
    JSON.stringify(palm.errorLog));
}

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
