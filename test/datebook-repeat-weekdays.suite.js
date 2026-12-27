'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/DatebookReference.prc', 'bundleApp/Datebook.prc', 'bundleApp/MemoPad.prc', 'bundleApp/ToDo.prc', 'bundleApp/AddressBook.prc', 'bundleApp/Snakey.prc');
/*
 * §4-170 (ToDo 110 / 93): Date Book's Change Repeat dialog — weekly
 * day-of-week buttons were dead in Parm.
 *
 * Root cause (general path, two linked defects):
 *  1. CtlSetValue ($A112) stored PUSH BUTTON values in o.state (the
 *     momentary pressed channel) instead of the persistent value
 *     channel (o.value + attr "on" bit) that CtlGetValue /
 *     FrmGetControlValue read. The dialog sets its weekday buttons
 *     with CtlSetValue (start day on, the rest off) and reads them
 *     back with FrmGetControlValue, so every weekday read as off:
 *     the app logged "weekly appt. repeats on no days", the
 *     description stayed "Every day", and saved weekly records
 *     carried a days-of-week mask of 0.
 *  2. Ungrouped push buttons (group 0) were never toggled by
 *     control tracking. The dialog's weekday buttons are group 0:
 *     on hardware CtlHandleEvent toggles them before ctlSelect is
 *     delivered (like a checkbox), and Date Book's handler only
 *     reads the values back — it never writes the tapped button.
 *     Parm now toggles group-0 push buttons in the penUp tracking
 *     (and in the FrmDoDialog poll), and ctlSelect carries the
 *     post-tracking value in its `on` field (Event.h).
 *
 * Documented basis (Palm OS SDK Reference 3003-002, Controls):
 *   void CtlSetValue(ControlType *controlP, Int16 newValue)
 *   "For graphical controls, push buttons, or check boxes, specify
 *   0 for off, nonzero for on... This function works only with
 *   graphical controls, sliders, push buttons, and check boxes."
 * Trap numbers from CoreTraps.h: CtlGetValue 0xA111, CtlSetValue
 * 0xA112. FrmSetControlValue / FrmSetControlGroupSelection now keep
 * the attr "on" bit in sync with the value channel as well.
 *
 * Reference comparison (tools/compare, OS 3.5 ROM, same binary,
 * 1bpp): at the week-selected / mon-added / tue-added / sun-off
 * checkpoints the weekday buttons and the repeat-type row match
 * the reference to within 0-4 px per button with identical ink,
 * and the description text is the same string with the same wrap
 * (the description FIELD's frame is offset ~2px in Parm — a
 * pre-existing cosmetic difference, present before this fix and
 * unrelated to the dialog state).
 *
 * ToDo 93 separation: the parent record reopens below with its
 * weekly repeat intact. (An exception record created by editing
 * one occurrence is a separate record; the headless drive here
 * opens the parent occurrence, as a user does from another
 * occurrence day.)
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp } = require(path.join(BASE, 'prcloader.js'));
const { virtualRun } = require('./vclock.js');
const REAL = path.join(BASE, 'bundleApp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const APP_FILES = ['Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/Launcher.prc')));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(REAL, f))))];
const PEN = 0xFF0000;
// Pin the wall clock to 2026-12-18 05:30 UTC = 14:30 JST (Friday)
// so the appointment's start weekday is deterministic regardless
// of the host timezone (Parm's factory zone is UTC+09:00; reading
// the host UTC weekday broke this suite on JST Saturdays).
{
  const realNow = Date.now;
  const start = realNow();
  const pinned = Date.UTC(2026, 11, 18, 5, 30, 0);
  Date.now = () => pinned + (realNow() - start);
}

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ABBR = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function descFor(days) { // days: array of weekday numbers, Sunday-first order
  const sorted = [...days].sort((a, b) => a - b);
  if (sorted.length === 1) return 'Every week on ' + FULL[sorted[0]];
  const names = sorted.map(d => ABBR[d]);
  if (names.length === 2) return 'Every week on ' + names[0] + ' and ' + names[1];
  return 'Every week on ' + names.slice(0, -1).join(', ') + ', and ' + names[names.length - 1];
}

function exercise(tag, prcPath) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(prcPath)), { systemBytes, installedApps: installed });
  const run = virtualRun(cpu, palm);
  function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
  function tap(x, y, s) { setPen(x, y, true); run(s || 400000); setPen(x, y, false); run(s || 400000); }
  function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
  function obj(fid, oid) { const f = palm._formById(fid); return f ? f.objects.find(o => o.id === oid) : null; }
  function tapObj(fid, oid) { const o = obj(fid, oid); if (!o) return false; tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), 400000); run(1000000); return true; }
  const dayId = (dow) => 1418 + dow; // S M T W T F S buttons, group 0
  const dayVals = () => [0, 1, 2, 3, 4, 5, 6].map(d => { const o = obj(1400, dayId(d)); return o && o.value ? 1 : 0; });
  const desc = () => { const o = obj(1400, 1428); return o && o.fieldText; };
  const weekVal = () => { const o = obj(1400, 1404); return o && o.value ? 1 : 0; };

  const dow = new Date(Date.now() + 9 * 3600 * 1000).getUTCDay(); // Parm-local (UTC+09:00) today, pinned Friday
  const d2 = (dow + 1) % 7, d3 = (dow + 2) % 7;
  const mask = (days) => days.reduce((m, d) => m | (1 << d), 0);

  run(5000000);
  tap(55, 153, 400000); run(2000000);
  if (palm.selTime) { tap(25, 146, 400000); run(1500000); }
  typeStr('WeeklyPin'); run(500000);
  tap(80, 23, 400000); run(800000);
  tapObj(1000, 1016); // Details
  tapObj(1300, 1313); // Repeat
  check(tag + ': repeat dialog opens (1400)', palm.activeForm && palm.activeForm.id === 1400, 'form=' + (palm.activeForm && palm.activeForm.id));
  tapObj(1400, 1404); // Week
  check(tag + ': Week is the selected repeat type', weekVal() === 1, 'val=' + weekVal());
  check(tag + ': start weekday is on, the other six are off (CtlSetValue round-trip)',
    JSON.stringify(dayVals()) === JSON.stringify([0, 1, 2, 3, 4, 5, 6].map(d => d === dow ? 1 : 0)), dayVals().join(','));
  check(tag + ': description names the start day', desc() === descFor([dow]), JSON.stringify(desc()));
  tapObj(1400, dayId(d2)); // toggle the next weekday on (OS tracking, group 0)
  check(tag + ': tapped weekday toggles on', dayVals()[d2] === 1 && dayVals()[dow] === 1, dayVals().join(','));
  check(tag + ': description follows the toggle', desc() === descFor([dow, d2]), JSON.stringify(desc()));
  tapObj(1400, dayId(d3));
  check(tag + ': third weekday toggles on, description lists three days',
    dayVals()[d3] === 1 && desc() === descFor([dow, d2, d3]), dayVals().join(',') + ' / ' + JSON.stringify(desc()));
  tapObj(1400, dayId(d2)); // toggle it back off
  check(tag + ': tapped weekday toggles back off', dayVals()[d2] === 0 && desc() === descFor([dow, d3]),
    dayVals().join(',') + ' / ' + JSON.stringify(desc()));
  tapObj(1400, 1430); // OK
  check(tag + ': Details trigger reads "Weekly"', obj(1300, 1313) && obj(1300, 1313).text === 'Weekly',
    JSON.stringify(obj(1300, 1313) && obj(1300, 1313).text));
  // Reopen within the same Details session: the working copy must
  // round-trip (this is the ToDo 93 path for the parent record).
  tapObj(1300, 1313);
  check(tag + ': reopened dialog still shows Week + the chosen days',
    weekVal() === 1 && JSON.stringify(dayVals()) === JSON.stringify([0, 1, 2, 3, 4, 5, 6].map(d => (d === dow || d === d3) ? 1 : 0)),
    'week=' + weekVal() + ' days=' + dayVals().join(','));
  check(tag + ': reopened description is unchanged', desc() === descFor([dow, d3]), JSON.stringify(desc()));
  tapObj(1400, 1431); // Cancel
  tapObj(1300, 1316); // Details OK
  run(1000000);
  const db = palm.databases.find(d => d.name === 'DatebookDB');
  const rec = db && db.records.find(r => {
    const a = cpu.r32(r.cell); const sz = palm.heap.logicalSizeOf(a);
    let s = ''; for (let i = 0; i < sz; i++) { const c = cpu.r8(a + i); s += (c >= 32 && c < 127) ? String.fromCharCode(c) : '.'; }
    return s.includes('WeeklyPin');
  });
  check(tag + ': weekly record stored', !!rec, 'records=' + (db && db.records.length));
  if (rec) {
    const a = cpu.r32(rec.cell);
    // Repeat section at offset 8: type @8, daysOfWeek mask @13.
    check(tag + ': record encodes repeatWeekly (type 2)', cpu.r8(a + 8) === 2, 'type=' + cpu.r8(a + 8));
    check(tag + ': record days-of-week mask matches the dialog', cpu.r8(a + 13) === mask([dow, d3]),
      'mask=0x' + cpu.r8(a + 13).toString(16) + ' expected 0x' + mask([dow, d3]).toString(16));
  }
  // Stored parent reopen: select today's occurrence, Details, Repeat.
  tap(80, 23, 400000); run(800000);
  tapObj(1000, 1016);
  check(tag + ': stored parent Details trigger reads "Weekly"',
    palm.activeForm && palm.activeForm.id === 1300 && obj(1300, 1313) && obj(1300, 1313).text === 'Weekly',
    'form=' + (palm.activeForm && palm.activeForm.id) + ' trigger=' + JSON.stringify(obj(1300, 1313) && obj(1300, 1313).text));
  tapObj(1300, 1313);
  check(tag + ': stored parent reopen shows Week + days + description (ToDo 93)',
    weekVal() === 1 && dayVals()[dow] === 1 && dayVals()[d3] === 1 && desc() === descFor([dow, d3]),
    'week=' + weekVal() + ' days=' + dayVals().join(',') + ' desc=' + JSON.stringify(desc()));
  tapObj(1400, 1431); tapObj(1300, 1317);
  const badReports = palm.errorLog.filter(e => e.kind === 'app' && /repeats on no days|Invalid index|Error saving appointment/.test(e.detail || ''));
  check(tag + ': no "repeats on no days" / save-error app reports', badReports.length === 0, JSON.stringify(badReports));
  check(tag + ': zero unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
  check(tag + ': app still running', !palm.appExited && !cpu.error, String(cpu.error || ''));
}

exercise('Datebook2', path.join(REAL, 'Datebook.prc'));
exercise('Genuine', path.join(BASE, 'testapp/DatebookReference.prc'));

console.log(fails === 0 ? 'DATEBOOK-REPEAT-WEEKDAYS ALL PASS' : ('DATEBOOK-REPEAT-WEEKDAYS FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
