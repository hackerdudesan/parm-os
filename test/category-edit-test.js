'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/DayNotez.prc');
/*
 * §4-179 (ToDo 115): CategoryEdit ($A322) -- DayNotez called the
 * unimplemented trap from its category popup's "Edit Categories..."
 * item (2026-12-07 monkey test, input #8).
 *
 * Documented prototype (Palm OS Programmer's API Reference,
 * Category.h):
 *   Boolean CategoryEdit(DmOpenRef db, UInt16 *category,
 *                        UInt32 titleStrID,
 *                        UInt8 numUneditableCategories)
 * The Edit Categories dialog lists the editable categories (the
 * first numUneditableCategories are uneditable and unlisted),
 * *category returns the last selected index, titleStrID is a tSTR
 * ID with 10001 (categoryDefaultEditCategoryString) selecting the
 * default title, and the result is true when the current category
 * was renamed, deleted, or merged. Deleting moves records to
 * Unfiled (0); renaming onto an existing name merges into it.
 *
 * Part A reaches the real call in the genuine DayNotez binary
 * (category trigger -> "Edit Categories..." row). Premise
 * updated for internal 280 (§4-374, ToDo 258): with
 * MemLocalIDToGlobal returning the handle for a handle-kind
 * LocalID (as documented), DayNotez can lock its AppInfo block
 * and read the real category labels, so its popup lists
 * All/Business/Personal/Unfiled/Edit Categories... (5 items).
 * Before §4-374 the lock returned NULL, no labels were
 * readable, and the popup had only All/Edit Categories... --
 * Part A's old fixed tap at y=17 was written for that 2-item
 * shape and now lands on "Business". The tap position is
 * therefore computed from the popup box and the Edit item's
 * index (y=50 in the current 5-item shape), and the item list
 * is pinned exactly. Part B drives the
 * same dialog through Memo Pad's CategorySelect popup item. Part C
 * calls the trap directly (68k stack ABI) against MemoDB and pins
 * selection, New/Rename/Delete/merge, sub-dialog cancel, uneditable
 * protection, return value / categoryP, record movement, AppInfo
 * labels/renamed bits/unique IDs, and the tSTR title.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');
const D = __dirname + '/../testapp/';
const PEN = 0xFF0000;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

function boot(bytes) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, bytes, { systemBytes: fs.readFileSync(D + '../bundleApp/System.prc') });
  const run = virtualRun(cpu, palm, { base: 0 });
  const setPen = (d, x, y) => { cpu.w8(PEN, d ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  const tap = (x, y, s) => { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); };
  const typeStr = (str) => { for (const ch of str) { palm.queueKey(ch.charCodeAt(0)); run(50000); } };
  const backspaces = (n) => { for (let i = 0; i < n; i++) { palm.queueKey(8); run(50000); } };
  const unpark = () => {
    run.unpark();
    for (let g = 0; cpu.suspended && g < 100; g++) cpu.step();
  };
  return { cpu, palm, run, tap, typeStr, backspaces, unpark };
}
const appBytes = (name) => new Uint8Array(fs.readFileSync(D + name));
// Edit Categories dialog geometry (parmos.js _catEditLayout).
const BTN = { ok: [23, 147], newBtn: [59, 147], rename: [99, 147], del: [139, 147], subOk: [42, 98], subCancel: [94, 98] };
const rowTap = (tap, pos) => tap(30, 22 + pos * 11);

ok(trapName(0xA322) === 'CategoryEdit', 'trap $A322 is named CategoryEdit');

// ================= Part A: DayNotez real call ============================
{
  const { cpu, palm, run, tap } = boot(appBytes('DayNotez.prc'));
  run(8000000);
  ok(palm.activeForm && palm.activeForm.id === 1100, 'A: DayNotez main form 1100');
  tap(147, 6); run(500000); // category trigger ("All")
  const lo = palm.activeForm.objects.find(o => o.id === 1105);
  ok(!!palm.dynPopup &&
     JSON.stringify(lo.items) === JSON.stringify(['All', 'Business', 'Personal', 'Unfiled', 'Edit Categories...']),
    'A: category popup lists All/Business/Personal/Unfiled/Edit Categories... (items=' + JSON.stringify(lo.items) + ')');
  // Tap the Edit Categories... row where it actually is: derive
  // it from the popup box shape and the item index (11px rows),
  // not a fixed coordinate -- the row moved when the AppInfo
  // labels became readable in §4-374 (see header).
  const editIdx = lo.items.indexOf('Edit Categories...');
  const popBox = palm.dynPopup && palm.dynPopup.box;
  if (popBox && editIdx >= 0) {
    tap(popBox.x + 10, popBox.y + 1 + (editIdx - palm.dynPopup.top) * 11 + 5);
  }
  run(1000000); // the Edit Categories... row -> CategoryEdit
  ok(!!palm.catEdit, 'A: Edit Categories dialog opened by the real $A322 call');
  if (palm.catEdit) {
    ok(palm.catEdit.title === '\x83J\x83e\x83S\x83\x8a\x82\xf0\x95\xd2\x8fW', 'A: default title');
    ok(palm.catEdit.curCategory === 0 && palm.catEdit.numUneditable === 1 && palm.catEdit.sel === 1,
      'A: current Unfiled, 1 uneditable, first editable (Business) selected');
    ok(JSON.stringify(palm._catEditItems(palm.catEdit)) === '[1,2]',
      'A: uneditable Unfiled is not listed (Business/Personal only)');
  }
  ok(palm.trapLog.length === 0, 'A: no unimplemented traps (was $A322)');
  tap(...BTN.ok); run(1000000);
  ok(!palm.catEdit && palm.activeForm.id === 1100, 'A: OK closes back to DayNotez');
  ok(palm.trapLog.length === 0 && palm.errorLog.length === 0 && !cpu.error,
    'A: no trap/error log, no CPU error');
}

// ================= Part B: Memo CategorySelect edit item ================
{
  const { cpu, palm, run, tap, typeStr, backspaces } = boot(appBytes('../bundleApp/MemoPad.prc'));
  run(5000000);
  const trig = palm.activeForm.objects.find(o => o.type === 1 && o.id === 1003);
  tap(trig.bounds.x + 6, trig.bounds.y + 6); run(500000);
  ok(!!palm.popList && palm.popList.items.length === 5, 'B: Memo category popup open');
  const p = palm.popList;
  tap(p.box.x + 10, p.box.y + 1 + 4 * 11 + 5); run(500000); // Edit Categories...
  ok(!!palm.catEdit && !palm.popList, 'B: edit item opens the Edit Categories dialog');
  ok(palm.catEdit && palm.catEdit.sel === 1 && palm.catEdit.numUneditable === 1,
    'B: Business selected, Unfiled uneditable');
  tap(...BTN.rename);
  ok(palm.catEdit.mode === 'name' && palm.catEdit.text === 'Business' && palm.textInputActive(),
    'B: Rename opens name entry with the current name (text input active)');
  backspaces(8); typeStr('Work');
  tap(...BTN.subOk);
  const db = palm.databases.find(d => d.name === 'MemoDB');
  ok(palm._catLabels(db)[1] === 'Work', 'B: label renamed in AppInfo');
  tap(...BTN.ok); run(1000000);
  ok(!palm.catEdit && !palm.popList, 'B: dialog and popup closed after OK');
  ok(trig.text === 'Work', 'B: CategorySelect trigger follows the edited category (text=' + trig.text + ')');
  ok(palm.trapLog.length === 0 && palm.errorLog.length === 0 && !cpu.error, 'B: no trap/error log');
}

// ================= Part C: direct trap ABI against MemoDB ===============
{
  const { cpu, palm, run, tap, typeStr, backspaces, unpark } = boot(appBytes('../bundleApp/MemoPad.prc'));
  run(5000000);
  const db = palm.databases.find(d => d.name === 'MemoDB');
  const dbRef = [...palm.openDbs.entries()].find(([, d]) => d === db)[0];
  const blk = palm.heap.blockForCell(db.appInfoCell);
  palm._catWriteLabel(db, 3, 'Travel', false);
  cpu.w16(blk.addr, 0); // clear renamed bits for a clean baseline
  // Fake records in categories 0/1/2/3 (high nibble must survive moves).
  db.records.push(
    { cell: 0, uniqueID: 900, attr: 0x00 },
    { cell: 0, uniqueID: 901, attr: 0x11 },
    { cell: 0, uniqueID: 902, attr: 0x02 },
    { cell: 0, uniqueID: 903, attr: 0x03 },
    { cell: 0, uniqueID: 904, attr: 0x04 },
  );
  const cats = () => db.records.map(r => r.attr);
  // Direct 68k call: A322 word + BRA-self, arguments on the stack.
  unpark();
  const scratch = palm.heap.alloc(64);
  const codeP = scratch, argsP = scratch + 16, catP = scratch + 48;
  cpu.w16(codeP, 0xA322); cpu.w16(codeP + 2, 0x60FE);
  const callEdit = (cur, titleStrID, numUneditable, ref) => {
    cpu.w16(catP, cur);
    cpu.w32(argsP, ref === undefined ? dbRef : ref);
    cpu.w32(argsP + 4, catP);
    cpu.w32(argsP + 8, titleStrID);
    cpu.w16(argsP + 12, (numUneditable & 0xFF) << 8); // UInt8 in the high byte
    cpu.a[7] = argsP; cpu.pc = codeP; cpu.d[0] = 0x5A5A;
    run(100000);
  };
  const finish = () => { tap(...BTN.ok); run(200000); return { ret: cpu.d[0] & 0xFFFF, category: cpu.r16(catP) }; };

  // Invalid database: returns false, no dialog.
  callEdit(1, 10001, 1, 0);
  ok(!palm.catEdit && (cpu.d[0] & 0xFFFF) === 0, 'C0: bad db returns false without a dialog');

  // C1: display, selection, default title, categoryP = last selected.
  callEdit(2, 10001, 1);
  ok(!!palm.catEdit && palm.catEdit.title === '\x83J\x83e\x83S\x83\x8a\x82\xf0\x95\xd2\x8fW' && palm.catEdit.sel === 2,
    'C1: dialog up, default title, current category (Personal) selected');
  ok(JSON.stringify(palm._catEditItems(palm.catEdit)) === '[1,2,3]', 'C1: editable list excludes Unfiled');
  rowTap(tap, 0); // Business
  ok(palm.catEdit.sel === 1, 'C1: row tap selects Business');
  let r = finish();
  ok(r.ret === 0 && r.category === 1, 'C1: OK returns false (current untouched), categoryP = last selected (1)');

  // C2: New, with a cancelled attempt first.
  const lastUidBefore = cpu.r8(blk.addr + 274);
  callEdit(1, 10001, 1);
  tap(...BTN.newBtn); typeStr('Temp'); tap(...BTN.subCancel);
  ok(palm.catEdit.mode === 'list' && !palm._catLabels(db).includes('Temp'), 'C2: name-entry Cancel discards the new category');
  tap(...BTN.newBtn); typeStr('Hobby'); tap(...BTN.subOk);
  ok(palm._catLabels(db)[4] === 'Hobby' && palm.catEdit.sel === 4, 'C2: New adds Hobby at slot 4 and selects it');
  ok((cpu.r16(blk.addr) & (1 << 4)) !== 0, 'C2: renamed bit set for the new category');
  ok(cpu.r8(blk.addr + 258 + 4) === ((lastUidBefore + 1) & 0xFF) && cpu.r8(blk.addr + 274) === ((lastUidBefore + 1) & 0xFF),
    'C2: unique ID assigned from lastUniqueID');
  r = finish();
  ok(r.ret === 0 && r.category === 4, 'C2: OK returns false, categoryP = new category (4)');

  // C3: rename the current category -> true.
  callEdit(4, 10001, 1);
  tap(...BTN.rename); backspaces(5); typeStr('Sport');
  palm.queueKey(10); run(100000); // Enter confirms the name entry
  ok(palm._catLabels(db)[4] === 'Sport' && palm.catEdit.mode === 'list', 'C3: Rename (Enter) updates the label');
  r = finish();
  ok(r.ret === 1 && r.category === 4, 'C3: renaming the current category returns true');

  // C4: delete (cancel first), records move to Unfiled.
  callEdit(3, 10001, 1); // current = Travel
  rowTap(tap, 2); // Travel
  tap(...BTN.del);
  ok(palm.catEdit.mode === 'confirmDelete', 'C4: Delete asks for confirmation');
  tap(...BTN.subCancel);
  ok(palm._catLabels(db)[3] === 'Travel', 'C4: confirmation Cancel keeps the category');
  tap(...BTN.del); tap(...BTN.subOk);
  ok(palm._catLabels(db)[3] === '', 'C4: Delete clears the label');
  ok((cpu.r16(blk.addr) & (1 << 3)) === 0, 'C4: renamed bit cleared on delete');
  ok(JSON.stringify(cats()) === JSON.stringify([0x00, 0x11, 0x02, 0x00, 0x04]),
    'C4: deleted category records moved to Unfiled, others untouched (attrs=' + cats().map(a => a.toString(16)) + ')');
  ok(palm.catEdit.sel === 4, 'C4: selection moves to the next category (Sport)');
  r = finish();
  ok(r.ret === 1 && r.category === 4, 'C4: deleting the current category returns true');

  // C5: merge by renaming onto an existing name (cancel first).
  callEdit(1, 10001, 1); // current = Business (the merge target)
  rowTap(tap, 1); // Personal
  tap(...BTN.rename); backspaces(8); typeStr('Business'); tap(...BTN.subOk);
  ok(palm.catEdit.mode === 'confirmMerge', 'C5: rename onto an existing name asks to merge');
  tap(...BTN.subCancel);
  ok(palm._catLabels(db)[2] === 'Personal', 'C5: merge Cancel keeps both categories');
  tap(...BTN.rename); backspaces(8); typeStr('Business'); tap(...BTN.subOk); tap(...BTN.subOk);
  ok(palm._catLabels(db)[2] === '' && palm.catEdit.sel === 1, 'C5: merge clears the source, selects the target');
  ok(JSON.stringify(cats()) === JSON.stringify([0x00, 0x11, 0x01, 0x00, 0x04]),
    'C5: merged records moved to the target category');
  r = finish();
  ok(r.ret === 0 && r.category === 1, 'C5: merging into the current category returns false');

  // C6: merging the current category away -> true.
  callEdit(4, 10001, 1); // current = Sport
  tap(...BTN.rename); backspaces(5); typeStr('Business'); tap(...BTN.subOk); tap(...BTN.subOk);
  ok(palm._catLabels(db)[4] === '', 'C6: current category merged away');
  ok(JSON.stringify(cats()) === JSON.stringify([0x00, 0x11, 0x01, 0x00, 0x01]),
    'C6: its records moved to Business');
  r = finish();
  ok(r.ret === 1 && r.category === 1, 'C6: merging the current category returns true, categoryP = target');

  // C7: uneditable protection (2 uneditable: Unfiled + Business).
  callEdit(0, 10001, 2);
  ok(JSON.stringify(palm._catEditItems(palm.catEdit)) === '[]' && palm.catEdit.sel === -1,
    'C7: no editable categories listed');
  tap(...BTN.rename); tap(...BTN.del);
  ok(palm.catEdit.mode === 'list' && palm._catLabels(db)[1] === 'Business',
    'C7: Rename/Delete are no-ops with no editable selection');
  tap(...BTN.newBtn); typeStr('Extra'); tap(...BTN.subOk);
  ok(palm._catLabels(db)[2] === 'Extra' && palm.catEdit.sel === 2, 'C7: New still works, reuses slot 2');
  r = finish();
  ok(r.ret === 0 && r.category === 2, 'C7: OK returns false, categoryP = Extra');

  // C8: custom tSTR title (Memo tSTR 1000 = "a memo").
  callEdit(2, 1000, 1);
  ok(!!palm.catEdit && palm.catEdit.title === 'a memo', 'C8: titleStrID resolves through the tSTR resource');
  r = finish();
  ok(r.ret === 0 && r.category === 2, 'C8: plain OK keeps the category');

  // C9: empty name stays in entry; duplicate New selects the existing one.
  callEdit(2, 10001, 1);
  tap(...BTN.newBtn); tap(...BTN.subOk);
  ok(palm.catEdit.mode === 'name', 'C9: empty name does not leave name entry');
  typeStr('Business'); tap(...BTN.subOk);
  ok(palm.catEdit.mode === 'list' && palm.catEdit.sel === 1
    && palm._catLabels(db).filter(s => s === 'Business').length === 1,
    'C9: duplicate New selects the existing category, adds nothing');
  r = finish();
  ok(r.category === 1, 'C9: categoryP follows the selection');

  // C10: merge into uneditable Unfiled, then delete the last editable.
  callEdit(2, 10001, 1); // current = Extra
  tap(...BTN.rename); backspaces(5); typeStr('Unfiled'); tap(...BTN.subOk); tap(...BTN.subOk);
  ok(palm._catLabels(db)[2] === '' && palm.catEdit.sel === -1, 'C10: merge into Unfiled clears the source');
  r = finish();
  ok(r.ret === 1 && r.category === 0, 'C10: categoryP = merge target (Unfiled) even though unlisted');
  callEdit(1, 10001, 1); // current = Business, the only editable left
  tap(...BTN.del); tap(...BTN.subOk);
  ok(palm._catLabels(db)[1] === '' && palm.catEdit.sel === -1, 'C10: last editable category deleted');
  ok(JSON.stringify(cats()) === JSON.stringify([0, 0x10, 0, 0, 0]),
    'C10: all records now in Unfiled (private bit preserved)');
  r = finish();
  ok(r.ret === 1 && r.category === 0, 'C10: categoryP falls back to Unfiled, not the deleted index');
  ok(palm.trapLog.length === 0 && !cpu.error, 'C: no unimplemented traps, no CPU error');
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
