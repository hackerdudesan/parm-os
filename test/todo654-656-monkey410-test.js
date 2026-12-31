'use strict';
/*
 * ToDos 654-656 (internal 410 monkey errors, 550,000/1,000,000):
 *
 * 654: a command-bar notify already dispatched into the resident
 * pendingNotifications queue (outgoing FrmCloseAllForms during
 * the HOME handshake) leaked into the next app, opening the DA
 * list over its unloaded form (Mankind abnormal exits 8,
 * HitoNuri ArithmeticException 39). Command-bar notifications
 * are tagged source:'cmdbar' and dropped at resetAppSession
 * and resident export; guest deferred notifications carry.
 *
 * 655: monkey driver appStop handshake truncated exit saves of
 * apps parked in SysTaskDelay (HitoNuri StringIndexOutOfBounds
 * 344) -- covered by the seed replay in the work record; here
 * we pin the driver source carries the wait-advance loop.
 *
 * 656: pruned System menu bars MBAR 10100/10200/10400 restored
 * as substitutes (BrainForest note form 1500 references 10200
 * Edit/Options; otherErrors missing 2). _parseMenuBar and
 * DmGetResource both return the bar; no missing record fires.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp, parsePrc, parseDbImage } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const ROOT = path.join(__dirname, '..');
const SYS = fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'));
const MEMO = fs.readFileSync(path.join(ROOT, 'bundleApp/MemoPad.prc'));
const DA = fs.readFileSync(path.join(ROOT, 'bundleApp/DALauncher.prc'));
const REMOVED = JSON.parse(fs.readFileSync(
  path.join(ROOT, 'testapp/real/NotIncludedResources.json'), 'utf8'));
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

// 654: dispatched cmd-bar notify dropped at reset + export,
// guest deferred notification kept.
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm._setScreenMode(8, true);
  const run = virtualRun(cpu, palm, { base: 0 });
  const OPTS = { systemBytes: SYS, removedSysRes: REMOVED,
    installedApps: [MEMO, DA], embeddedApps: [MEMO] };
  launchApp(cpu, palm, MEMO, OPTS);
  run(12000000);
  palm.pendingNotifications =
    [{ type: 0x74657374, bytes: new Uint8Array(4) }]; // guest deferred
  palm._cmdBarFeedback('Launch DA', { kind: 'notify', type: 0x4A44616C });
  palm._cmdBarClose(true); // feedback expiry / overlay close dispatch
  check('654: cmd-bar notify dispatched with source tag',
    palm.pendingNotifications.length === 2 &&
    palm.pendingNotifications[1].source === 'cmdbar');
  const exported = palm.exportResidentState();
  check('654: resident export drops cmd-bar notify, keeps guest',
    exported.system.pendingNotifications.length === 1 &&
    exported.system.pendingNotifications[0].type === 0x74657374);
  const resetOpts = {
    installedPrCs: OPTS.installedApps.map(b => parseDbImage(new Uint8Array(b))),
    nextPrc: parsePrc(new Uint8Array(MEMO)),
    systemPrc: parsePrc(new Uint8Array(SYS)),
  };
  const reset = palm.resetAppSession(resetOpts);
  check('654: resetAppSession drops cmd-bar notify, keeps guest',
    reset.ok && palm.pendingNotifications.length === 1 &&
    palm.pendingNotifications[0].type === 0x74657374,
    JSON.stringify(reset.reasons));
}

// 655: driver handshake advances virtual clock past blocking waits.
{
  const src = fs.readFileSync(path.join(ROOT, 'test/monkey-multi-app.js'), 'utf8');
  check('655: monkey handshake waits out wakeOnEvent=false waits',
    /ToDo 655/.test(src) && /appStopWaited/.test(src) &&
    /vnow = palm\.timedWait\.deadline/.test(src));
}

// 656: substitute menu bars parse with expected items, and
// DmGetResource returns a handle; no missing record.
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm._setScreenMode(8, true);
  const run = virtualRun(cpu, palm, { base: 0 });
  launchApp(cpu, palm, MEMO, { systemBytes: SYS, removedSysRes: REMOVED,
    installedApps: [MEMO], embeddedApps: [MEMO] });
  run(12000000);
  const bar10200 = palm._parseMenuBar(10200);
  const titles = bar10200 && bar10200.pulldowns.map(p => p.title);
  const optItems = bar10200 && bar10200.pulldowns[1] &&
    bar10200.pulldowns[1].items.map(i => i.id + ':' + i.text);
  check('656: MBAR 10200 is Edit / Options with Font+Phone Lookup',
    JSON.stringify(titles) === JSON.stringify(['Edit', 'Options']) &&
    JSON.stringify(optItems) ===
      JSON.stringify(['10200:Font', '10201:Phone Lookup']),
    JSON.stringify({ titles, optItems }));
  const editIds = bar10200.pulldowns[0].items.map(i => i.id);
  check('656: MBAR 10200 Edit items are system 10000-10004',
    JSON.stringify(editIds) ===
      JSON.stringify([10000, 10001, 10002, 10003, 10004]));
  for (const id of [10100, 10400]) {
    const bar = palm._parseMenuBar(id);
    check('656: MBAR ' + id + ' is Edit-only',
      !!bar && bar.pulldowns.length === 1 &&
      bar.pulldowns[0].title === 'Edit');
  }
  const cell = palm._getResource(palm._fourcc('MBAR'), 10200, null);
  check('656: DmGetResource MBAR 10200 returns a handle', !!cell);
  const missing = (palm.errorLog || []).filter(e =>
    JSON.stringify(e).includes('MBAR 10200'));
  check('656: no missing MBAR 10200 record', missing.length === 0,
    JSON.stringify(missing));
  check('656: MBAR 10100/10200/10400 left the not-included list',
    !('MBAR 10100' in REMOVED) && !('MBAR 10200' in REMOVED) &&
    !('MBAR 10400' in REMOVED) && Object.keys(REMOVED).length === 183);
}

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
