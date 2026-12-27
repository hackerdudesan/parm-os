'use strict';
/*
 * PARM OS 3.5 - Datebook note-save regression test (2026-11-22).
 *
 * Bug (found 2026-11-21): a note typed in the Datebook note editor
 * (system form 10950) read back garbled after Done -> Details -> Note,
 * depending on the text AND the field's edit history ("HeXlp! Yo" ->
 * "HeXlp!4", digits of 6-8 chars gained a trailing \x14, 12+ chars
 * were truncated to 11 in the live field, a note edited down from
 * "Help!" to "Ab\nCdef" mangled its last character). The pre-fix
 * "good" cases were an illusion: the typed text overwrote the record
 * header, and the readback displayed those header bytes (the packed
 * "when") as if they were the note.
 *
 * Root causes (two, both in parmos.js):
 *  1. FldSetText ignored its offset/size arguments, so the field
 *     edited the bound handle's block at offset 0. Datebook binds the
 *     note field into the packed record (or the Details editor's copy
 *     of it) at the note's offset, so typing destroyed the packed
 *     header (when/flags) and the app's unpacker/packer then walked a
 *     ruined record. Fix: faithful Field Manager text regions --
 *     FldSetText stores offset+size, edits stay inside the region and
 *     grow/shift the block around it, FldCompactText shrinks it back,
 *     and the FieldType struct (text @12, textLen @24, textBlockSize
 *     @26) is maintained.
 *  2. The day-view row tap opened the note editor at all because our
 *     Table Manager started the in-place edit only on a second tap:
 *     the app received tblSelect with TblEditing() == false and (like
 *     a note-icon select) navigated to the note view, binding a
 *     note-less record (its own "Invalid record" assert path). The
 *     real Table Manager starts the edit before tblSelect is
 *     delivered. Fix: a tap on a text cell starts the edit first;
 *     a tap inside the cell already being edited goes to the edit
 *     field and generates no tblSelect.
 *
 * Flow per case (the app's real route): NEW -> Set Time dialog OK
 * (accept the suggested time -- NEW opens the dialog, as on real
 * hardware, since the DmSeekRecordInCategory / SysInsertionSort
 * fixes; the appointment under test is therefore a TIMED one, whose
 * description cell the day view marks narrowTextTableItem) -> row
 * tap (selects the appointment; description edit) -> Details ->
 * Note -> type -> Done -> (Details OK if the popup is still up) ->
 * Details -> Note -> read back exactly. 'EDIT:<pre>|<target>' types
 * <pre>, backspaces it away, then types <target>. In specs, \n is a
 * newline.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const D = __dirname + '/../bundleApp/';
const PEN = 0xFF0000;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS' : 'FAIL') + ' ' + m); if (!c) fails++; };

function oneRun(spec) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
  const run = virtualRun(cpu, palm);
  function setPen(down, x, y) { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
  function tap(x, y, steps) { setPen(true, x, y); run(steps || 300000); setPen(false, x, y); run(steps || 300000); }
  function typeStr(s) { for (const ch of s) { palm.queueKey(ch === '\n' ? 0x0A : ch.charCodeAt(0)); run(120000); } }
  const form = () => palm.activeForm && palm.activeForm.id;
  run(3000000);
  tap(55, 153, 400000);            // NEW
  run(3000000);
  if (!palm.selTime) return { spec, err: 'Set Time dialog did not open on NEW' };
  tap(25, 146, 400000);            // OK in the Set Time dialog (suggested time)
  run(1500000);
  if (form() !== 1000) return { spec, err: 'not day view after Set Time OK, form=' + form() };
  tap(80, 23, 400000);             // select the appointment (description cell)
  run(1000000);
  if (form() !== 1000) return { spec, err: 'row tap left the day view, form=' + form() };
  let target = spec;
  if (spec.startsWith('DESC:')) {  // DESC:<description>|<note>
    const parts = spec.slice(5).split('|');
    typeStr(parts[0]);
    run(300000);
    target = parts[1];
  }
  tap(86, 153, 400000);            // Details
  run(1000000);
  if (form() !== 1300) return { spec, err: 'details did not open, form=' + form() };
  tap(139, 147, 400000);           // Note
  run(1000000);
  if (form() !== 10950) return { spec, err: 'note editor did not open, form=' + form() };
  const fld = palm._formById(10950).objects.find(o => o.type === 0);
  tap(40, 30, 300000);             // focus the field
  if (target.startsWith('EDIT:')) {
    const parts = target.slice(5).split('|');
    const pre = parts[0].replace(/\\n/g, '\n');
    typeStr(pre);
    for (let i = 0; i < pre.length + 2; i++) { palm.queueKey(0x08); run(60000); }
    target = parts[1];
  }
  target = target.replace(/\\n/g, '\n');
  typeStr(target);
  run(300000);
  const liveText = palm._fldText(fld);
  tap(16, 153, 400000);            // Done (note)
  run(1500000);
  if (form() === 1300) { tap(19, 147, 400000); run(1500000); } // Details OK
  if (form() !== 1000) return { spec, err: 'not day view after note Done, form=' + form(), liveText };
  tap(86, 153, 400000);            // Details again
  run(1000000);
  if (form() !== 1300) return { spec, err: 'details did not reopen, form=' + form(), liveText };
  tap(139, 147, 400000);           // Note again
  run(1000000);
  if (form() !== 10950) return { spec, err: 'note did not reopen, form=' + form(), liveText };
  const fld2 = palm._formById(10950).objects.find(o => o.type === 0);
  const back = palm._fldText(fld2);
  return { spec, target, liveText, back, traps: palm.trapLog.length, cpuErr: !!cpu.error };
}

const CASES = [
  'Help!',                 // looked OK before the fix (header illusion)
  'HeXlp! Yo',             // was "HeXlp!4"
  'HeXlp!\\nYo',           // was "HeXlp!\x1C"
  '123456',                // gained a trailing \x14
  '12345678',              // gained a trailing \x14
  '123456789',
  '1234567890',
  '123456789012',          // was truncated to 11 chars while typing
  '1234567890123456789012345', // 25 chars: several block growths
  'Ab\\nCdef',             // straight-typed 7 chars with newline
  'ABCDEF YZ',             // space at the old flags-byte position
  'A',                     // single character
  'EDIT:Help!|Ab\\nCdef',  // the original edit-history repro
  'EDIT:123456789012|Hi',  // type long, erase, type short (shrink path)
  'EDIT:Hi|0123456789ABCDEF', // type short, erase, type long (grow path)
  'DESC:Meet|HeXlp! Yo',   // description shifts the note offset
];

for (const spec of CASES) {
  const r = oneRun(spec);
  const label = JSON.stringify(spec);
  if (r.err) { ok(false, label + ' :: ' + r.err + ' live=' + JSON.stringify(r.liveText)); continue; }
  ok(r.liveText === r.target, label + ' live text exact (got ' + JSON.stringify(r.liveText) + ')');
  ok(r.back === r.target, label + ' readback exact (got ' + JSON.stringify(r.back) + ')');
  ok(r.traps === 0 && !r.cpuErr, label + ' zero unimplemented traps, no CPU error');
}
console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
