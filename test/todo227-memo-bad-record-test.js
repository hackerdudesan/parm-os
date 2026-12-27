'use strict';
/*
 * ToDo 227: Memo2 "Bad record" (MemoMain.c:1678), x28 in the
 * 100,000-input PIM monkey test (2026-12-13; user instruction
 * 「MemoのBad RecordについてToDoに入れて調査して」).
 *
 * Root cause: Memo Pad's list handler answers tblEnterEvent by
 * running its own pen-tracking loop (ListViewSelectMemo polls
 * EvtGetPen until release) and then FrmGotoForm(EditView),
 * returning handled=true. On hardware a handled tblEnterEvent
 * ends the Table Manager's tracking: no tblSelectEvent follows.
 * Parm ignored the handler's return value (the handler parks on
 * the EvtGetPen timed wait, so the value is not even observable
 * synchronously), kept tracking, and delivered tblSelectEvent on
 * the queued penUp -- a second FrmGotoForm(EditView). The first
 * goto opened the memo, the second closed it again (an empty
 * memo is deleted on close and CurrentRecord becomes 0xFFFF)
 * and re-opened the edit form, whose load then reported
 * "Bad record" for record 0xFFFF. Tapping a non-empty memo
 * double-opened it the same way, harmlessly.
 *
 * Verified against the reference emulator (PalmVx + OS 3.5 ROM,
 * same MemoPad.prc, MemoDB with an empty first record): tapping
 * the empty row opens it once ("Memo 1 of 2") and stays there.
 *
 * Fix: _tblPenDown passes a completion callback into call68k;
 * when the tblEnter handler eventually returns handled=true
 * (synchronously or after a parked resume), the pending table
 * tracking is cancelled, so no tblSelect/tblExit is generated
 * for that stroke. A handler returning false keeps the old
 * tracking (tblSelect on release inside, tblExit outside).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const MEMO = new Uint8Array(fs.readFileSync(
  path.join(__dirname, '../bundleApp/MemoPad.prc')));
const SYS = new Uint8Array(fs.readFileSync(
  path.join(__dirname, '../bundleApp/System.prc')));
const PEN = 0xFF0000;

function boot(snapshot) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  let vnow = 0;
  palm.nowFn = () => vnow;
  const gotoForms = [];
  const origDispatch = palm._dispatchHle.bind(palm);
  palm._dispatchHle = (word) => {
    if (word === 0xA19B) gotoForms.push(cpu.r16(cpu.a[7] >>> 0));
    origDispatch(word);
  };
  if (snapshot) palm.importDataDbs(snapshot);
  launchApp(cpu, palm, MEMO, { systemBytes: SYS });
  const run = (n) => {
    for (let i = 0; i < n && !cpu.error && !palm.appExited; i++) {
      cpu.step();
      if ((i & 8191) === 0) vnow += 5;
    }
  };
  const tap = (x, y) => {
    cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
    run(120000);
    cpu.mem[PEN] = 0;
    run(300000);
  };
  const tapCtl = (text) => {
    const o = palm.activeForm.objects.find(
      (q) => q.type === 1 && (q.text || '') === text);
    tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1));
  };
  run(3000000);
  return { cpu, palm, run, tap, tapCtl, gotoForms };
}

// Build a MemoDB snapshot holding one "Hello" memo, then insert
// an empty record ahead of it (the monkey-test state: an empty
// memo sitting in the list).
let snapshot;
{
  const s = boot(null);
  s.tapCtl('New');
  for (const ch of 'Hello') { s.palm.queueKey(ch.charCodeAt(0)); s.run(120000); }
  s.tapCtl('Done');
  snapshot = s.palm.exportDataDbs();
  const db = snapshot.dbs.find((d) => d.name === 'MemoDB');
  db.records.unshift({
    attr: 0x40, uniqueID: 999001,
    data: Buffer.from([0]).toString('base64'),
  });
}

{
  const s = boot(snapshot);
  const db = s.palm.databases.find((d) => d.name === 'MemoDB');
  check('list form up with 2 records',
    s.palm.activeForm && s.palm.activeForm.id === 1000 &&
    db.records.length === 2,
    'form=' + (s.palm.activeForm && s.palm.activeForm.id) +
    ' records=' + db.records.length);

  // Tap the empty first row: exactly one goto to the edit form,
  // no Bad record, and the empty memo survives (not deleted by a
  // phantom close).
  s.gotoForms.length = 0;
  s.tap(80, 21);
  check('empty row tap: single FrmGotoForm(EditView)',
    s.gotoForms.filter((f) => f === 1100).length === 1,
    'gotos=' + JSON.stringify(s.gotoForms));
  check('empty row tap: edit form open, no Bad record',
    s.palm.activeForm && s.palm.activeForm.id === 1100 &&
    !s.palm.errorLog.some((e) => /Bad record/.test(e.detail)),
    'form=' + (s.palm.activeForm && s.palm.activeForm.id) +
    ' errors=' + JSON.stringify(s.palm.errorLog.map((e) => e.detail)));
  check('empty row tap: both records still present',
    db.records.length === 2, 'records=' + db.records.length);

  // Back to the list (Done deletes the still-empty memo, as on
  // hardware), then tap the remaining "Hello" row: also a single
  // goto, no error.
  s.tapCtl('Done');
  check('Done returns to list', s.palm.activeForm && s.palm.activeForm.id === 1000);
  s.gotoForms.length = 0;
  s.tap(80, 21);
  check('Hello row tap: single FrmGotoForm(EditView), no error',
    s.gotoForms.filter((f) => f === 1100).length === 1 &&
    s.palm.activeForm && s.palm.activeForm.id === 1100 &&
    !s.palm.errorLog.some((e) => /Bad record/.test(e.detail)),
    'gotos=' + JSON.stringify(s.gotoForms) +
    ' errors=' + JSON.stringify(s.palm.errorLog.map((e) => e.detail)));
}

// ---- Part 2 (§4-323): keys typed during the category popup ----
// The internal 251 rerun still showed Bad record x2 (monkey
// inputs 66,588 and 78,213). Deterministic replay showed no
// empty memo was involved (emptyLive=0 both times): a text key
// (Tab / "I") typed while the CategorySelect popup was up stayed
// queued, was delivered to the list form after the category was
// chosen, and created a new memo; the pending list update then
// reset CurrentRecord to 0xFFFF and the edit form load reported
// "Bad record". On the reference (OS 3.5 ROM) the popup's modal
// loop consumes the key: no letter-jump, no delivery afterwards,
// no new memo. Parm now drains text keys while the modal popup
// list is up, like the other field-less modal dialogs.
for (const key of [0x49, 0x09]) { // "I", Tab
  const s = boot(snapshot);
  const db = s.palm.databases.find((d) => d.name === 'MemoDB');
  const before = db.records.length;
  const trig = s.palm.activeForm.objects.find(
    (q) => q.type === 1 && q.id === 1003);
  s.tap(trig.bounds.x + 6, trig.bounds.y + 6);
  check('key 0x' + key.toString(16) + ': category popup open',
    !!s.palm.popList);
  s.palm.queueKey(key);
  s.run(120000);
  const p = s.palm.popList;
  const row = p ? p.items.indexOf('Business') : -1;
  s.gotoForms.length = 0;
  if (p && row >= 0) s.tap(p.box.x + 10, p.box.y + 1 + row * 11 + 5);
  s.run(300000);
  check('key 0x' + key.toString(16) +
    ': popup key consumed (list stays, no new memo, no Bad record)',
    s.palm.activeForm && s.palm.activeForm.id === 1000 &&
    db.records.length === before &&
    s.gotoForms.filter((f) => f === 1100).length === 0 &&
    !s.palm.errorLog.some((e) => /Bad record/.test(e.detail)),
    'form=' + (s.palm.activeForm && s.palm.activeForm.id) +
    ' records=' + db.records.length + '/' + before +
    ' gotos=' + JSON.stringify(s.gotoForms) +
    ' errors=' + JSON.stringify(s.palm.errorLog.map((e) => e.detail)));
  // The same key in the plain list view still creates a memo:
  // the drain must not eat keys outside the modal popup.
  s.palm.queueKey(0x49);
  s.run(300000);
  check('key 0x' + key.toString(16) +
    ': plain list key still creates a memo',
    s.palm.activeForm && s.palm.activeForm.id === 1100 &&
    db.records.length === before + 1 &&
    !s.palm.errorLog.some((e) => /Bad record/.test(e.detail)),
    'form=' + (s.palm.activeForm && s.palm.activeForm.id) +
    ' records=' + db.records.length + '/' + (before + 1));
}

console.log(fails ? fails + ' FAILURES' : 'ALL PASS');
process.exit(fails ? 1 : 0);
