'use strict';
// ToDo 201: Date2 accumulated-state save/query errors
// (DateDay.c:5223 "Error saving appointment" / DateDB.c:2509
// "Error Querying record", the bulk of its 351 app errors in the
// 1M monkey run, §4-277).
//
// Root cause (general Table Manager path, no app special case):
// Date Book's day view holds at most 100 appointments for the
// displayed day. With 100 already present, tapping an empty time
// slot cannot create the new record the load-data procedure
// normally binds, so the procedure returns success with NO text
// binding (dataH = NULL) from both the editable and the display
// load. Parm ignored that outcome, invented a manager-owned empty
// edit field, set editing, and delivered tblSelect; the app's save
// path then ran with current record index 0xFFFF and logged the
// error pair. On the OS 3.5 reference (CloudpilotEmu + Palm Vx ROM,
// same 100-record DatebookDB installed as a PDB) the tap changes
// nothing: the item is not selected.
//
// Official basis: Palm OS SDK Reference (Document 3003-002), Tables,
// TableLoadDataFuncType (p.424): "Err TableLoadDataFuncType(void
// *tableP, Int16 row, Int16 column, Boolean editable, MemHandle
// *dataH, Int16 *dataOffset, Int16 *dataSize, FieldPtr fld)" and
// "If this function returns an error (any nonzero value) and the
// item is being selected, then the item is not selected and the
// table's editing attribute is set to false." Parm now honours the
// error return, and treats "no binding from either load" the same
// way. Address Book's absent field is unaffected: its display load
// still returns a handle with zero size.
// Pin "now" to 2026-12-11 01:00 JST (offset form, as in
// datebook-db-integrity-test.js, so wall-clock pacing still
// advances; Parm's factory time zone is UTC+09:00 since ToDo
// 272, so 01:00 JST is 2026-12-10 16:00 UTC). The day view
// scrolls to the current time, so the fixed tap coordinate
// below only lands on the empty 7:00 slot in the early hours;
// measured 2026-12-11, the unpinned test ALL PASSes at
// 00:00-05:00 local and FAILs (tap selects an existing
// appointment instead) at 08:00 local and later.
{
  const realNow = Date.now;
  const start = realNow();
  const pinned = Date.UTC(2026, 11, 10, 16, 0, 0); // 2026-12-11 01:00 JST
  Date.now = () => pinned + (realNow() - start);
}
require('./fixture-guard').need('bundleApp/Datebook.prc', 'bundleApp/System.prc');
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const D = __dirname + '/../bundleApp/';
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const dateBytes = new Uint8Array(fs.readFileSync(D + 'Datebook.prc'));
const installed = [new Uint8Array(fs.readFileSync(__dirname + '/../bundleApp/Launcher.prc')),
  ...['Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc']
    .map(f => new Uint8Array(fs.readFileSync(D + f)))];
const PEN = 0xFF0000;

function shellSnap() {
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, dateBytes, { systemBytes, installedApps: installed });
  virtualRun(cpu, palm)(3000000);
  return JSON.parse(JSON.stringify(palm.exportDataDbs()));
}
const SHELL = shellSnap();
// Parm's factory timezone is UTC+09:00 (ToDo 272), so "today" in
// the day view is the JST date (2026-12-11 at the pin above).
const now = new Date(Date.now() + 9 * 3600 * 1000); // pinned above, read as JST wall date
const dv = ((now.getUTCFullYear() - 1904) << 9) |
  ((now.getUTCMonth() + 1) << 5) | now.getUTCDate();
function rec(start, end, text, uid) {
  const b = [start >> 8, start & 255, end >> 8, end & 255,
    dv >> 8, dv & 255, 4, 0, ...[...text].map(c => c.charCodeAt(0)), 0];
  return { attr: 0x40, uniqueID: uid, data: Buffer.from(b).toString('base64') };
}
function trial(untimedCount) {
  const hours = [4, 5, 5, 6, 6, 8, 10, 16, 17, 17, 18, 22, 23];
  const recs = [
    ...Array.from({ length: untimedCount }, (_, i) => rec(0xffff, 0xffff, 'U' + i, i + 1)),
    ...hours.map((h, i) => rec(h << 8, (h + 1) << 8, 'T' + i, 1000 + i)),
  ];
  const snap = JSON.parse(JSON.stringify(SHELL));
  snap.dbs.find(d => d.name === 'DatebookDB').records = recs;
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  palm.importDataDbs(snap);
  launchApp(cpu, palm, dateBytes, { systemBytes, installedApps: installed });
  const run = virtualRun(cpu, palm);
  run(5000000);
  // Row 6 of the day table is the empty 7:00 slot in both layouts.
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, 96); cpu.w16(PEN + 4, 89); run(400000);
  cpu.mem[PEN] = 0; run(800000);
  const form = palm.activeForm;
  const tblObj = form && form.objects.find(o => o.type === 3);
  const db = palm.databases.find(d => d.name === 'DatebookDB');
  return {
    formId: form && form.id,
    editing: tblObj && tblObj.table ? tblObj.table.editing : null,
    records: db.records.length,
    errs: palm.errorLog.filter(e => e.kind === 'app')
      .map(e => e.detail.replace(/^.*\//, '')),
  };
}

const at99 = trial(86); // 86 untimed + 13 timed = 99 appointments today
check('99 appointments: empty-slot tap starts editing a new record',
  at99.formId === 1000 && at99.editing === true && at99.records === 100,
  JSON.stringify(at99));
check('99 appointments: no app errors', at99.errs.length === 0, JSON.stringify(at99.errs));

const at100 = trial(87); // 87 untimed + 13 timed = 100 appointments today
check('100 appointments: empty-slot tap does not start editing',
  at100.formId === 1000 && at100.editing === false && at100.records === 100,
  JSON.stringify(at100));
check('100 appointments: no 5223/2509 app errors',
  at100.errs.length === 0, JSON.stringify(at100.errs));

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
