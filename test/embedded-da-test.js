'use strict';
/*
 * ToDo 154 (§4-225): DA Launcher 5.0 (English edition, appl/JDal)
 * and acWord Count (DAcc/acWC) ship as preinstalled (embedded)
 * apps, like Amida de Go and J-DOC Reader. The user supplied both
 * .prc files; they live in bundleApp/, which build.js scans
 * whole (tools/bundle-apps.js), so the page registers
 * them on every boot and never stores them in parmos.apps.v1. A
 * user-installed database with the same type and creator still
 * shadows the embedded copy (template.html rebuildInstalledList,
 * the general mechanism for every embedded app).
 *
 * Pinned here:
 *   - build.js embeds both files under their labels
 *   - the Launcher grid gains DA Launcher (9 appl entries, exactly
 *     3 rows, no scrolling); the DAcc database is registered but
 *     does not appear in the grid (the grid lists 'appl' only)
 *   - the English DA Launcher boots to its settings form, Running
 *     registers the resident notifications, and from Memo Pad the
 *     command bar DA list offers the bundled acWord Count, whose
 *     dialog opens without errors
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp, parseDbImage } = require('../prcloader.js');

const ROOT = path.join(__dirname, '..');
const SYS = fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'));
const DA = fs.readFileSync(path.join(ROOT, 'bundleApp/DALauncher.prc'));
const WC = fs.readFileSync(path.join(ROOT, 'bundleApp/AcWordCount.prc'));
const MEMO = fs.readFileSync(path.join(ROOT, 'bundleApp/MemoPad.prc'));
const PEN = 0xFF0000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

// The bundleApp/ directory scan embeds both (no individual
// enumeration in build.js), in legacy bundle order.
const { collectBundleApps } = require('../tools/bundle-apps.js');
const bundle = collectBundleApps(path.join(ROOT, 'bundleApp'));
// DA Launcher was a remote (download) app under ToDo 495;
// user decision 2026-12-24 preinstalls it again (internal
// 369), so the scan embeds it and the remote catalog no
// longer lists it. acWord Count stays embedded.
check('bundle scan embeds DA Launcher, not remote',
  bundle.apps.some(a => a.file === 'DALauncher.prc' && a.displayName === 'DALauncher') &&
  !bundle.remote.some(a => a.file === 'DALauncher.prc'),
  bundle.apps.map(a => a.displayName).join(', '));
check('bundle scan embeds acWord Count',
  bundle.apps.some(a => a.file === 'AcWordCount.prc' && a.displayName === 'acWord Count'),
  bundle.apps.map(a => a.displayName).join(', '));
const daInfo = parseDbImage(new Uint8Array(DA));
const wcInfo = parseDbImage(new Uint8Array(WC));
check('DA Launcher header is appl/JDal',
  daInfo.name === 'DA Launcher' && daInfo.type === 'appl' && daInfo.creator === 'JDal',
  JSON.stringify({ name: daInfo.name, type: daInfo.type, creator: daInfo.creator }));
check('acWord Count header is DAcc/acWC',
  wcInfo.name === 'acWord Count' && wcInfo.type === 'DAcc' && wcInfo.creator === 'acWC',
  JSON.stringify({ name: wcInfo.name, type: wcInfo.type, creator: wcInfo.creator }));

function boot(bytes, installed, opts) {
  opts = opts || {};
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const vrun = virtualRun(cpu, palm, { base: 0 });
  if (opts.seed) palm.importDataDbs(opts.seed);
  launchApp(cpu, palm, bytes, {
    systemBytes: SYS, installedApps: installed,
    embeddedApps: opts.embedded || [],
  });
  // Host carry-over (§4-207/§4-217/§4-233): launchApp only loads
  // code and registers databases; guest startup runs in s.run()
  // below, so seeding here is before the app reads resident state.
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

// The embedded set in build (legacy bundle) order, exactly as
// the page registers it. ToDo 604: the four PIM apps are
// initial download apps, so the device set below adds their
// bytes as user-installed apps (installedList), which is how
// the page registers them after the startup download. DA
// Launcher itself is embedded again.
const embedded = bundle.apps.map(a => a.bytes);
const downloadedPim = ['Datebook.prc', 'MemoPad.prc', 'ToDo.prc',
  'AddressBook.prc'].map(f => new Uint8Array(
    fs.readFileSync(path.join(ROOT, 'bundleApp', f))));
const installed = [...embedded, ...downloadedPim];
const launcherBytes = bundle.apps.find(a => a.file === 'Launcher.prc').bytes;

// Launcher grid: 6 appl entries (Launcher itself and the DAcc
// database excluded; DA Launcher preinstalled again
// 2026-12-24; ClockHack is an initial-download app, ToDo 648,
// not embedded), in display-name order (ToDo 508).
const launcher = boot(launcherBytes, installed, { embedded });
const count = launcher.cpu.r16(0x530A0);
const names = [];
for (let i = 0; i < count; i++) {
  let t = '';
  for (let j = 0; j < 32; j++) {
    const c = launcher.cpu.r8(0x54000 + i * 44 + 12 + j);
    if (!c) break;
    t += String.fromCharCode(c);
  }
  names.push(t);
}
check('grid holds 6 appl entries in 2 rows (DA Launcher preinstalled)',
  count === 6 && launcher.cpu.r16(0x530A2) === 2 && launcher.cpu.r16(0x530A8) === 0,
  'count=' + count + ' rows=' + launcher.cpu.r16(0x530A2) + ' ' + JSON.stringify(names));
check('grid entries are in display-name order (ToDo 508)',
  JSON.stringify(names) === JSON.stringify(
    ['Address2', 'DALauncher', 'Date2', 'Memo2', 'Prefs', 'ToDo2']),
  JSON.stringify(names));
check('acWord Count is registered but not in the grid',
  launcher.palm.databases.some(d => d.name === 'acWord Count' && d.creator === 0x61635743)
    && !names.includes('acWord Count'),
  JSON.stringify(names));
check('no errors in the Launcher', launcher.palm.errorLog.length === 0
  && launcher.palm.trapLog.length === 0, JSON.stringify(launcher.palm.errorLog));

// English DA Launcher: settings form, Running registers resident
// notifications; Memo Pad then offers the bundled DA.
const da = boot(DA, installed, { embedded });
check('DA Launcher 5.0 settings form is up',
  !!da.palm.activeForm && da.palm.activeForm.id === 1200
    && da.palm.activeForm.objects.some(o => o.text === 'DA Launcher 5.0'),
  'form=' + (da.palm.activeForm && da.palm.activeForm.id));
da.tapObj(1201); // Running
const regs = da.palm.exportNotifyRegs();
check('Running registers resident notifications', regs.length > 0,
  'regs=' + regs.length);

const memo = boot(MEMO, installed, { embedded, seed: da.palm.exportDataDbs(),
  features: da.palm.exportFeatures(), regs,
  openRes: da.palm.exportOpenResDbs() });
const nw = memo.palm.activeForm.objects.find(o => o.type === 1 && o.text === 'New');
memo.tap(nw.bounds.x + (nw.bounds.w >> 1), nw.bounds.y + (nw.bounds.h >> 1));
memo.run(1000000);
check('memo edit form is up',
  !!memo.palm.activeForm && memo.palm.activeForm.id === 1100,
  'form=' + (memo.palm.activeForm && memo.palm.activeForm.id));
memo.palm.pressCommandButton();
memo.run(3000000);
memo.tap(150, 152); // DA Launcher icon (rightmost slot)
memo.run(3000000);
const list = memo.palm.activeForm;
const lst = list && list.objects.find(o => o.items);
check('DA list offers the bundled acWord Count',
  !!list && list.id === 9900 && !!lst && lst.items.includes('acWord Count'),
  JSON.stringify(lst && lst.items));
const row = lst ? lst.items.indexOf('acWord Count') : -1;
if (lst && row >= 0)
  memo.tap(lst.bounds.x + 27, lst.bounds.y + row * 11 + 5);
memo.run(3000000);
check('acWord Count dialog opens',
  !!memo.palm.doDialog && !!memo.palm.activeForm && memo.palm.activeForm.id === 9000,
  'form=' + (memo.palm.activeForm && memo.palm.activeForm.id));
check('no errors through the bundled DA flow',
  memo.palm.errorLog.length === 0 && memo.palm.trapLog.length === 0,
  JSON.stringify(memo.palm.errorLog));

// ToDo 162 (§4-233): returning to DA Launcher while it is still
// resident must show Running, not Stopped. The running marker is
// a RAM feature (JDal/2001 + JDal/2002, measured); Parm carried
// the notification registrations across the app switch (§4-207)
// but dropped the Feature Manager table, so the form read the
// missing marker and selected Stopped while the command-bar
// icon kept working.
const daBack = boot(DA, installed, { embedded,
  seed: memo.palm.exportDataDbs(), features: memo.palm.exportFeatures(),
  regs: memo.palm.exportNotifyRegs(), openRes: memo.palm.exportOpenResDbs() });
const runningObj = daBack.palm.activeForm.objects.find(o => o.id === 1201);
const stoppedObj = daBack.palm.activeForm.objects.find(o => o.id === 1204);
check('returning to DA Launcher shows Running selected',
  !!daBack.palm.activeForm && daBack.palm.activeForm.id === 1200 &&
  runningObj.value === 1 && !stoppedObj.value &&
  daBack.palm.exportNotifyRegs().length > 0,
  'Running=' + runningObj.value + ' Stopped=' + stoppedObj.value +
  ' regs=' + daBack.palm.exportNotifyRegs().length);
daBack.tapObj(1204); // Stopped
check('Stopped unregisters and clears the running marker',
  daBack.palm.exportNotifyRegs().length === 0 &&
  !daBack.palm.features.has('1245995372/2001') &&
  daBack.palm.errorLog.length === 0 && daBack.palm.trapLog.length === 0,
  'regs=' + daBack.palm.exportNotifyRegs().length +
  ' features=' + JSON.stringify([...daBack.palm.features]));
daBack.tapObj(1201); // Running again
check('Running again re-registers without errors',
  daBack.palm.exportNotifyRegs().length > 0 &&
  daBack.palm.features.has('1245995372/2001') &&
  daBack.palm.errorLog.length === 0 && daBack.palm.trapLog.length === 0,
  'regs=' + daBack.palm.exportNotifyRegs().length);

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
