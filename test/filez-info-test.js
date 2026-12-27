'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
// The Filez fixture lives outside the repo; guard and body must
// resolve the SAME absolute path. The body used to read a relative
// ../../user/files/... path, which only coincided with the guard
// path when the repo sat at ~/workspace/palm-emu; in the Dudes
// degrade layout (degrade/palm-emu) it pointed at degrade/user/
// files and died with ENOENT (2026-12-25 rerun).
const FILEZ_PATH = process.env.HOME + '/workspace/user/files/Filez_2_ewx9.prc';
require('./fixture-guard').need('testapp/Hanoi.prc', 'testapp/Froggy.prc', FILEZ_PATH);
/*
 * ToDo 71: Filez showed almost no database information because its
 * startup census hit unimplemented traps. Measured on the v122 build
 * with the genuine Filez PRC (user-supplied, creator 'Filz'):
 *
 *   - launch: the error log gained "MemNumCards ($A03A)" and
 *     "MemNumRAMHeaps ($A008)" unimplemented-trap entries (Filez calls
 *     MemNumCards 4x and MemNumRAMHeaps 9x while building its card
 *     overview; every call failed and returned 0 -- no cards, no RAM
 *     heaps);
 *   - opening the database list (form 3000) added a further
 *     unimplemented trap, "trap_A3AA" -- TblGetItemPtr (Table.h:
 *     MemPtr TblGetItemPtr(const TableType *tableP, Int16 row,
 *     Int16 column); CoreTraps.h sysTrapTblGetItemPtr = $A3AA),
 *     which Filez uses to read its list cells back.
 *
 * This suite pins the fixed behaviour on the same binary: Filez
 * launches to its overview (form 2200), the census calls succeed,
 * the database list (form 3000) and the details view (form 2500)
 * open, and the error log / trap log stay empty throughout.
 *
 * Note on scope: in this bare five-database environment Filez's
 * custom-drawn list renders its header and buttons but no name rows
 * on either build, and it issues no Dm enumeration call in this
 * drive -- the rows could not be verified headlessly. What this
 * batch fixes and pins is that the calls Filez actually makes no
 * longer fail as unimplemented traps.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
let censusCalls = 0;
for (const w of [0xA03A, 0xA008]) {
  const orig = palm.traps[w];
  if (orig) palm.traps[w] = (os) => { censusCalls++; return orig(os); };
}
launchApp(cpu, palm, fs.readFileSync(FILEZ_PATH), {
  systemBytes: fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc')),
  installedApps: [
    fs.readFileSync(path.join(__dirname, '../testapp/Hanoi.prc')),
    fs.readFileSync(path.join(__dirname, '../testapp/Froggy.prc')),
  ],
});
const PEN = 0xFF0000;
const vrun = virtualRun(cpu, palm);
function run(n) { try { vrun(n); } catch (e) { cpu.error = e.message; } }
function tap(x, y) {
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  run(200000);
  cpu.mem[PEN] = 0;
  run(6000000);
}

run(30000000);
check('Filez reaches its overview form (2200)', !!palm.activeForm && palm.activeForm.id === 2200,
  'form=' + (palm.activeForm && palm.activeForm.id));
check('no CPU error', !cpu.error, cpu.error || '');
check('Filez exercised the card census traps at startup', censusCalls > 0, censusCalls + ' calls');
check('launch logged no errors (was: MemNumCards / MemNumRAMHeaps unimplemented)',
  palm.errorLog.length === 0, JSON.stringify(palm.errorLog));
check('launch hit no unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
check('the environment has databases for Filez to list',
  palm.databases.length >= 5, palm.databases.map(d => d.name).join(', '));

tap(80, 33); // first card panel -> database list
check('the database list form (3000) opens', !!palm.activeForm && palm.activeForm.id === 3000,
  'form=' + (palm.activeForm && palm.activeForm.id));
{
  const texts = (palm.activeForm ? palm.activeForm.objects : []).map(o => o.text);
  check('the list shows its Filename / Size headers', texts.includes('Filename') && texts.includes('Size'),
    JSON.stringify(texts));
}
check('opening the list logged no errors (was: TblGetItemPtr $A3AA unimplemented)',
  palm.errorLog.length === 0, JSON.stringify(palm.errorLog));
check('opening the list hit no unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));

tap(60, 36);  // select the first row
tap(60, 152); // Details button
check('the details form (2500) opens', !!palm.activeForm && palm.activeForm.id === 2500,
  'form=' + (palm.activeForm && palm.activeForm.id));
check('the whole drive logged no errors', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));
check('the whole drive hit no unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
