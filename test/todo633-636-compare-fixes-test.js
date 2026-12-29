'use strict';
/*
 * ToDo 633-636 (2026-12-29 rotation comparison/probe fixes):
 * 633 FrmDoDialog activation posts winExit/winEnter (Event
 *   Reference: winEnterEvent when a window becomes active;
 *   FrmDoDialog prototype UInt16 FrmDoDialog(FormType*), SDK 3.5
 *   Form.h). Room Builder draws its registration text only on
 *   winEnterEvent.
 * 634 SysAppLaunch synchronous sublaunch: Err SysAppLaunch(UInt16
 *   cardNo, LocalID dbID, UInt16 launchFlags, UInt16 cmd, MemPtr
 *   cmdPBP, UInt32 *resultP) (SDK 3.5 SystemMgr.h); a non-UI
 *   custom-cmd call to an engine DB runs in place, unlike
 *   SysUIAppSwitch. pMasterTool -> pMasterEngine1 (sec1/pnMT).
 * 635 probe classification (tools/compare/probe-candidates.js):
 *   suspended/timedWait is not a hang; heap-full-only handled
 *   allocation failure is notice (PilOth/TK Memory Checker).
 * 636 DmNewRecord/DmNewHandle/DmNewResource/DmResize* alloc
 *   failure sets DmGetLastErr reason dmErrMemError (0x0201):
 *   MemHandle DmNewRecord(DmOpenRef, UInt16*, UInt32) returns
 *   NULL on failure, DmGetLastErr gives the reason (SDK
 *   Reference, Data Manager).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
let fails = 0, skips = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SYS = new Uint8Array(fs.readFileSync(
  path.join(__dirname, '../bundleApp/System.prc')));
function launch(file, installed) {
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  palm._setScreenMode(8, true);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(file)),
    { systemBytes: SYS, installedApps: installed || [] });
  for (let i = 0; i < 20000000 && !cpu.error && !cpu.halted; i++) {
    cpu.step();
    if (cpu.suspended && i > 100000) {
      // let modal polls deliver queued events
      if (palm.suspendPoll) palm.suspendPoll();
    }
  }
  return { cpu, palm };
}
function ink(cpu) {
  let px = 0;
  for (let i = 0; i < 3200; i++) {
    let b = cpu.r8(0xF00000 + i);
    while (b) { px += b & 1; b >>= 1; }
  }
  return px;
}
// 633 Room Builder
{
  const f = path.join(__dirname, '../testapp/Room_Builder.prc');
  if (!fs.existsSync(f)) { console.log('SKIP Room Builder specimen absent'); skips++; }
  else {
    const { cpu, palm } = launch(f);
    check('633 Room Builder form 9900', palm.activeForm && palm.activeForm.id === 9900,
      palm.activeForm && palm.activeForm.id);
    check('633 Room Builder body drawn (ink>4000)', ink(cpu) > 4000, ink(cpu));
    check('633 Room Builder no cpu error', !cpu.error, cpu.error);
  }
}
// 634 pMasterTool + engine
{
  const dir = path.join(__dirname,
    '../testapp/uploaded-20261225/PULLPOM_4_2m0j');
  const tool = path.join(dir, 'pMasterTool.prc');
  const eng = path.join(dir, 'pMasterEngine1.prc');
  if (!fs.existsSync(tool) || !fs.existsSync(eng)) {
    console.log('SKIP pMasterTool specimen absent'); skips++;
  } else {
    const installed = [tool, eng].map(f =>
      new Uint8Array(fs.readFileSync(f)));
    const { cpu, palm } = launch(tool, installed);
    check('634 pMasterTool settings form 6644',
      palm.activeForm && palm.activeForm.id === 6644,
      palm.activeForm && palm.activeForm.id);
    check('634 pMasterTool no cpu error/halt', !cpu.error && !cpu.halted,
      cpu.error);
  }
}
// 636 DmGetLastErr after oversize DmNewRecord
{
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  palm.install();
  const SP = 0x2F0000, BUF = 0x2D0000;
  const name = 'T636DB';
  for (let i = 0; i < name.length; i++) cpu.w8(BUF + i, name.charCodeAt(i));
  cpu.w8(BUF + name.length, 0);
  cpu.a[7] = SP;
  cpu.w16(SP, 0); cpu.w32(SP + 2, BUF);
  cpu.w32(SP + 6, 0x54455354); cpu.w32(SP + 10, 0x44415441);
  cpu.w16(SP + 14, 0);
  palm._dispatchHle(0xA041); // DmCreateDatabase
  cpu.a[7] = SP;
  cpu.w32(SP, 0x44415441); cpu.w32(SP + 4, 0x54455354); cpu.w16(SP + 8, 3);
  palm._dispatchHle(0xA075); // DmOpenDatabaseByTypeCreator
  const ref = cpu.d[0] >>> 0;
  check('636 test db opens', ref !== 0, ref);
  cpu.a[7] = SP;
  cpu.w32(SP, ref); cpu.w32(SP + 4, BUF + 0x100);
  cpu.w16(BUF + 0x100, 0xFFFF); cpu.w32(SP + 8, 524288);
  palm._dispatchHle(0xA055); // DmNewRecord oversize
  check('636 DmNewRecord oversize returns NULL', (cpu.d[0] >>> 0) === 0);
  cpu.a[7] = SP;
  palm._dispatchHle(0xA04E); // DmGetLastErr
  check('636 DmGetLastErr = dmErrMemError 0x0201',
    (cpu.d[0] & 0xFFFF) === 0x0201, (cpu.d[0] & 0xFFFF).toString(16));
}
console.log(fails ? fails + ' FAIL' : 'ALL PASS' +
  (skips ? ' (SKIP ' + skips + ')' : ''));
process.exit(fails ? 1 : 0);
