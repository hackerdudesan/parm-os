'use strict';
require('./fixture-guard').need('testapp/Filez.prc');
/*
 * ToDo 198 (§4-272): abnormal-exit / app-error classification from
 * the 1,000,000-input monkey test.
 *
 * The one Parm-side cause: Saved Preferences ('sprf'/'psys') and
 * Unsaved Preferences ('pref'/'psys') did not exist as databases,
 * so FileZ's View Preferences searched in vain, opened a garbage
 * LocalID, and reported PrefForm.c:782 "Couldn't open record" for
 * over a thousand phantom resource indices per visit (82,482 of
 * 83,388 app errors). Both databases now exist as resource DBs
 * mirroring appPrefs (resource type = creator, ID = pref ID), are
 * excluded from snapshot export, and are rebuilt from prefs on
 * import. This test pins their presence, the mirror, the snapshot
 * round-trip without duplication, and a clean FileZ preferences
 * visit.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp, parseDbImage } = require('../prcloader.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const ROOT = path.join(__dirname, '..');
const SYS = fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'));
const PEN = 0xFF0000;

function driveFilez(palm, cpu) {
  const bytes = fs.readFileSync(path.join(ROOT, 'testapp/Filez.prc'));
  launchApp(cpu, palm, bytes, { systemBytes: SYS, installedApps: [bytes] });
  const run = virtualRun(cpu, palm, { base: 0 });
  run(20000000);
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, 80); cpu.w16(PEN + 4, 85);
  run(200000);
  cpu.mem[PEN] = 0; run(8000000);
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
driveFilez(palm, cpu);
const saved = palm.databases.find(d => d.name === 'Saved Preferences');
const unsaved = palm.databases.find(d => d.name === 'Unsaved Preferences');
check('Saved Preferences DB exists (sprf/psys, resource DB)',
  !!saved && saved.resourceDb &&
  saved.type === palm._fourcc('sprf') &&
  saved.creator === palm._fourcc('psys'));
check('Unsaved Preferences DB exists (pref/psys, resource DB)',
  !!unsaved && unsaved.resourceDb &&
  unsaved.type === palm._fourcc('pref') &&
  unsaved.creator === palm._fourcc('psys'));
check('FileZ View Preferences reports no app errors',
  palm.errorLog.length === 0, JSON.stringify(palm.errorLog));

// Mirror: a saved pref entry appears as a resource in Saved
// Preferences, an unsaved one in Unsaved Preferences.
palm.appPrefs.set(palm._fourcc('Filz') + '/0/s',
  { version: 1, bytes: new Uint8Array([1, 2, 3, 4]) });
palm.appPrefs.set(palm._fourcc('Filz') + '/1/u',
  { version: 1, bytes: new Uint8Array([5, 6]) });
palm._syncPrefsDbResources();
check('saved pref mirrored as Filz/0 resource',
  (saved.runtimeRes || []).some(r => r.type === 'Filz' && r.id === 0));
check('unsaved pref mirrored as Filz/1 resource',
  (unsaved.runtimeRes || []).some(r => r.type === 'Filz' && r.id === 1));

// Snapshot round-trip: prefs DBs are not exported as databases and
// are rebuilt exactly once on import.
const snap = palm.exportDataDbs();
check('snapshot does not export the prefs databases',
  !snap.dbs.some(d => /Preferences$/.test(d.name)));
const cpu2 = new CPU68K();
const palm2 = new PalmOS(cpu2);
palm2.importDataDbs(JSON.parse(JSON.stringify(snap)));
const saved2 = palm2.databases.filter(d => d.name === 'Saved Preferences');
check('import rebuilds Saved Preferences exactly once',
  saved2.length === 1 &&
  (saved2[0].runtimeRes || []).some(r => r.type === 'Filz' && r.id === 0));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails ? 1 : 0);
