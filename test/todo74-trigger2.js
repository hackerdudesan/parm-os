'use strict';
/*
 * ToDo 74 investigation, part 6: which other edits rescan?
 * On baseline data: (1) Details open + OK with NO change,
 * (2) tapping a row's completion checkbox, (3) Details + category
 * change + OK. Count after each.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp } = require(path.join(BASE, 'prcloader.js'));
const EXPORT = require('./local-specimen').needLocal(
  'user storage Export',
  require('./local-specimen').userExport(), 'PARMOS_USER_EXPORT');
const REPL = require('./local-specimen').needLocal(
  'replacement-PIM working copies',
  require('./local-specimen').replacementPimDir(), 'PARMOS_REPLACEMENT_PIM');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/System.prc')));
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/Launcher.prc')));
const todoBytes = new Uint8Array(fs.readFileSync(REPL + 'replacement/ToDoList2.prc'));
const installed = [launcherBytes, todoBytes];
const baseSnap = JSON.parse(JSON.parse(fs.readFileSync(EXPORT, 'utf8')).localStorage['parmos.dbs.v1']);
const PEN = 0xFF0000;

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.evtRateLimit = false;
palm.importDataDbs(JSON.parse(JSON.stringify(baseSnap)));
launchApp(cpu, palm, todoBytes, { systemBytes, installedApps: installed });
function run(n) { let i = 0; while (i < n && !cpu.halted && !palm.appExited && !cpu.error) { cpu.step(); i++; } }
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(x, y, true); run(s || 400000); setPen(x, y, false); run(s || 600000); }
const count = () => palm.errorLog.filter(e => (e.detail || '').includes('ToDoDB.c')).reduce((a, e) => a + (e.count || 1), 0);
const ctlByText = (form, text) => form && form.objects.find(o => o.type === 1 && (o.text || '') === text);
const tapCtl = (o, s) => { if (o) tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s); };
const step = (label) => console.log(label + ': count=' + count() + ' form=' + (palm.activeForm && palm.activeForm.id));

run(8000000);
step('launch');

// 1. Details + OK, no change.
tap(60, 24, 400000); run(500000);
tapCtl(ctlByText(palm.activeForm, 'Details...'), 600000); run(1000000);
tapCtl(ctlByText(palm.activeForm, 'OK'), 600000); run(1500000);
step('Details OK (no change)');

// 2. Completion checkbox of row 0 (leftmost column of the table).
tap(7, 24, 500000); run(1000000);
step('after checkbox tap on row 0');

// 3. Details + category change (popup 1211 @61,90 -> list -> pick a
//    different category row), then OK.
tap(60, 24, 400000); run(500000);
tapCtl(ctlByText(palm.activeForm, 'Details...'), 600000); run(1000000);
{
  const pop = palm.activeForm && palm.activeForm.objects.find(o => o.id === 1211);
  if (pop) { tap(pop.bounds.x + 30, pop.bounds.y + 6, 600000); run(1000000); }
  step('after category popup open');
  tap(90, 40, 600000); run(1000000); // a category row in the popup list
  step('after category pick');
}
tapCtl(ctlByText(palm.activeForm, 'OK'), 600000); run(1500000);
step('Details category change + OK');
console.log('done');
