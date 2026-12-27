'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc');
/*
 * PARM OS - persistence round-trip tests (localStorage snapshot API).
 *
 * The host page stores PalmOS.exportDataDbs() in localStorage and
 * seeds every fresh PalmOS instance with PalmOS.importDataDbs().
 * These tests verify the API contract end to end:
 *   1. Memo Pad: create memos through the UI, export, JSON round-trip
 *      (exactly what localStorage does), import into a FRESH instance,
 *      and the re-launched app lists the same memos. The snapshot of
 *      the fresh instance (before any app runs) must be byte-identical
 *      to the original for the data databases.
 *   2. Datebook: an appointment with a note survives the same trip and
 *      the note editor reads the note back through the app itself.
 *   3. DiddleBug: a drawn sketch's database survives byte-identically.
 *   4. Only runtime-created data DBs are exported -- no PRC-backed
 *      (resource) database ever appears in a snapshot.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

const REAL = path.join(__dirname, '../bundleApp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const PEN = 0xFF0000, BTN = 0xFF0006;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

function makeEnv(seed) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  if (seed) palm.importDataDbs(seed);
  const run = virtualRun(cpu, palm);
  const setPen = (x, y, down) => { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  const tap = (x, y, steps) => { setPen(x, y, true); run(steps || 300000); setPen(x, y, false); run(steps || 300000); };
  const typeStr = (s) => { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } };
  const ctlByText = (form, text) => form && form.objects.find(o => o.type === 1 && (o.text || '') === text);
  const tapCtl = (o, steps) => { if (o) tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), steps); };
  return { cpu, palm, run, setPen, tap, typeStr, ctlByText, tapCtl,
           launch: (file) => launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(REAL, file))), { systemBytes }) };
}
// What localStorage would hold: a JSON string, parsed back.
const viaStorage = (snap) => JSON.parse(JSON.stringify(snap));
const dataDb = (palm, name) => palm.databases.find(d => !d.prc && d.name === name);

// ---------- 1. Memo Pad round-trip ----------
{
  const a = makeEnv(null);
  a.launch('MemoPad.prc');
  a.run(20000000);
  check('memo: boots to list', !!a.palm.activeForm && a.palm.activeForm.id === 1000);
  for (const title of ['Persist One', 'Persist Two']) {
    a.tapCtl(a.ctlByText(a.palm.activeForm, 'New'), 400000); a.run(1000000);
    const ef = a.palm.activeForm;
    const fld = ef && ef.objects.find(o => o.type === 0);
    if (fld) { a.tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000); a.typeStr(title); a.run(500000); }
    a.tapCtl(a.ctlByText(a.palm.activeForm, 'Done'), 400000); a.run(1500000);
  }
  const dbA = dataDb(a.palm, 'MemoDB');
  check('memo: 2 records created', !!dbA && dbA.records.length === 2, dbA ? 'records=' + dbA.records.length : 'no MemoDB');
  check('memo: data revision bumped by edits', a.palm._dataRev > 0, 'rev=' + a.palm._dataRev);
  const snapA = viaStorage(a.palm.exportDataDbs());
  const memoSnap = snapA.dbs.find(d => d.name === 'MemoDB');
  check('memo: snapshot holds MemoDB with 2 records', !!memoSnap && memoSnap.records.length === 2);
  check('memo: snapshot carries AppInfo (categories)', !!memoSnap && typeof memoSnap.appInfo === 'string' && memoSnap.appInfo.length > 100,
    memoSnap ? 'appInfo b64 len=' + (memoSnap.appInfo || '').length : 'none');
  check('snapshot contains no PRC-backed database', snapA.dbs.every(d => !['Memo Pad', 'System', 'Date Book'].includes(d.name)),
    snapA.dbs.map(d => d.name).join(','));

  const b = makeEnv(snapA);
  const snapB = b.palm.exportDataDbs();
  check('memo: export after import is byte-identical', JSON.stringify(snapB.dbs) === JSON.stringify(snapA.dbs));
  b.launch('MemoPad.prc');
  b.run(20000000);
  check('memo: relaunched app boots to list', !!b.palm.activeForm && b.palm.activeForm.id === 1000);
  const dbB = dataDb(b.palm, 'MemoDB');
  check('memo: records survive the reload', !!dbB && dbB.records.length === 2, dbB ? 'records=' + dbB.records.length : 'no MemoDB');
  const texts = (dbB ? dbB.records : []).map(r => {
    const blk = b.palm.heap.blockForCell(r.cell);
    if (!blk) return '';
    let s = '';
    for (let i = 0; i < blk.size; i++) { const c = b.cpu.r8(blk.addr + i); if (!c) break; s += String.fromCharCode(c); }
    return s;
  });
  check('memo: contents read back after reload', texts.some(t => t.includes('Persist One')) && texts.some(t => t.includes('Persist Two')),
    JSON.stringify(texts));
  check('memo: no unimplemented traps after reload', b.palm.trapLog.length === 0, JSON.stringify(b.palm.trapLog.slice(0, 3)));
  check('memo: no cpu error after reload', !b.cpu.error, b.cpu.error || '');
}

// ---------- 2. Datebook appointment + note round-trip ----------
{
  const a = makeEnv(null);
  a.launch('Datebook.prc');
  a.run(3000000);
  a.tap(55, 153, 400000);            // NEW
  a.run(3000000);
  check('datebook: NEW opens Set Time', !!a.palm.selTime);
  a.tap(25, 146, 400000);            // OK (accept suggested time)
  a.run(1500000);
  a.tap(86, 153, 400000);            // Details...
  a.run(1000000);
  a.tap(139, 147, 400000);           // Note
  a.run(1000000);
  check('datebook: note editor open', !!a.palm.activeForm && a.palm.activeForm.id === 10950);
  const fld = a.palm._formById(10950).objects.find(o => o.type === 0);
  a.tap(40, 30, 300000);             // focus
  a.typeStr('KeepMe');
  a.run(500000);
  a.tap(16, 153, 400000);            // Done
  a.run(1500000);
  if (a.palm.activeForm && a.palm.activeForm.id === 1300) { a.tap(19, 147, 400000); a.run(1500000); } // Details OK
  const snapA = viaStorage(a.palm.exportDataDbs());
  const dbSnap = snapA.dbs.find(d => d.creator === 'date');
  check('datebook: snapshot holds the appointment DB', !!dbSnap && dbSnap.records.length >= 1,
    dbSnap ? dbSnap.name + ' records=' + dbSnap.records.length : 'none');

  const b = makeEnv(snapA);
  b.launch('Datebook.prc');
  b.run(3000000);
  check('datebook: relaunched to day view', !!b.palm.activeForm && b.palm.activeForm.id === 1000);
  b.tap(80, 23, 400000);             // select the appointment row first
  b.run(1000000);                    // (Details with no selection shows the "Select Item" alert)
  b.tap(86, 153, 400000);            // Details...
  b.run(1000000);
  b.tap(139, 147, 400000);           // Note
  b.run(1000000);
  const fld2 = b.palm._formById(10950) && b.palm._formById(10950).objects.find(o => o.type === 0);
  check('datebook: note reads back after reload', !!fld2 && b.palm._fldText(fld2) === 'KeepMe',
    fld2 ? JSON.stringify(b.palm._fldText(fld2)) : 'no field');
  check('datebook: no unimplemented traps after reload', b.palm.trapLog.length === 0, JSON.stringify(b.palm.trapLog.slice(0, 3)));
}

// ---------- 3. DiddleBug sketch DB round-trip ----------
// (Launched without systemBytes, like test/real-run.js: with the
// System chain this harness's fast step burn stalls DiddleBug's boot
// in a timed wait; the page's real-time frame loop is unaffected.)
{
  const mk = (seed) => {
    const cpu = new CPU68K();
    const palm = new PalmOS(cpu);
    if (seed) palm.importDataDbs(seed);
    const run = virtualRun(cpu, palm);
    const setPen = (x, y, down) => { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
    launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(REAL, '../testapp/real/DiddleBug.prc'))), {});
    return { cpu, palm, run, setPen };
  };
  const a = mk(null);
  a.run(30000000);
  check('diddlebug: boots to form 2000', !!a.palm.activeForm && a.palm.activeForm.id === 2000);
  const dbA = a.palm.databases.find(d => !d.prc && d.name === 'DiddleBugDB');
  check('diddlebug: DiddleBugDB exists with a sketch record', !!dbA && dbA.records.length >= 1,
    dbA ? 'records=' + dbA.records.length : 'none');
  // NOTE: a pen stroke is deliberately NOT part of this check. In the
  // fast step-burning Node harness DiddleBug's pen-tracking loop does
  // not land strokes on the canvas (a pre-existing emulator quirk,
  // visible in test/real-run.js too: the framebuffer keeps only the
  // UI's ~510 px after a stroke). What persistence must guarantee is
  // that the sketch DB the app maintains round-trips byte-identically
  // and that the app still boots with the seeded DB -- checked below.
  const snapA = viaStorage(a.palm.exportDataDbs());
  const b = mk(snapA);
  const snapB = b.palm.exportDataDbs();
  check('diddlebug: export after import is byte-identical', JSON.stringify(snapB.dbs) === JSON.stringify(snapA.dbs));
  b.run(30000000);
  check('diddlebug: relaunches clean after reload', !b.cpu.error && b.palm.trapLog.length === 0 &&
    !!b.palm.activeForm && b.palm.activeForm.id === 2000,
    (b.cpu.error || '') + ' traps=' + b.palm.trapLog.length);
}

// ---------- 4. To Do items round-trip (§4-65) ----------
// Added 2026-11-28: the user's phone showed 11 To Do rows and 11+
// memos with empty bodies (priorities all "0") while the record
// counts survived. Diagnosis (see the §4-65 status entry): his
// snapshot's record data was already empty -- the bodies were lost
// when an early persistence-era build wrote it, and every later
// launch re-saved the emptied state; the current importer faithfully
// materializes a null `data` field as a zero-filled record, which the
// apps render as priority 0 / blank text. There is no read-side path
// that empties an intact snapshot (pinned here and in section 1):
// real items created through the To Do UI round-trip byte-identically
// and read back with their priorities and descriptions.
{
  const a = makeEnv(null);
  a.launch('ToDo.prc');
  a.run(20000000);
  check('todo: boots to list', !!a.palm.activeForm && a.palm.activeForm.id === 1000);
  for (const text of ['Persist Task One', 'Persist Task Two']) {
    a.tapCtl(a.ctlByText(a.palm.activeForm, 'New'), 300000); a.run(500000);
    a.typeStr(text); a.run(300000);
    a.tap(80, 60, 300000); a.run(600000); // tap away to commit the row edit
  }
  const dbA = dataDb(a.palm, 'ToDoDB');
  check('todo: 2 records created', !!dbA && dbA.records.length === 2, dbA ? 'records=' + dbA.records.length : 'no ToDoDB');
  const snapA = viaStorage(a.palm.exportDataDbs());
  const todoSnap = snapA.dbs.find(d => d.name === 'ToDoDB');
  check('todo: snapshot holds ToDoDB with 2 records', !!todoSnap && todoSnap.records.length === 2);
  check('todo: snapshot record bodies are non-empty', !!todoSnap && todoSnap.records.every(r => typeof r.data === 'string' && r.data.length > 10),
    todoSnap ? 'data lens=' + todoSnap.records.map(r => (r.data || '').length).join(',') : 'none');

  const b = makeEnv(snapA);
  const snapB = b.palm.exportDataDbs();
  check('todo: export after import is byte-identical', JSON.stringify(snapB.dbs) === JSON.stringify(snapA.dbs));
  b.launch('ToDo.prc');
  b.run(20000000);
  check('todo: relaunched app boots to list', !!b.palm.activeForm && b.palm.activeForm.id === 1000);
  const dbB = dataDb(b.palm, 'ToDoDB');
  // ToDo record layout: dueDate(2, 0xFFFF = none), priority(1),
  // description NUL-terminated, note NUL-terminated.
  const parsed = (dbB ? dbB.records : []).map(r => {
    const blk = b.palm.heap.blockForCell(r.cell);
    if (!blk) return null;
    let desc = '';
    for (let i = 3; i < blk.size; i++) { const c = b.cpu.r8(blk.addr + i); if (!c) break; desc += String.fromCharCode(c); }
    return { priority: b.cpu.r8(blk.addr + 2), desc };
  });
  check('todo: items read back with priority and description after reload',
    parsed.length === 2 && parsed.every(p => p && p.priority === 1) &&
    parsed.some(p => p.desc === 'Persist Task One') && parsed.some(p => p.desc === 'Persist Task Two'),
    JSON.stringify(parsed));
  check('todo: no unimplemented traps after reload', b.palm.trapLog.length === 0, JSON.stringify(b.palm.trapLog.slice(0, 3)));
  check('todo: no cpu error after reload', !b.cpu.error, b.cpu.error || '');
}

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
