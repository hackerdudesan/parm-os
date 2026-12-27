'use strict';
/*
 * §4-54: a table cell's edit field inherits the item's font.
 *
 * User report 2026-11-27 20:35 (Address Edit screenshot): cells are
 * displayed in Large Bold, but tapping one to edit it switches the
 * text to the standard font. The user's request: editing must use
 * the same font as the display.
 *
 * Measured facts (dev VM): Address Book's Edit form (1800) table
 * (1805) gives populated text items font 7 (largeBoldFont) via
 * TblSetItemFont (row 0 of a new contact, and every row once it has
 * text: fonts 7,0,7,0,7,... after filling rows 0/2/4). The app makes
 * ZERO FldSetFont calls while the edit field is loaded — on hardware
 * the Table Manager itself loads the item's font into the edit
 * field. Reference check (Cloudpilot + Palm OS 3.5 ROM, PalmVx):
 * "Yamada" in the Last name cell spans ink rows y20-29 (largeBold
 * height) both as a displayed item and while being edited.
 *
 * Parm OS created the shared table edit field with font 0 and never
 * updated it. Fix (general table path): _tblLoadText's editable
 * loads sync the field font from the item — in the data-bound path
 * and in _tblBindFreshEditField (fresh/stash binds). An app calling
 * FldSetFont afterwards still overrides, as on hardware.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp, parsePrc } = require('../prcloader.js');

const PEN = 0xFF0000;
const REAL = path.join(__dirname, '..', 'bundleApp');
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const APP_FILES = ['Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(__dirname, '..', 'bundleApp/Launcher.prc')));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(REAL, f))))];
const byCreator = {};
for (const b of installed) byCreator[parsePrc(b).creator] = b;

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.evtRateLimit = false;
launchApp(cpu, palm, byCreator['addr'], { systemBytes, installedApps: installed });
const vrun = virtualRun(cpu, palm);
function run(n) { try { vrun(n); } catch (e) { console.log('FAULT', e.message); } }
function tap(x, y) { cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(400000); cpu.mem[PEN] = 0; run(1500000); }
function tapCtl(form, text) { const o = form && form.objects.find(o => o.type === 1 && o.text === text); if (!o) return false; tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1)); return true; }

run(25000000);
check('address list (1000)', palm.activeForm && palm.activeForm.id === 1000, palm.activeForm && palm.activeForm.id);
tapCtl(palm.activeForm, 'New'); run(2000000);
check('edit form (1800)', palm.activeForm && palm.activeForm.id === 1800, palm.activeForm && palm.activeForm.id);
const tblObj = palm.activeForm.objects.find(o => o.type === 3);
const t = tblObj.table;
check('table 1805 found', tblObj && tblObj.id === 1805);
const rowY = (row) => { let y = tblObj.bounds.y; for (let i = 0; i < row; i++) y += t.rows[i].height || 11; return y + ((t.rows[row].height || 11) >> 1); };

check('row 0 text item font is largeBold (7)', t.items[0][1].font === 7, 'font=' + t.items[0][1].font);
tap(tblObj.bounds.x + 100, rowY(0)); run(800000);
check('editing started', t.editing === true);
check('edit field inherits font 7', t.editField && t.editField.font === 7,
  'ef.font=' + (t.editField && t.editField.font));

// Type into row 0, commit via row 2, then edit row 0 again: the
// inheritance must hold on every load, not just the first.
for (const ch of 'Yamada') { palm.queueKey(ch.charCodeAt(0)); run(100000); }
run(500000);
tap(tblObj.bounds.x + 100, rowY(2)); run(800000);
check('row 2 editing after commit tap', t.editing === true && t.currentRow === 2, 'row=' + t.currentRow);
check('row 0 item font still 7 after commit', t.items[0][1].font === 7, 'font=' + t.items[0][1].font);
tap(tblObj.bounds.x + 100, rowY(0)); run(800000);
check('re-editing row 0 keeps font 7', t.editField && t.editField.font === 7,
  'ef.font=' + (t.editField && t.editField.font));

// The invariant is ef.font === the item's font after the edit load,
// whatever the app maintains there — not a hard-coded font. Row 3
// (Company, empty) displays with font 0, but Address Book's own
// editable load proc sets the item font to largeBold for the row
// being edited (its way of choosing the field font on hardware);
// the field must follow the item to 7, which only happens if the
// sync runs AFTER the app's load proc.
const emptyRow = t.items.findIndex((r, i) => i > 2 && r && r[1] && r[1].font === 0);
if (emptyRow > 0) {
  tap(tblObj.bounds.x + 100, rowY(emptyRow)); run(800000);
  check('row ' + emptyRow + ': edit field font follows the item font after the load',
    t.editField && t.editField.font === t.items[emptyRow][1].font,
    'ef.font=' + (t.editField && t.editField.font) + ' item=' + t.items[emptyRow][1].font);
}
check('errorLog empty', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));
check('trapLog empty', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));

console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
process.exit(failures ? 1 : 0);
