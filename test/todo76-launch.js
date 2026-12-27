'use strict';
/*
 * ToDo 76 investigation, part 3 (NOT a pin test).
 * OS-level launch evidence: build a PalmOS instance the way
 * launchApp does (installed apps registered in specimen order),
 * then launch BigClock and step the CPU; compare poisoned
 * (PNG present) vs control (no PNG). Also launches the Launcher
 * itself in the poisoned instance to show it boots but cannot
 * materialize icons.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp } = require(path.join(BASE, 'prcloader.js'));

const EXPORT = require('./local-specimen').needLocal(
  'poisoned-storage specimen Export',
  require('./local-specimen').specimenExport(), 'PARMOS_SPECIMEN_EXPORT');
const expFile = JSON.parse(fs.readFileSync(EXPORT, 'utf8'));
const appsObj = JSON.parse(expFile.localStorage['parmos.apps.v1']);
const dbsSnap = JSON.parse(expFile.localStorage['parmos.dbs.v1']);
const pngBytes = new Uint8Array(Buffer.from(appsObj.apps[0].b64, 'base64'));
const bigBytes = new Uint8Array(Buffer.from(appsObj.apps[1].b64, 'base64'));
const systemBytes = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/System.prc')));
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/Launcher.prc')));

function heapFree(palm) {
  return palm.heap.blocks.filter(b => !b.used).reduce((a, b) => a + b.size, 0);
}
function tryLaunch(name, appBytes, installed, seedDbs) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  if (seedDbs) palm.importDataDbs(JSON.parse(JSON.stringify(dbsSnap)));
  let info = null, launchErr = null;
  try {
    info = launchApp(cpu, palm, appBytes, { systemBytes, installedApps: installed });
  } catch (e) { launchErr = e.message; }
  let steps = 0;
  const MAX = 6000000;
  while (steps < MAX && !cpu.halted && !palm.appExited && !cpu.error) { cpu.step(); steps++; }
  console.log('--- launch ' + name + ' | installed=[' + installed.map(b => b.length).join(',') + ']');
  console.log('  launchApp error: ' + launchErr + '  warnings: ' + (info ? JSON.stringify(info.warnings) : '-'));
  console.log('  after ' + steps + ' steps: appExited=' + palm.appExited + ' cpu.halted=' + cpu.halted +
    ' cpu.error=' + cpu.error + ' fatalStop=' + palm.fatalStop + ' PC=0x' + cpu.pc.toString(16));
  console.log('  heapFree=' + heapFree(palm) + ' errorLog=' + JSON.stringify(palm.errorLog.map(e => e.kind + ':' + e.detail + 'x' + e.count)));
  return { palm, cpu, steps };
}

// Poisoned: installed order as on the device (embedded set is
// heap-neutral; the user apps are PNG then BigClock).
tryLaunch('BigClock (POISONED: PNG registered first)', bigBytes, [pngBytes, bigBytes], true);
tryLaunch('BigClock (control: no PNG)', bigBytes, [bigBytes], true);
tryLaunch('Launcher (POISONED)', launcherBytes, [pngBytes, bigBytes], true);
tryLaunch('Launcher (control)', launcherBytes, [bigBytes], true);
console.log('done');
