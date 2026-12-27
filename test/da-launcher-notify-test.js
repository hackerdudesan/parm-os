'use strict';
/*
 * ToDo 138 (§4-207) — resident notification registrations.
 *
 * Official basis (Palm OS SDK Reference, Document 3003-002,
 * Notification Manager): Err SysNotifyRegister(UInt16 cardNo,
 * LocalID dbID, UInt32 notifyType, SysNotifyProcPtr callbackP,
 * Int8 priority, void *userDataP). A NULL callbackP means the
 * registering application is launched with sysAppLaunchCmdNotify
 * (51) to handle the notification. Registrations are resident:
 * they keep working inside other applications, which is how
 * DA Launcher (user-supplied fixture, Japanese edition) adds its
 * icon to the command bar after being switched ON.
 *
 * Parm relaunches every app in a fresh PalmOS instance, so the
 * host carries registrations across the switch
 * (exportNotifyRegs/importNotifyRegs, rebound by database
 * identity) and a broadcast to a non-running registrant loads
 * that app's code temporarily and subcalls it.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
require('./fixture-guard').need(
  path.join(os.homedir(), 'workspace/user/files/da_launcher-japanese_0_bqtq.prc'));
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

const DA = fs.readFileSync(
  path.join(os.homedir(), 'workspace/user/files/da_launcher-japanese_0_bqtq.prc'));
const MEMO = fs.readFileSync(__dirname + '/../bundleApp/MemoPad.prc');
const LAUNCHER = fs.readFileSync(__dirname + '/../bundleApp/Launcher.prc');
const SYS = fs.readFileSync(__dirname + '/../bundleApp/System.prc');
const PEN = 0xFF0000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

function boot(bytes, installed, seed, opts) {
  opts = opts || {};
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const vrun = virtualRun(cpu, palm, { base: 0 });
  if (seed) palm.importDataDbs(seed); // host snapshot carry-over
  launchApp(cpu, palm, bytes, { systemBytes: SYS, installedApps: installed,
    embeddedApps: opts.embedded || [] });
  // Resident-state carry-over, seeded before guest startup runs
  // in s.run() below (§4-207/§4-217/§4-233).
  if (opts.features) palm.importFeatures(opts.features);
  if (opts.regs) palm.importNotifyRegs(opts.regs);
  if (opts.openRes) palm.importOpenResDbs(opts.openRes);
  const s = {
    cpu, palm,
    run: vrun,
    tap(x, y) {
      cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
      s.run(600000);
      cpu.mem[PEN] = 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
      s.run(600000);
    },
    tapObj(id) {
      const o = palm.activeForm.objects.find(q => q.id === id);
      s.tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1));
    },
  };
  s.run(12000000);
  return s;
}

// DA Launcher ON registers for 'cbar' (and its own notify types)
// with a NULL callback: delivery is a sysAppLaunchCmdNotify launch.
const da = boot(DA, [DA]);
check('DA Launcher boots to its settings form',
  !!da.palm.activeForm && da.palm.activeForm.id === 1200);
da.tapObj(1201); // 動作中 (ON)
const regs = da.palm.exportNotifyRegs();
check('ON registers a resident cbar notification',
  regs.some(r => r.type === 0x63626172 && r.dbName === 'DA Launcher' && r.cb === 0),
  JSON.stringify(regs.map(r => r.type.toString(16))));
// ToDo 147 (§4-217): ON also leaves a resource database holding
// the command-bar icons (Tbmp/tSTR 981..983) open, expecting it
// to stay in the resource search chain inside other apps. The
// host carries open resource databases across the app switch;
// without that, the icon lookup missed in Memo Pad and the
// buttons fell back to a one-letter "D" label (three of them).
const openRes = da.palm.exportOpenResDbs();
check('ON leaves its icon resource database open',
  openRes.some(r => r.dbName === 'DA Launcher Temp DB'),
  JSON.stringify(openRes));

// Fresh Memo Pad instance (the host app-switch model): without the
// carry-over there is no DA icon; with it, the icon is added.
const memo = boot(MEMO, [MEMO, DA], da.palm.exportDataDbs(),
  { features: da.palm.exportFeatures(), regs, openRes });
check('registrations rebind in the new instance',
  memo.palm.notifyRegs.length === regs.length,
  'imported=' + memo.palm.notifyRegs.length);
check('icon resource database is back in the search chain',
  memo.palm._openResChain().some(d => d.name === 'DA Launcher Temp DB'),
  JSON.stringify(memo.palm._openResChain().map(d => d.name)));
memo.palm.pressCommandButton();
memo.run(3000000);
const bar = memo.palm.cmdBar;
const daBtn = bar && bar.buttons[0];
check('command bar in Memo Pad gains the DA Launcher icon',
  !!daBtn && daBtn.bitmapId === 981 && daBtn.resultType === 3 &&
  daBtn.result === 0x4A44616C, // ResultNotify 'JDal'
  JSON.stringify(bar && bar.buttons.map(b => b && b.bitmapId)));
// §4-217: the button must carry its real bitmap and name, not
// the fallback one-letter label. (The ink check below passed
// even on the fallback "D", which is how this slipped through.)
const daBm = daBtn && memo.palm._cmdBarBitmap(daBtn.bitmapId);
check('DA icon bitmap resolves and is visible',
  !!daBm && daBm.w === 16 && daBm.h === 13 &&
  memo.palm._cmdBarBitmapVisible(daBm),
  JSON.stringify(daBm && { w: daBm.w, h: daBm.h }));
check('DA button name is the real name, not a fallback letter',
  !!daBtn && daBtn.name.startsWith('DA') && daBtn.name.length > 2,
  JSON.stringify(daBtn && daBtn.name));
let ink = 0;
for (let y = 146; y < 160; y++)
  for (let x = 140; x < 160; x++)
    if (memo.palm._getVal(memo.palm._screenTarget(), x, y) === 255) ink++;
check('DA icon paints pixels in its slot', ink >= 20, 'ink=' + ink);
check('Memo Pad is unharmed by the foreign subcall',
  !!memo.palm.activeForm && memo.palm.activeForm.id === 1000 &&
  memo.palm.errorLog.length === 0 && memo.palm.trapLog.length === 0,
  JSON.stringify(memo.palm.errorLog));

// Tapping the icon broadcasts 'JDal' deferred; DA Launcher opens
// its DA list form (9900) inside Memo Pad's instance.
memo.tap(150, 152);
memo.run(3000000);
check('tapping the DA icon opens the DA list',
  !!memo.palm.activeForm && memo.palm.activeForm.id === 9900,
  'form=' + (memo.palm.activeForm && memo.palm.activeForm.id));
check('no errors after the DA list opens',
  memo.palm.errorLog.length === 0 && memo.palm.trapLog.length === 0,
  JSON.stringify(memo.palm.errorLog));

// Selecting the sample DA calls code inside the DA database
// (SimpleClock DA, installed by DA Launcher as runtime resources).
// The user reported a callback CPU fault here ("immediate op to
// An" in the stack area): the runtime resources were missing from
// the snapshot, so the DA database came back empty. Later the DA
// ran but never appeared (§4-213, ToDo 143): its form is a runtime
// resource (tFRM 9950) of the opened SimpleClock database, and
// FrmInitForm only searched the running app and System, so it
// returned NULL and the clock loop ran invisibly.
memo.tap(100, 152); // SimpleClock DA list item (1 DA: list window shrinks to the bottom, §4-236)
memo.run(3000000);
check('selecting the DA runs its code without a callback fault',
  memo.palm.errorLog.length === 0 && memo.palm.trapLog.length === 0,
  JSON.stringify(memo.palm.errorLog));
const clock = memo.palm.activeForm;
check('Simple Clock form actually appears',
  !!clock && clock.id === 9950 && clock.drawn &&
  clock.objects.some(o => o.type === 9 && o.text === 'Simple Clock'),
  'form=' + (clock && clock.id));
let clockInk = 0;
if (clock) {
  const t = memo.palm._screenTarget();
  for (let y = clock.bounds.y; y < clock.bounds.y + clock.bounds.h; y++)
    for (let x = clock.bounds.x; x < clock.bounds.x + clock.bounds.w; x++)
      if (memo.palm._getVal(t, x, y) === 255) clockInk++;
}
check('Simple Clock paints pixels', clockInk > 100, 'ink=' + clockInk);
// ToDo 146 (§4-216): the clock rebuilds its field text on every
// nilEvent update (MemHandleNew -> FldFreeMemory ->
// FldSetTextHandle). FldFreeMemory was a no-op, leaking one chunk
// and one master-pointer cell per update until MemHandleNew
// returned NULL and the DA crashed after a few minutes. The heap
// must stay flat across many update cycles.
const heapUsed = () => {
  let used = 0, n = 0;
  for (const b of memo.palm.heap.blocks) if (b.used) { used += b.size; n++; }
  return { used, n };
};
const heapBefore = heapUsed();
memo.run(60000000);
const heapAfter = heapUsed();
check('Simple Clock heap stays flat across update cycles',
  !!memo.palm.activeForm && memo.palm.activeForm.id === 9950 &&
  heapAfter.used <= heapBefore.used + 200 && heapAfter.n <= heapBefore.n + 5 &&
  memo.palm.errorLog.length === 0 && memo.palm.trapLog.length === 0,
  JSON.stringify({ heapBefore, heapAfter }) + ' ' +
  JSON.stringify(memo.palm.errorLog));
memo.tapObj(9951); // OK
memo.run(3000000);
check('OK returns to the Memo Pad list form',
  !!memo.palm.activeForm && memo.palm.activeForm.id === 1000 &&
  memo.palm.errorLog.length === 0 && memo.palm.trapLog.length === 0,
  'form=' + (memo.palm.activeForm && memo.palm.activeForm.id) +
  ' ' + JSON.stringify(memo.palm.errorLog));

// ToDo 194: the Launcher's command bar must gain the DA icon
// too. NotifyMgr.h: sysNotifyMenuCmdBarOpenEvent ('cbar') is
// "Sent by FormHandleEvent when a menuCmdBarOpenEvent passes
// through", so an app that intercepts the event in its main
// loop and calls MenuCmdBarDisplay itself never broadcasts it.
// The Parm Launcher did exactly that (info button only, no DA
// icon); it now adds its info button and passes the event to
// FrmDispatchEvent, whose default handling broadcasts 'cbar'
// and displays the bar.
{
  const s = boot(LAUNCHER, [LAUNCHER, DA], memo.palm.exportDataDbs(),
    { features: memo.palm.exportFeatures(),
      regs: memo.palm.exportNotifyRegs(),
      openRes: memo.palm.exportOpenResDbs() });
  s.palm.pressCommandButton();
  s.run(3000000);
  const btns = s.palm.cmdBar ? s.palm.cmdBar.buttons : [];
  const daB = btns.find(b => b && b.resultType === 3 &&
    b.result === 0x4A44616C);
  const infoB = btns.find(b => b && b.bitmapId === 10037);
  check('Launcher command bar gains the DA Launcher icon',
    !!daB && daB.bitmapId === 981,
    JSON.stringify(btns.map(b => b && b.bitmapId)));
  check('Launcher info button stays at the left end',
    !!infoB && btns[7] === infoB,
    JSON.stringify(btns.map(b => b && b.name)));
  const bm = daB && s.palm._cmdBarBitmap(daB.bitmapId);
  check('DA icon bitmap resolves in the Launcher',
    !!bm && s.palm._cmdBarBitmapVisible(bm),
    JSON.stringify(bm && { w: bm.w, h: bm.h }));
  check('no errors in the Launcher command-bar flow',
    s.palm.errorLog.length === 0 && s.palm.trapLog.length === 0,
    JSON.stringify(s.palm.errorLog));
}

// ToDo 150 (§4-220): the user's phone still faulted at startup
// ("immediate op to An @PC=0xefe28") although the fresh-state
// path above passes. The difference is persisted state: builds
// before §4-207 saved runtime-created resources as nothing, so
// the SimpleClock DA database (and the Temp DB) survived in the
// snapshot as empty shells. DA Launcher sees the database exists,
// never reinstalls it, and calls the missing code resource.
// importDataDbs must drop an empty-shell resource database so
// the owner recreates it (the §4-79 loss-artifact healing,
// resource-database form), while keeping real content.
{
  const bare = new PalmOS(new CPU68K());
  bare.importDataDbs({ v: 1, prefs: {}, dbs: [
    { name: 'ShellResDB', type: 'DAcc', creator: 'SCLk', resourceDb: true,
      appInfo: null, sortInfo: null, records: [] },
    { name: 'RealResDB', type: 'DAcc', creator: 'XXXX', resourceDb: true,
      appInfo: null, sortInfo: null, records: [],
      resources: [{ type: 'code', id: 1000,
        data: Buffer.from([0x4E, 0x75, 0, 0]).toString('base64') }] },
    { name: 'EmptyRecordDB', type: 'DATA', creator: 'memo',
      resourceDb: false, appInfo: null, sortInfo: null, records: [] },
  ] });
  const names = bare.databases.map(d => d.name);
  check('empty-shell resource database is dropped on restore',
    !names.includes('ShellResDB') && names.includes('RealResDB') &&
    names.includes('EmptyRecordDB'),
    JSON.stringify(names));
}
// End to end with the poisoned snapshot shape: strip every
// runtime resource from the snapshot Memo Pad just exported
// (the pre-§4-207 save), reload, turn DA Launcher ON again, and
// Simple Clock must be recreated and appear without the fault.
const poisoned = JSON.parse(JSON.stringify(memo.palm.exportDataDbs()));
for (const d of poisoned.dbs) delete d.resources;
const daP = boot(DA, [DA], poisoned);
daP.tapObj(1201); // ON: recreates the sample DA + Temp DB
const memoP = boot(MEMO, [MEMO, DA], daP.palm.exportDataDbs(),
  { features: daP.palm.exportFeatures(),
    regs: daP.palm.exportNotifyRegs(), openRes: daP.palm.exportOpenResDbs() });
memoP.palm.pressCommandButton();
memoP.run(3000000);
memoP.tap(150, 152); // DA icon
memoP.run(3000000);
memoP.tap(100, 152); // SimpleClock DA list item (shrunk window, §4-236)
memoP.run(3000000);
check('Simple Clock recovers from a poisoned empty-shell snapshot',
  !!memoP.palm.activeForm && memoP.palm.activeForm.id === 9950 &&
  memoP.palm.errorLog.length === 0 && memoP.palm.trapLog.length === 0,
  'form=' + (memoP.palm.activeForm && memoP.palm.activeForm.id) +
  ' ' + JSON.stringify(memoP.palm.errorLog));

// ToDo 162 (§4-233): returning to DA Launcher while resident
// must show ON selected. The marker is a RAM feature
// (JDal/2001 + JDal/2002); dropping the Feature Manager table
// on the app switch left the notifications working but the
// form showing OFF/Stopped.
const daBack = boot(DA, [DA, MEMO], memo.palm.exportDataDbs(),
  { features: memo.palm.exportFeatures(),
    regs: memo.palm.exportNotifyRegs(), openRes: memo.palm.exportOpenResDbs() });
const onObj = daBack.palm.activeForm.objects.find(o => o.id === 1201);
const offObj = daBack.palm.activeForm.objects.find(o => o.id === 1204);
check('returning to DA Launcher shows ON selected',
  !!daBack.palm.activeForm && daBack.palm.activeForm.id === 1200 &&
  onObj.value === 1 && !offObj.value &&
  daBack.palm.exportNotifyRegs().length > 0 &&
  daBack.palm.errorLog.length === 0 && daBack.palm.trapLog.length === 0,
  'ON=' + onObj.value + ' OFF=' + offObj.value +
  ' regs=' + daBack.palm.exportNotifyRegs().length);

// Turning DA Launcher OFF unregisters, so nothing carries over.
const da2 = boot(DA, [DA]);
da2.tapObj(1201); // ON
da2.tapObj(1204); // 停止中 (OFF)
check('OFF unregisters the resident notifications',
  da2.palm.exportNotifyRegs().length === 0,
  JSON.stringify(da2.palm.exportNotifyRegs()));

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
