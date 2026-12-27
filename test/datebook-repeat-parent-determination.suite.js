'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('bundleApp/Datebook.prc');
/*
 * ToDo 93 determination (§4-176): after the §4-170 fix (v162) the
 * only open question was whether a PARENT record's repeating
 * appointment reopens its Repeat dialog with the saved setting, or
 * as 'None' (the user's report). If the parent opens correctly,
 * a 'None' reading can only come from an exception record, whose
 * own repeat type is 0 -- i.e. 'None' is the correct display there.
 *
 * Determination drive (this test, Datebook2 binary, valid records
 * throughout; the two cases run on separate instances so their
 * appointments never share a day view):
 *  1. A stored WEEKLY parent, reselected in the day view, reopens
 *     the dialog with Week + the start weekday + the matching
 *     description. (Also pinned by datebook-repeat-weekdays-test.)
 *  2. A stored DAILY parent, opened from TOMORROW's occurrence,
 *     shows trigger "Daily" and the dialog on Day / "Every day".
 *     Occurrences of a valid parent are views onto the parent
 *     record in this app, so this is the parent case too.
 *  3. Editing an occurrence's text in the day view applies to the
 *     PARENT record (its description changes; no exception record
 *     is created and its repeat section is untouched). The same
 *     held for the date and time edits probed while determining
 *     this: in this Date Book build every day-view / Details edit
 *     of a repeating appointment targets the parent; the only
 *     occurrence-scoped UI is Delete's scope dialog (form 2100:
 *     Current / Future / All), and "Current" there removes the
 *     occurrence (an exception DATE in the parent), never leaving
 *     an exception record current in Details.
 *
 * Conclusion: the parent opens with its saved setting, so the
 * determination is case (a) -- for an exception record, 'None' is
 * the faithful display of its own repeat type (0). No OS change.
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

function boot() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(REAL, 'Datebook.prc'))), { systemBytes, installedApps: installed });
  const api = { cpu, palm };
  api.run = virtualRun(cpu, palm);
  api.setPen = (x, y, down) => { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  api.tap = (x, y, s) => { api.setPen(x, y, true); api.run(s || 400000); api.setPen(x, y, false); api.run(s || 400000); };
  api.typeStr = (s) => { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); api.run(120000); } };
  api.obj = (fid, oid) => { const f = palm._formById(fid); return f ? f.objects.find(o => o.id === oid) : null; };
  api.tapObj = (fid, oid) => { const o = api.obj(fid, oid); if (!o) return false; api.tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), 400000); api.run(1000000); return true; };
  api.db = () => palm.databases.find(d => d.name === 'DatebookDB');
  api.recText = (r) => { const a = cpu.r32(r.cell); const sz = palm.heap.logicalSizeOf(a); let s = ''; for (let i = 0; i < sz; i++) { const c = cpu.r8(a + i); s += (c >= 32 && c < 127) ? String.fromCharCode(c) : '.'; } return s; };
  api.newAppt = (text) => {
    api.tap(55, 153, 400000); api.run(2000000);
    if (palm.selTime) { api.tap(25, 146, 400000); api.run(1500000); }
    api.typeStr(text); api.run(500000);
    api.tap(80, 23, 400000); api.run(800000);
  };
  api.setRepeat = (btnId) => { api.tapObj(1000, 1016); api.tapObj(1300, 1313); api.tapObj(1400, btnId); api.tapObj(1400, 1430); api.tapObj(1300, 1316); api.run(1000000); };
  api.run(5000000);
  return api;
}

// ---- case 1: weekly parent, stored and reselected ----
{
  const api = boot();
  api.newAppt('Weekly93');
  api.setRepeat(1404); // Week
  api.tap(80, 23, 400000); api.run(800000);
  api.tapObj(1000, 1016);
  check('weekly parent Details trigger reads "Weekly"', !!api.obj(1300, 1313) && api.obj(1300, 1313).text === 'Weekly',
    'trigger=' + JSON.stringify(api.obj(1300, 1313) && api.obj(1300, 1313).text));
  api.tapObj(1300, 1313);
  const week = api.obj(1400, 1404), none = api.obj(1400, 1402), desc = api.obj(1400, 1428);
  const dow = new Date(Date.now() + 9 * 3600 * 1000).getUTCDay(); // Parm-local (UTC+09:00) today, pinned Friday
  const dayBtn = api.obj(1400, 1418 + dow);
  check('weekly parent reopen: Week selected, None not selected', !!week && week.value === 1 && !(none && none.value),
    'week=' + (week && week.value) + ' none=' + (none && none.value));
  check('weekly parent reopen: start weekday is on', !!dayBtn && dayBtn.value === 1, 'dow=' + dow + ' val=' + (dayBtn && dayBtn.value));
  check('weekly parent reopen: description names the weekday', !!desc && /^Every week on /.test(desc.fieldText || ''), JSON.stringify(desc && desc.fieldText));
  api.tapObj(1400, 1431); api.tapObj(1300, 1317);
  check('weekly case: no unimplemented traps', api.palm.trapLog.length === 0, JSON.stringify(api.palm.trapLog));
}

// ---- case 2+3: daily parent from tomorrow's occurrence; occurrence edit ----
{
  const api = boot();
  api.newAppt('Daily93');
  api.setRepeat(1403); // Day
  check('daily parent stored as one record', api.db().records.length === 1, 'records=' + api.db().records.length);
  // Tomorrow's tab of the week strip: the selected weekday button
  // (1003=Sunday..1009=Saturday) plus one. A fixed id only names
  // tomorrow on one weekday -- on other days it lands on an earlier
  // day, where the row tap creates a new empty appointment instead
  // of selecting the occurrence (§4-230). On Saturday, advance the
  // strip a week first (1010), then tap Sunday.
  let todayBtn = 1003;
  for (let id = 1003; id <= 1009; id++) { const o = api.obj(1000, id); if (o && o.value === 1) todayBtn = id; }
  if (todayBtn === 1009) { api.tapObj(1000, 1010); api.run(800000); api.tapObj(1000, 1003); }
  else api.tapObj(1000, todayBtn + 1);
  api.run(800000);
  api.tap(80, 23, 400000); api.run(800000);
  api.tapObj(1000, 1016);
  check('tomorrow occurrence Details trigger reads "Daily"', !!api.obj(1300, 1313) && api.obj(1300, 1313).text === 'Daily',
    'trigger=' + JSON.stringify(api.obj(1300, 1313) && api.obj(1300, 1313).text));
  api.tapObj(1300, 1313);
  const day = api.obj(1400, 1403), none = api.obj(1400, 1402), desc = api.obj(1400, 1428);
  check('daily parent reopen: Day selected, None not selected', !!day && day.value === 1 && !(none && none.value),
    'day=' + (day && day.value) + ' none=' + (none && none.value));
  check('daily parent reopen: description is "Every day"', !!desc && desc.fieldText === 'Every day', JSON.stringify(desc && desc.fieldText));
  api.tapObj(1400, 1431); api.tapObj(1300, 1317); api.run(500000);
  // Occurrence text edit goes to the parent; no exception record appears.
  api.tap(80, 23, 400000); api.run(800000);
  api.typeStr('X'); api.run(500000);
  api.tap(80, 100, 400000); api.run(1200000); // commit on an empty area of the same day
  if (api.palm.alert) { const b = api.palm.alert.buttons[0]; api.tap(b.x + (b.w >> 1), b.y + (b.h >> 1), 400000); api.run(1500000); }
  const recs = api.db().records.filter(r => api.recText(r).includes('Daily93'));
  check('occurrence edit landed in the parent record (still one Daily93 record)', recs.length === 1 && api.recText(recs[0]).includes('Daily93X'),
    'matches=' + recs.length + ' texts=' + api.db().records.map(r => api.recText(r)).join(' | '));
  if (recs.length === 1) {
    const a = api.cpu.r32(recs[0].cell);
    check('parent repeat section intact after the occurrence edit (type 1 = daily)', api.cpu.r8(a + 8) === 1, 'type=' + api.cpu.r8(a + 8));
  }
  check('daily case: no unimplemented traps', api.palm.trapLog.length === 0, JSON.stringify(api.palm.trapLog));
  check('daily case: app still running', !api.palm.appExited && !api.cpu.error, String(api.cpu.error || ''));
}

console.log(fails === 0 ? 'DATEBOOK-REPEAT-PARENT-DETERMINATION ALL PASS' : 'FAILURES: ' + fails);
process.exit(fails === 0 ? 0 : 1);
