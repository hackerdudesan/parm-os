'use strict';
/*
 * §4-53: form labels containing CR (0x0D) are multi-line on hardware.
 *
 * User report 2026-11-27 20:33: Date Book's Delete Event confirmation
 * (form 1600) showed "Delete selected□event?" — one character drawn
 * as the missing glyph. The user's guess (「改行では?」) was correct:
 * the label resource (object 1603) literally contains
 * "Delete selected<0x0D>event?" and on the real ROM (Cloudpilot +
 * Palm OS 3.5, PalmVx profile, measured in the dev VM) a form label
 * breaks the line at CR: "Delete selected" on line 1, "event?" on
 * line 2, line pitch = font height + leading (11 for bold).
 *
 * Parm OS drew the label as a single line, so the CR fell through to
 * the missing glyph. Fix (general label path only): the form parser
 * sizes a label's bounds from its CR-separated lines (width = widest
 * line, height = lines x pitch) and the label draw renders each line
 * at its own y. WinDrawChars is NOT changed: DispChars draws "\r" as
 * an explicit-length string and the ROM draws the missing glyph
 * there (§4-48, pinned by dispchars-test.js).
 *
 * CR-in-label is a widespread PilRC convention (AddressBook 1600 /
 * 1900, Datebook 1500 / 1700 / 2100, ToDo 1500 / 1600, System 11000 /
 * 13200, AmidaDeGo 1400 / 1500, ...), so the general path matters.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

const PEN = 0xFF0000, FB = 0xF00000;
const DIR = __dirname + '/../bundleApp/';
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.evtRateLimit = false;
launchApp(cpu, palm, fs.readFileSync(DIR + 'Datebook.prc'), { systemBytes: fs.readFileSync(DIR + 'System.prc') });
const vrun = virtualRun(cpu, palm);
function run(n) { try { vrun(n); } catch (e) { console.log('FAULT', e.message); } }
function tap(x, y, s2 = 300000) { cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(s2); cpu.mem[PEN] = 0; run(s2); }
function tapObj(fid, oid) { const f = palm._formById(fid); const o = f && f.objects.find(o => o.id === oid); if (o) { tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1)); run(800000); } return !!o; }
function tapCtl(form, text) { const o = form && form.objects.find(o => o.type === 1 && o.text === text); if (!o) return false; tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1)); run(800000); return true; }
const ink = (x, y) => cpu.mem[FB + y * 160 + x] !== 0;
function inkCount(x0, y0, w, h) { let n = 0; for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (ink(x, y)) n++; return n; }

run(25000000);
check('datebook boots to day view', palm.activeForm && palm.activeForm.id === 1000);
tap(55, 153); run(2000000); // New
if (palm.selTime) { tap(25, 146); run(1500000); } // Select Time dialog -> OK
for (const ch of 'DelTest') { palm.queueKey(ch.charCodeAt(0)); run(120000); }
run(500000);
tap(80, 23); run(800000); // select the event
tapObj(1000, 1016); // Details
check('details dialog (1300)', palm.activeForm.id === 1300, palm.activeForm && palm.activeForm.id);
tapObj(1300, 1318); // Delete...
check('delete confirmation (1600)', palm.activeForm.id === 1600, palm.activeForm && palm.activeForm.id);

const label = palm.activeForm.objects.find(o => o.id === 1603);
check('label 1603 found', !!label);
if (label) {
  check('label bounds span two lines', label.bounds.h === 22, JSON.stringify(label.bounds));
  check('label width is the widest line ("Delete selected")', label.bounds.w === 79, 'w=' + label.bounds.w);
  check('label origin unchanged', label.bounds.x === 34 && label.bounds.y === 80, JSON.stringify(label.bounds));
}
// The pre-fix missing-glyph box sat right after "selected" on line 1
// (x ~112-118, y ~82-89). After the fix that area is empty...
check('no missing-glyph box after "selected" on line 1', inkCount(114, 80, 20, 12) === 0,
  'ink=' + inkCount(114, 80, 20, 12));
// ...and "event?" is rendered on line 2 (ink rows y 92-101 at x 34..).
check('"event?" drawn on line 2', inkCount(34, 92, 40, 10) > 20, 'ink=' + inkCount(34, 92, 40, 10));

tapCtl(palm.activeForm, 'Cancel'); run(1000000);
check('cancel dismisses the confirmation', palm.activeForm.id !== 1600, palm.activeForm && palm.activeForm.id); // NB: the app then exits Details to the day view — the §4-32 side find, not §4-53 scope
check('errorLog empty', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));
check('trapLog empty', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));

console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
process.exit(failures ? 1 : 0);
