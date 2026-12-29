'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
// Address Book multi-entry registration regression (2026-11-24).
//
// The user reported on his phone: "Address Book: registration does
// not work, the 2nd entry won't go in." Reproduced locally: with
// Yamada and Abe saved, adding Suzuki (which sorts between them)
// destroyed Yamada's record and left the blank working record in
// the database, so the list showed a blank row where a contact used
// to be. Root causes, all in parmos.js Data Manager semantics:
//
//   1. DmMoveRecord treated the destination as a post-removal index.
//      Per the Palm OS API Reference, "to" is an INSERTION position
//      counted before the record is removed, so a forward move must
//      land at to-1 after removal. Ours landed one slot too far, and
//      the following DmAttachRecord then replaced (and the app then
//      freed) the WRONG record — an existing contact.
//   2. DmAttachRecord minted a fresh unique ID on replace instead of
//      keeping the replaced record's ID and category/secret bits.
//   3. DmFindRecordByID searched a nonexistent `uid` property, so it
//      always failed with dmErrCantFind (the app-side symptom was
//      "AddressDB.c:1406 Addr bsearch: data somehow missing").
//
// Also pinned here: the list form's category trigger shows "All" at
// boot. The form resource stores the trigger as a popup-link entry
// (frmPopupObj) followed by the control with the same ID, and the
// app passes the LINK's pointer to CategorySetTriggerLabel; pointer
// lookups must resolve through to the linked control (and
// FrmSetCategoryLabel, 0xA18F, is now implemented).
//
// The test registers three contacts in mixed sort order, checks the
// stored records and the visible list, round-trips the database
// through export/import (the localStorage persistence path), adds a
// fourth contact after the reload, and renames one contact so it
// re-sorts to the end.
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp, parsePrc } = require('../prcloader.js');
const REAL = path.join(__dirname, '../bundleApp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/Launcher.prc')));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(REAL, f))))];
const byCreator = {};
for (const b of installed) byCreator[parsePrc(b).creator] = b;
const PEN = 0xFF0000;
const IDLE = new Set([0xA11D, 0xA0A9, 0xA1BF, 0xA1A0]);
let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  ok ' : '  FAIL ') + name + (extra !== undefined ? ' (' + extra + ')' : ''));
  if (!cond) failures++;
}

function makeEnv(seed) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  if (seed) palm.importDataDbs(seed);
  launchApp(cpu, palm, byCreator['addr'], { systemBytes, installedApps: installed });
  const vrun = virtualRun(cpu, palm);
  function runWork(budget, quietWin) {
    quietWin = quietWin || 1000000;
    let steps = 0, sinceWork = 0;
    const workTotal = () => { let t = 0; for (const [w, c] of palm.callCounts) if (!IDLE.has(w)) t += c; return t; };
    let lastWork = workTotal();
    while (steps < budget) {
      if (cpu.error || palm.appExited) break;
      const chunk = Math.min(50000, budget - steps);
      steps += vrun(chunk);
      const w = workTotal();
      if (w === lastWork) { sinceWork += chunk; if (sinceWork >= quietWin) break; }
      else { lastWork = w; sinceWork = 0; }
    }
  }
  function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
  function tap(x, y) { setPen(x, y, true); runWork(20000000); setPen(x, y, false); runWork(250000000); }
  function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
  function tapCtl(o) { tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1)); }
  function addContact(lastName) {
    tapCtl(ctlByText(palm.activeForm, 'New'));
    if (!palm.activeForm || palm.activeForm.id !== 1800) return false;
    const tbl = palm.activeForm.objects.find(o => o.type === 3);
    tap(tbl.bounds.x + 100, tbl.bounds.y + 5); // Last name cell
    if (!tbl.table.editing) return false;
    for (const ch of lastName) { palm.queueKey(ch.charCodeAt(0)); runWork(20000000); }
    tapCtl(ctlByText(palm.activeForm, 'Done'));
    return !!palm.activeForm && palm.activeForm.id === 1000;
  }
  function recordNames() {
    const db = palm.databases.find(d => d.name === 'AddressDB');
    if (!db) return null;
    return db.records.map(r => {
      const blk = palm.heap.blockForCell(r.cell);
      let text = '';
      if (blk) for (let k = 0; k < Math.min(80, blk.size); k++) { const b = cpu.r8(blk.addr + k); text += (b >= 32 && b < 127) ? String.fromCharCode(b) : '\0'; }
      const m = text.match(/[A-Za-z]{2,}/);
      return { name: m ? m[0] : '', uid: r.uniqueID, attr: r.attr };
    });
  }
  runWork(60000000);
  return { cpu, palm, runWork, tap, ctlByText, tapCtl, addContact, recordNames };
}

// ---- environment A: fresh database ----
const a = makeEnv(null);
check('boots to the list form', a.palm.activeForm && a.palm.activeForm.id === 1000);
const trig = a.palm.activeForm.objects.find(o => o.type === 1 && o.id === 1003);
check('category trigger shows "All" at boot', !!trig && trig.text === '\x82\xb7\x82\xd7\x82\xc4', trig && JSON.stringify(trig.text));
check('add Yamada (1st)', a.addContact('Yamada'));
check('add Abe (2nd, sorts before 1st)', a.addContact('Abe'));
check('add Suzuki (3rd, sorts between)', a.addContact('Suzuki'));
let recs = a.recordNames();
check('three records stored', !!recs && recs.length === 3, recs && recs.length + ' records');
check('all three contacts present, sorted, none blank',
  !!recs && recs.map(r => r.name).join(',') === 'Abe,Suzuki,Yamada',
  recs && recs.map(r => r.name).join(','));
check('no record marked deleted', !!recs && recs.every(r => !(r.attr & 0x80)));
check('unique IDs distinct and nonzero',
  !!recs && new Set(recs.map(r => r.uid)).size === 3 && recs.every(r => r.uid > 0),
  recs && recs.map(r => r.uid).join(','));
const ltbl = a.palm.activeForm.objects.find(o => o.type === 3);
check('list shows three usable rows',
  !!ltbl && [0, 1, 2].every(i => ltbl.table.rows[i] && ltbl.table.rows[i].usable));
check('no unimplemented traps', a.palm.trapLog.length === 0, a.palm.trapLog.join(','));
check('no cpu error (env A)', !a.cpu.error, a.cpu.error || '');

// ---- environment B: reload the saved database, keep adding ----
const snap = JSON.parse(JSON.stringify(a.palm.exportDataDbs()));
const b = makeEnv(snap);
recs = b.recordNames();
check('records survive reload', !!recs && recs.map(r => r.name).join(',') === 'Abe,Suzuki,Yamada',
  recs && recs.map(r => r.name).join(','));
check('add Tanaka after reload (4th)', b.addContact('Tanaka'));
recs = b.recordNames();
check('four contacts present, sorted',
  !!recs && recs.map(r => r.name).join(',') === 'Abe,Suzuki,Tanaka,Yamada',
  recs && recs.map(r => r.name).join(','));
// rename Abe -> Zeta: must re-sort to the end without losing anyone
const bt = b.palm.activeForm.objects.find(o => o.type === 3);
b.tap(bt.bounds.x + 30, bt.bounds.y + 5); // open row 0 (Abe)
check('view form opened', b.palm.activeForm && b.palm.activeForm.id === 1700);
b.tapCtl(b.ctlByText(b.palm.activeForm, 'Edit'));
check('edit form opened', b.palm.activeForm && b.palm.activeForm.id === 1800);
const etbl = b.palm.activeForm.objects.find(o => o.type === 3);
b.tap(etbl.bounds.x + 100, etbl.bounds.y + 5);
for (let i = 0; i < 12; i++) { b.palm.queueKey(8); b.runWork(5000000); }
for (const ch of 'Zeta') { b.palm.queueKey(ch.charCodeAt(0)); b.runWork(20000000); }
b.tapCtl(b.ctlByText(b.palm.activeForm, 'Done'));
recs = b.recordNames();
check('rename re-sorts, nobody lost',
  !!recs && recs.map(r => r.name).join(',') === 'Suzuki,Tanaka,Yamada,Zeta',
  recs && recs.map(r => r.name).join(','));
check('no unimplemented traps (env B)', b.palm.trapLog.length === 0, b.palm.trapLog.join(','));
check('no cpu error (env B)', !b.cpu.error, b.cpu.error || '');
console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
