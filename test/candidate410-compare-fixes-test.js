'use strict';
/*
 * Candidate 410: comparison-test (internal 409 rotation40)
 * difference follow-ups GTA and PiFrac.
 *
 * GTA showed a Failure alert "Too many records for vector
 * table!" where the reference shows the title screen. Its data
 * .pdb files carry record attr 0x60 (dirty|busy) on every
 * record. Busy (dmRecAttrBusy, DataMgr.h) is transient -- it
 * marks a record a running app has gotten for writing -- so an
 * image install must not preserve it: Parm did, GTA's first
 * DmGetRecord scan returned NULL for every record, its vector
 * table was sized one slot short (the 41,830-byte lang record
 * splits into two vectors), and filling it hit the fatal.
 * The fix clears busy on every database-image install path
 * (host .pdb registration, DmCreateDatabaseFromImage, ExgDBRead).
 *
 * PiFrac exited silently after "Loading data ..." where the
 * reference proceeds. It seeds SysRandom('hlp0') and XOR-
 * checksums its tSTL resources against a built-in table; the
 * interim xorshift32 generator failed the checksum. SysRandom
 * now runs the hardware LCG (see sys-random-test.js for the
 * reference-measured sequence), so PiFrac reaches its event
 * loop.
 */
require('./fixture-guard').need(
  'testapp/GTA.prc', 'testapp/GTPGMDAT.pdb', 'testapp/GTPM_UK.pdb',
  'testapp/PiFrac.prc');
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const ROOT = path.join(__dirname, '..');
const SYS = new Uint8Array(fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc')));
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function launch(file, dataFiles, steps) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm._setScreenMode(8, true);
  const bytes = new Uint8Array(fs.readFileSync(path.join(ROOT, file)));
  const embedded = [bytes, ...(dataFiles || []).map(f =>
    new Uint8Array(fs.readFileSync(path.join(ROOT, f))))];
  launchApp(cpu, palm, bytes,
    { systemBytes: SYS, installedApps: embedded, embeddedApps: embedded });
  for (let i = 0; i < steps && !cpu.halted && !palm.appExited; i++) {
    try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
  }
  return { cpu, palm };
}

// GTA: no Failure alert, reaches its title form; the installed
// data records keep dirty but not busy.
{
  const { cpu, palm } = launch('testapp/GTA.prc',
    ['testapp/GTPGMDAT.pdb', 'testapp/GTPM_UK.pdb'], 2000000);
  check('GTA reaches title form without Failure alert',
    !palm.alert && !palm.appExited && !cpu.error &&
    palm.activeForm && palm.activeForm.id === 9997,
    'form=' + (palm.activeForm && palm.activeForm.id) +
    ' alert=' + (palm.alert && palm.alert.title));
  // (After GTA runs, its vector records are legitimately busy
  // again -- it holds them gotten. The install-time state is
  // checked separately below, before any app touches them.)
}
// Install-time state: register the same .pdb files alongside an
// unrelated app and inspect the records before GTA runs.
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const memo = new Uint8Array(fs.readFileSync(path.join(ROOT, 'bundleApp/MemoPad.prc')));
  const embedded = [memo,
    new Uint8Array(fs.readFileSync(path.join(ROOT, 'testapp/GTPGMDAT.pdb'))),
    new Uint8Array(fs.readFileSync(path.join(ROOT, 'testapp/GTPM_UK.pdb')))];
  launchApp(cpu, palm, memo,
    { systemBytes: SYS, installedApps: embedded, embeddedApps: embedded });
  const data = palm.databases.find(d => d.name === 'Gtpm data (c)');
  const lang = palm.databases.find(d => d.name === 'Gtpm - UK');
  check('installed .pdb records: busy cleared, dirty kept',
    !!data && !!lang &&
    data.records.every(r => r.attr === 0x40) &&
    lang.records.every(r => r.attr === 0x40),
    'data attr0=0x' + (data && data.records[0].attr.toString(16)) +
    ' lang attr0=0x' + (lang && lang.records[0].attr.toString(16)));
}

// PiFrac: checksum passes, reaches the event loop instead of
// exiting after "Loading data ...".
{
  const { cpu, palm } = launch('testapp/PiFrac.prc', [], 2000000);
  const evt = palm.callCounts.get(0xA11D) || 0; // EvtGetEvent
  check('PiFrac reaches EvtGetEvent loop (SysRandom checksum passes)',
    !palm.appExited && !cpu.error && evt > 0,
    'exited=' + palm.appExited + ' EvtGetEvent x' + evt);
}

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
