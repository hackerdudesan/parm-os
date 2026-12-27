'use strict';
/*
 * PARM OS 3.5 - text input tests (2026-11-21).
 * Characters are delivered one at a time as keyDown events through the
 * ordinary event queue (the Graffiti / system-keyboard path):
 *   1. Datebook note editor (system form 10950, real field): type,
 *      backspace, save via Done, then reopen through Details -> Note
 *      and confirm the app itself persisted the text.
 *   2. Datebook day-view table: typing starts an in-place edit on the
 *      current text row via the table's edit field; committing (tap on
 *      another row -> the app's save proc) stores the description, and
 *      the app's own load proc reads it back.
 *   3. Up/down arrow keys (the page keyboard's big ↑/↓ buttons, chr
 *      0x1E/0x1F) move the insertion point one line in a multi-line
 *      field, keeping the column. The edited note is then read back
 *      through Details -> Note as well.
 * The note editor is reached through Details -> Note, the app's real
 * route: a day-view row tap selects the appointment and starts the
 * in-place description edit (see test/note-save-test.js for the
 * note-save corruption this used to interact with, fixed 2026-11-22).
 *
 * Flow update (2026-11-22): NEW now opens the Set Time dialog, as on
 * real hardware (it did not while DmSeekRecordInCategory returned a
 * wrong error code and SysInsertionSort misread its arguments). The
 * test accepts the suggested time with OK, so the appointment under
 * test is a TIMED one -- the flow that exposed the lost-description
 * bug (the day view marks a timed appointment's description cell
 * narrowTextTableItem, which the Table Manager must treat as text).
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');
const { saveFbPng } = require('./dump-png.js');
const D = __dirname + '/../bundleApp/';
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
// §4-36: virtual clock advancing with executed steps at the CPU's
// native tick rate (~10 ms per 16384 steps: 4 cycles/step, 100
// ticks/s), so the timed waits' tick bonuses track the cycle clock
// instead of swamping it (a faster clock made ctlRepeat fire
// dozens of times per tap). The EvtGetEvent pacing (§4-103;
// formerly the §4-36 rate limit) and the timed waits read this
// clock through palm.nowFn, so both resolve in virtual time
// inside this
// suite's step budgets; on the real clock a budget is consumed
// by wait polls before a single 1/60 s interval elapses,
// starving the app of iterations.
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
const PEN = 0xFF0000;
const run = virtualRun(cpu, palm, { base: 0 });
function setPen(down, x, y) { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, steps) { setPen(true, x, y); run(steps || 300000); setPen(false, x, y); run(steps || 300000); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS' : 'FAIL') + ' ' + m); if (!c) fails++; };
run(3000000);
tap(55, 153, 400000);            // NEW
run(3000000);
ok(!!palm.selTime, 'NEW opens the Set Time dialog (real-hardware flow)');
tap(25, 146, 400000);            // OK in Set Time: accept the suggested time
run(1500000);
ok(!palm.selTime && palm.activeForm && palm.activeForm.id === 1000, 'back on day view after Set Time OK');
tap(80, 23, 400000);             // row tap: select the appointment (description edit)
run(1000000);
ok(palm.activeForm && palm.activeForm.id === 1000, 'row tap stays on the day view');
tap(86, 153, 400000);            // Details...
run(1000000);
ok(palm.activeForm && palm.activeForm.id === 1300, 'details popup open');
tap(139, 147, 400000);           // Note button
run(1000000);
ok(palm.activeForm && palm.activeForm.id === 10950, 'note editor open');
const fld = palm._formById(10950).objects.find(o => o.type === 0);
tap(40, 30, 300000);             // focus the field
typeStr('Hello');
run(500000);
ok(palm._fldText(fld) === 'Hello', 'note field: typed "Hello"');
saveFbPng(cpu, __dirname + '/shots/db-note-typed.png', 2);
palm.queueKey(0x08); run(120000); palm.queueKey(0x08); run(120000);
ok(palm._fldText(fld) === 'Hel', 'note field: backspace x2 -> "Hel"');
typeStr('p!');
ok(palm._fldText(fld) === 'Help!', 'note field: typed on -> "Help!"');
tap(16, 153, 400000);            // Done
run(1500000);
ok(palm.activeForm && palm.activeForm.id === 1000, 'back on day view');
tap(86, 153, 400000);            // Details...
run(1000000);
ok(palm.activeForm && palm.activeForm.id === 1300, 'details popup open');
tap(139, 147, 400000);           // Note button
run(1000000);
ok(palm.activeForm && palm.activeForm.id === 10950, 'note editor reopened via Details -> Note');
const fld2 = palm._formById(10950).objects.find(o => o.type === 0);
ok(palm._fldText(fld2) === 'Help!', 'note persisted through the app save path');
tap(16, 153, 400000);            // Done (note) -> back to Details popup
run(1500000);
if (palm.activeForm && palm.activeForm.id === 1300) { tap(19, 147, 400000); run(1500000); } // OK
ok(palm.activeForm && palm.activeForm.id === 1000, 'day view again after Details OK');
// Day-view table in-place editing of the description.
typeStr('Meet');
run(500000);
const tblObj = palm._formById(1000).objects.find(o => o.type === 3);
ok(tblObj.table.editing === true, 'table edit started by typing');
ok(tblObj.table.editField && palm._fldText(tblObj.table.editField) === 'Meet', 'edit field holds "Meet"');
tap(80, 45, 400000);             // commit via another row
run(1500000);
// §4-103: the read-back runs the app's load-data proc as a
// callback, which cannot execute while the CPU is suspended --
// and under the EvtGetEvent pacing the idle app is parked in a
// no-event wait at almost any observation point, so the proc
// would be discarded and the read-back stale. Un-park first:
// jump the virtual clock past the pending wait's deadline and
// poll it resolved, then read back before the app parks again.
run.unpark();
for (let g = 0; cpu.suspended && g < 100; g++) cpu.step();
const readBack = palm._tblLoadText(tblObj, 0, 2, false);
ok(readBack === 'Meet', 'description read back via the app load proc: "Meet"');
saveFbPng(cpu, __dirname + '/shots/db-desc-day.png', 2);
// ---- arrow keys, on the same appointment's note reopened at the end ----
// (Runs last: this segment re-edits the note down to "Ab\nCdef" --
// the original note-save corruption case -- and now asserts that the
// edited note persists through the app save path too.)
tap(86, 153, 400000);            // Details...
run(1000000);
tap(139, 147, 400000);           // Note button
run(1000000);
ok(palm.activeForm && palm.activeForm.id === 10950, 'note editor open for the arrow-key checks');
const fld3 = palm._formById(10950).objects.find(o => o.type === 0);
tap(40, 30, 300000);             // focus the field
for (let i = 0; i < 10; i++) { palm.queueKey(0x1D); run(60000); }   // insPt to the end
for (let i = 0; i < 10; i++) { palm.queueKey(0x08); run(60000); }   // clear the text
ok(palm._fldText(fld3) === '', 'arrow checks: field cleared');
typeStr('Ab');
palm.queueKey(0x0A); run(120000);            // Enter -> second line
typeStr('Cdef');
ok(palm._fldText(fld3) === 'Ab\nCdef' && fld3.insPt === 7, 'arrow checks: two lines, insPt at end');
palm.queueKey(0x1E); run(120000);            // chrUpArrow
ok(fld3.insPt === 2, 'up arrow: insPt to line 1, column clamped (insPt=' + fld3.insPt + ')');
typeStr('X');
ok(palm._fldText(fld3) === 'AbX\nCdef' && fld3.insPt === 3, 'typing after up arrow inserts on line 1');
palm.queueKey(0x08); run(120000);            // remove the X again
palm.queueKey(0x1F); run(120000);            // chrDownArrow
ok(palm._fldText(fld3) === 'Ab\nCdef' && fld3.insPt === 5, 'down arrow: insPt to line 2, same column (insPt=' + fld3.insPt + ')');
tap(16, 153, 400000);            // Done (note) -> back to Details popup
run(1500000);
if (palm.activeForm && palm.activeForm.id === 1300) { tap(19, 147, 400000); run(1500000); } // OK
ok(palm.activeForm && palm.activeForm.id === 1000, 'back on day view after arrow-key checks');
tap(86, 153, 400000);            // Details...
run(1000000);
tap(139, 147, 400000);           // Note button
run(1000000);
const fld4 = palm._formById(10950).objects.find(o => o.type === 0);
ok(palm._fldText(fld4) === 'Ab\nCdef', 'arrow-edited note persisted: "Ab\\nCdef"');
tap(16, 153, 400000);            // Done (note)
run(1500000);
if (palm.activeForm && palm.activeForm.id === 1300) { tap(19, 147, 400000); run(1500000); } // OK
ok(palm.trapLog.length === 0, 'zero unimplemented traps (got ' + JSON.stringify(palm.trapLog.slice(0, 3)) + ')');
ok(!cpu.error && !palm.appExited, 'no CPU error, app still running');
console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
