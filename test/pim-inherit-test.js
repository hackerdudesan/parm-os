'use strict';
/* §4-87 (ToDo 2): the four built-in PIM apps were replaced with the
 * user-supplied PRC set (Address2 / Datebook2 / ToDoList2 / MemoPad2,
 * same creators addr/date/todo/memo). This test pins two things:
 *  1. Each replacement app boots fresh to its main form (1000) with
 *     no unimplemented traps and no CPU errors.
 *  2. Data databases created by the PREVIOUS (reference OS 3.5) apps
 *     open in the replacement apps and list/edit correctly. The
 *     fixture test/fixtures/pim-legacy-snapshot.json is an
 *     exportDataDbs() snapshot produced by the reference apps
 *     themselves (Memo/Address/Datebook records created through
 *     their UIs; the ToDo records were seeded in the documented
 *     record format and normalized by the reference To Do app), i.e.
 *     exactly what a user's localStorage holds across the upgrade.
 * Table text items are drawn by the manager internally (they never
 * reach the WinDrawChars trap), so "listed" is verified through the
 * row edit field / drawn strings of custom draw procs, as in
 * memo-list-test and datebook-dayview-test. */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const D = __dirname + '/../bundleApp/';
const SYS = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const FIXTURE = JSON.parse(fs.readFileSync(__dirname + '/fixtures/pim-legacy-snapshot.json', 'utf8'));
// The fixture's legacy Date Book appointment is dated 2026-11-28 and
// the day view opens on "today", which TimGetSeconds derives from
// the one clock (ToDo 439: palm.nowFn in tests). Pin the virtual
// clock base to the fixture's date so the test is deterministic
// whenever it runs. (§4-97 triage: unpinned, this test only passed
// on 2026-11-28 UTC -- a latent failure on every code version.)
const FIXTURE_NOW = Date.UTC(2026, 10, 28, 12, 0, 0);
const PEN = 0xFF0000;
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

function makeEnv(seed) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  if (seed) palm.importDataDbs(JSON.parse(JSON.stringify(seed)));
  const api = { cpu, palm };
  api.run = virtualRun(cpu, palm, { base: FIXTURE_NOW });
  api.setPen = (x, y, down) => { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  api.tap = (x, y, s) => { api.setPen(x, y, true); api.run(s || 300000); api.setPen(x, y, false); api.run(s || 300000); };
  api.ctlByText = (form, text) => form && form.objects.find(o => o.type === 1 && (o.text || '') === text);
  api.tapCtl = (o, s) => { if (o) api.tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s); };
  api.fid = () => palm.activeForm ? palm.activeForm.id : null;
  api.launch = (file) => launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + file)), { systemBytes: SYS });
  api.drawnStrings = () => {
    const draws = [];
    const orig = palm.traps[0xA220];
    palm.traps[0xA220] = (os) => { draws.push(os.readStr(os.a32(0), os.a16(4))); return orig(os); };
    // §4-103: un-park before the direct draw (see memo-list-test):
    // under the EvtGetEvent pacing the idle app is parked in a
    // no-event wait at almost any observation point, and the form
    // draw's callbacks cannot execute while the CPU is suspended,
    // so the capture would stay empty. Settle, then resolve the
    // pending wait on the virtual clock and draw before the app
    // can park again.
    api.run(300000);
    api.run.unpark();
    if (palm.activeForm) palm._drawForm(palm.activeForm);
    palm.traps[0xA220] = orig;
    return draws;
  };
  api.tblEditText = () => {
    const f = palm._formById(1000);
    const t = f && f.objects.find(o => o.table);
    return t && t.table.editField ? palm._fldText(t.table.editField) : '';
  };
  api.noTraps = (label) => check(label + ': no unimplemented traps / cpu errors', palm.trapLog.length === 0 && !cpu.error,
    JSON.stringify(palm.trapLog.map(t => t.name)) + ' ' + (cpu.error || ''));
  return api;
}

// ---------- 1. fresh boot of each replacement app ----------
for (const file of ['AddressBook.prc', 'Datebook.prc', 'ToDo.prc', 'MemoPad.prc']) {
  const e = makeEnv(null);
  e.launch(file); e.run(20000000);
  check(file + ': fresh boot to main form 1000', e.fid() === 1000, 'form=' + e.fid());
  e.noTraps(file + ' fresh');
}

// ---------- 2. legacy data inheritance ----------
// Memo Pad: list draws the legacy titles; the editor shows the text.
{
  const vm = makeEnv(FIXTURE);
  vm.launch('MemoPad.prc'); vm.run(20000000);
  check('memo: boots to list with legacy DB', vm.fid() === 1000);
  const drawn = vm.drawnStrings();
  check('memo: list draws legacy titles', drawn.some(s => s.includes('Memo One')) && drawn.some(s => s.includes('Memo Two')), JSON.stringify(drawn.slice(0, 12)));
  const tbl = vm.palm._formById(1000) && vm.palm._formById(1000).objects.find(o => o.table);
  if (tbl) { vm.tap(tbl.bounds.x + 60, tbl.bounds.y + 5, 400000); vm.run(1500000); }
  check('memo: tapping a row opens the editor', vm.fid() !== 1000 && vm.fid() !== null, 'form=' + vm.fid());
  const fld = vm.palm.activeForm && vm.palm.activeForm.objects.find(o => o.type === 0);
  check('memo: editor shows legacy text', !!fld && vm.palm._fldText(fld).includes('Legacy Memo'), fld ? JSON.stringify(vm.palm._fldText(fld)) : 'no field');
  vm.noTraps('memo legacy');
}
// Date Book: the day view lists the legacy appointment; its note reads back.
{
  const vd = makeEnv(FIXTURE);
  vd.launch('Datebook.prc'); vd.run(5000000);
  check('datebook: boots to day view with legacy DB', vd.fid() === 1000);
  vd.tap(80, 23, 400000); vd.run(1000000);
  check('datebook: day view lists legacy appointment (edit field)', vd.tblEditText().includes('Legacy Meet'), JSON.stringify(vd.tblEditText()));
  vd.tap(86, 153, 400000); vd.run(1000000);          // Details...
  vd.tap(139, 147, 400000); vd.run(1000000);         // Note
  const fld = vd.palm._formById(10950) && vd.palm._formById(10950).objects.find(o => o.type === 0);
  check('datebook: legacy note reads back', !!fld && vd.palm._fldText(fld) === 'KeepMe', fld ? JSON.stringify(vd.palm._fldText(fld)) : 'no note field, form=' + vd.fid());
  vd.noTraps('datebook legacy');
}
// Address Book: both legacy contacts list; a row opens the view form.
{
  const va = makeEnv(FIXTURE);
  va.launch('AddressBook.prc'); va.run(20000000);
  check('address: boots to list with legacy DB', va.fid() === 1000);
  const db = va.palm.databases.find(d => d.name === 'AddressDB');
  check('address: 2 legacy records present', !!db && db.records.length === 2, db && 'records=' + db.records.length);
  const drawn = va.drawnStrings();
  check('address: list draws legacy names', drawn.some(s => s.includes('Tanaka')) && drawn.some(s => s.includes('Yamada')), JSON.stringify(drawn.slice(0, 12)));
  const tbl = va.palm._formById(1000) && va.palm._formById(1000).objects.find(o => o.table);
  if (tbl) { va.tap(tbl.bounds.x + 60, tbl.bounds.y + 5, 400000); va.run(1500000); }
  check('address: tapping a row opens the view form', va.fid() !== 1000 && va.fid() !== null, 'form=' + va.fid());
  va.noTraps('address legacy');
}
// To Do List: legacy items list; the Details dialog opens on one.
{
  const vt = makeEnv(FIXTURE);
  vt.launch('ToDo.prc'); vt.run(20000000);
  check('todo: boots to list with legacy DB', vt.fid() === 1000);
  const db = vt.palm.databases.find(d => d.name === 'ToDoDB');
  check('todo: 2 legacy records present', !!db && db.records.length === 2, db && 'records=' + db.records.length);
  vt.tap(60, 25, 400000); vt.run(1000000);
  check('todo: list shows legacy item (row 0 edit field)', vt.tblEditText().includes('Legacy Task One'), JSON.stringify(vt.tblEditText()));
  const det = vt.ctlByText(vt.palm.activeForm, 'Details...');
  if (det) { vt.tapCtl(det, 400000); vt.run(1000000); }
  check('todo: Details dialog opens', vt.fid() === 1200, 'form=' + vt.fid());
  vt.noTraps('todo legacy');
}

console.log(fails === 0 ? 'PIM INHERIT ALL PASS' : 'PIM INHERIT FAILURES: ' + fails);
process.exit(fails === 0 ? 0 : 1);
