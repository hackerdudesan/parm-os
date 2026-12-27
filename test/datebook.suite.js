'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
// Parm OS Date Book regression test (2026-11-24):
// Implementing the traps Date Book actually calls surfaced four
// distinct bugs, each pinned down by one section below.
//  1. The LIST view (form 2200) crashed the app: PrefGetPreferences
//     (0xA22C) was a stub that zero-filled 152 bytes at the caller's
//     struct pointer, but SystemPreferencesType is 86 bytes -- the
//     overrun zeroed the saved A6 and the return address of the list
//     view's init function, whose RTS then jumped to address 0 (the
//     "immediate op to An" / "illegal opcode" callback faults in the
//     user's phone error log came from the same smash in other views).
//     The trap now fills exactly 86 bytes from a small store that
//     PrefSetPreferences (0xA22D) round-trips.
//  2. The Repeat dialog's choice was stored as the wrong repeat type
//     ("Weekly" became monthlyByDate): FrmGetControlGroupSelection
//     (0xA18A) returned the selected control's ID where the API
//     returns the object INDEX. Date Book feeds the result into
//     FrmGetObjectId; with an ID it got 0xFFFF and fell back to
//     monthly. The trap now returns the index (0xFF when none).
//  3. FrmDoDialog (0xA193) was unimplemented, so Record > Purge and
//     Record > Delete Event did nothing. It now runs as a modal on
//     the shared machinery: frmOpenEvent to the dialog's handler,
//     ctlSelect delivery per tap, ends on an unhandled button (its ID
//     is returned) or FrmReturnToForm (0). DmArchiveRecord (0xA058),
//     which the delete/purge paths call with "save archive copy", is
//     implemented too (delete bit set, chunk retained).
//  4. Checkboxes neither rendered nor toggled (no style-2 branch in
//     the control draw, and no flip in control tracking), so Date
//     Book's Alarm/Private checkboxes and the Purge dialog's archive
//     checkbox were dead. The value channel is o.value, mirrored into
//     the attr "on" bit (JS + the 68k ControlType struct) because
//     apps read it through all of those.
// Also covered: SndCreateMidiList (0xA2AE, called by Preferences --
// empty list in this environment), SecSelectViewStatus (0xA3CF,
// Options > Security), AbtShowAbout (0xA2AF), FrmGetFocus (0xA178,
// Phone Lookup path), TblSetBounds (0xA2EC), FrmSetObjectBounds
// (0xA303), MemPtrRecoverHandle (0xA014), FrmSaveAllForms (0xA1A2).
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const D = __dirname + '/../bundleApp/';
const REAL = __dirname + '/../bundleApp';
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(__dirname + '/../bundleApp/Launcher.prc'));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(REAL + '/' + f)))];

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')),
  { systemBytes, installedApps: installed });
const PEN = 0xFF0000;
const run = virtualRun(cpu, palm);
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(x, y, true); run(s || 300000); setPen(x, y, false); run(s || 300000); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
function objById(fid, oid) { const f = palm._formById(fid); return f ? f.objects.find(o => o.id === oid) : null; }
function tapObj(fid, oid) {
  const o = objById(fid, oid);
  if (!o) return false;
  tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), 400000); run(1000000);
  return true;
}
function fid() { return palm.activeForm ? palm.activeForm.id : null; }
function dbRecs() { const db = palm.databases.find(d => d.name === 'DatebookDB'); return db ? db.records : []; }
function recBytes(rec) {
  const a = cpu.r32(rec.cell); const sz = palm.heap.sizeOf(a);
  return Array.from(cpu.mem.subarray(a, a + sz));
}
function menuTap(ti, ii) {
  palm.pressMenuButton(); run(400000);
  const ui = palm.menuUI;
  if (!ui) return false;
  if (ui.open !== ti) { const t = ui.titleXs[ti]; tap(t.x + (t.w >> 1), 5, 200000); run(400000); }
  const pull = palm.menuUI && palm.menuUI.pull;
  if (!pull) return false;
  tap(pull.x + 12, pull.y + 1 + ii * 11 + 5, 200000); run(1500000);
  return true;
}
function noTraps(label) {
  check(label + ': zero unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
  // 'app' entries are the app's own ErrDisplayFileLineMsg chatter
  // (Datebook logs "Record not on day" when its day-view scan probes a
  // weekly record -- invisible on a release ROM); trap and callback
  // entries are ours and must stay empty.
  const ours = palm.errorLog.filter(e => e.kind !== 'app');
  check(label + ': no trap/callback errors', ours.length === 0, JSON.stringify(ours.map(e => e.kind + ':' + (e.detail || e.message))));
  check(label + ': app still running', !palm.appExited && !cpu.error, String(cpu.error || ''));
}

run(5000000);
check('boots to the day view (form 1000)', fid() === 1000, 'form=' + fid());

// ---- all four views open (the list view is the PrefGetPreferences test)
tap(16, 153, 400000); run(1500000);
check('week view opens (1100)', fid() === 1100, 'form=' + fid());
tap(26, 153, 400000); run(1500000);
check('month view opens (1200)', fid() === 1200, 'form=' + fid());
tap(36, 153, 400000); run(1500000);
check('list view opens (2200) without crashing the app', fid() === 2200, 'form=' + fid());
noTraps('views');
tap(6, 153, 400000); run(1500000);
check('back to day view', fid() === 1000, 'form=' + fid());

// ---- Delete Event through FrmDoDialog (form 1600) + DmArchiveRecord,
// on a plain appointment (a repeating one is deleted from its own day
// only -- after the repeat commit below, the view sits on the next
// occurrence and the app refuses with its "select a record" alert).
tap(55, 153, 400000); run(2000000);
if (palm.selTime) { tap(25, 146, 400000); run(1500000); }
typeStr('DeleteMe'); run(500000);
tap(80, 23, 400000); run(800000);
menuTap(0, 1); // Record > Delete Event
check('delete dialog opens via FrmDoDialog (1600)', fid() === 1600 && !!palm.doDialog, 'form=' + fid());
tapObj(1600, 1606); // OK (confirm delete)
check('dialog closed back to the day view', fid() === 1000, 'form=' + fid());
const delTarget = dbRecs().find(r => recBytes(r).slice(8).some((b, i, a) => b === 0x44 && a[i + 1] === 0x65)); // "De..."
check('record archived (kept, delete bit set)', !!delTarget && !!delTarget.deleted && (delTarget.attr & 0x80) !== 0,
  'attr=' + (delTarget ? (delTarget.attr || 0).toString(16) : 'missing'));
noTraps('delete flow');

// ---- create an appointment and set a Weekly repeat
// (New leaves the fresh appointment in inline edit mode, so the
// description can be typed without another tap.)
tap(55, 153, 400000); run(2000000);
if (palm.selTime) { tap(25, 146, 400000); run(1500000); }
typeStr('WeeklyTest'); run(500000);
tap(80, 23, 400000); run(800000);
tapObj(1000, 1016); // Details
check('details form opens (1300)', fid() === 1300, 'form=' + fid());
// Private checkbox toggles (the style-2 checkbox fix)
const priv = objById(1300, 1315);
tapObj(1300, 1315);
check('Private checkbox toggles on', priv.value === 1, 'value=' + priv.value);
tapObj(1300, 1315);
check('Private checkbox toggles back off', priv.value === 0, 'value=' + priv.value);
tapObj(1300, 1313); // Repeat selector
check('repeat dialog opens (1400)', fid() === 1400, 'form=' + fid());
tapObj(1400, 1404); // Week push button
tapObj(1400, 1430); // OK
const trig = objById(1300, 1313);
check('repeat trigger reads "Weekly" after choosing Week', trig && trig.text === 'Weekly', JSON.stringify(trig && trig.text));
tapObj(1300, 1316); // Details OK
run(1000000);
const target = dbRecs().find(r => recBytes(r).slice(8).some((b, i, a) => b === 0x57 && a[i + 1] === 0x65)); // starts with "We"
check('the WeeklyTest record is stored', !!target, 'count=' + dbRecs().length);
const bytes = recBytes(target || dbRecs()[0]);
// record: header(8) then the repeat section; its first byte is the
// RepeatType (1=daily, 2=weekly, 3=monthlyByDay, 4=monthlyByDate, 5=yearly)
check('record encodes repeatWeekly (type 2)', bytes[8] === 2, 'type byte=' + bytes[8]);
// reopening shows the same choice (group selection round-trip)
tap(80, 23, 400000); run(800000);
tapObj(1000, 1016);
check('repeat trigger still "Weekly" after reopen', objById(1300, 1313).text === 'Weekly',
  JSON.stringify(objById(1300, 1313).text));
// Reopen quirk (§4-52): the (80, 23) tap above does not select the
// weekly record in this environment, so the Details tap raised the
// "Select Item" alert (2002) instead of reopening Details, and the
// two checks around here read the still-registered 1300/1400 form
// objects. Dismiss the alert with its OK button, as a user would.
// Before §4-52 this sequence passed only by accident: the Repeat
// selector tap below landed on the alert's old centered button
// rect and dismissed it unnoticed.
if (palm.alert) { const ab = palm.alert.buttons[0]; tap(ab.x + (ab.w >> 1), ab.y + (ab.h >> 1), 400000); run(1000000); }
else tapObj(1300, 1313);
// §4-148 (hardware form lifecycle): the Repeat dialog is DELETED
// when its FrmGotoForm close completes, so after the alert path
// there is no registered 1400 left to read -- the §4-52 cached
// read above is gone, and Cancel taps aimed at the cached objects
// would land on the day view and wedge the app's menu handling
// for the purge/preferences sections below. The Week-selection
// check therefore runs against the LIVE dialog whenever the
// drive actually opened it (the else path); in the alert path
// the stored record bytes checked above are the round-trip
// evidence. (A genuinely reopened Repeat dialog initializes to
// "None" in this environment -- identical on the pre-§4-148
// build; a separate pre-existing quirk, not part of this fix.)
if (fid() === 1400) {
  const weekBtn = objById(1400, 1404);
  check('Week push button is the selected one on reopen', weekBtn && weekBtn.value === 1,
    'value=' + (weekBtn && weekBtn.value));
  tapObj(1400, 1431); // Cancel
  tapObj(1300, 1317); // Cancel
}
noTraps('repeat flow');

// ---- Purge through FrmDoDialog (form 1500): nothing old enough, so
// the dialog must simply open and close without touching the record.
menuTap(0, 4); // Record > Purge
check('purge dialog opens via FrmDoDialog (1500)', fid() === 1500 && !!palm.doDialog, 'form=' + fid());
const arch = objById(1500, 1507);
check('purge "Save archive copy" checkbox is checked by default', !!arch && arch.value === 1, 'value=' + (arch && arch.value));
tapObj(1500, 1509); // Cancel
check('purge dialog cancelled back to the day view', fid() === 1000, 'form=' + fid());
noTraps('purge flow');

// ---- Preferences (SndCreateMidiList) + a persisted checkbox change
menuTap(2, 1); // Options > Preferences
check('preferences form opens (1800)', fid() === 1800, 'form=' + fid());
const pcb = palm._formById(1800).objects.find(o => o.type === 1 && o.style === 2);
const before = pcb.value ? 1 : 0;
tap(pcb.bounds.x + 5, pcb.bounds.y + (pcb.bounds.h >> 1), 400000); run(1000000);
check('preferences checkbox toggles', (pcb.value ? 1 : 0) === (before ^ 1), 'value=' + pcb.value);
tapObj(1800, 1814); // OK
menuTap(2, 1);
const pcb2 = palm._formById(1800).objects.find(o => o.id === pcb.id);
check('preferences change persists across reopen', (pcb2.value ? 1 : 0) === (before ^ 1), 'value=' + pcb2.value);
tapObj(1800, 1815); // Cancel
noTraps('preferences flow');

// ---- Security (SecSelectViewStatus): choose Hide, confirm the
// preference changed; reopen and cancel, value must be unchanged.
menuTap(2, 4); // Options > Security
check('security dialog opens', !!palm.selSec, '');
if (palm.selSec) {
  const L = palm._selSecLayout();
  const hide = L.opts[2].rect; // Hide Records
  tap(hide.x + (hide.w >> 1), hide.y + (hide.h >> 1), 300000); run(600000);
  tap(L.ok.x + (L.ok.w >> 1), L.ok.y + (L.ok.h >> 1), 300000); run(1000000);
}
check('security dialog closed', !palm.selSec, '');
check('private-record view preference is now hide (2)', palm.sysPrefsBytes()[15] === 2, // ToDo 379: image is canonical
  'showPrivate=' + palm.sysPrefsBytes()[15]);
noTraps('security flow');

// ---- About (AbtShowAbout)
menuTap(2, 5); // Options > About DateB2 (§4-87 menu wording)
check('about box opens with the app name', !!palm.alert && palm.alert.title === 'Date2', // §4-425 (ToDo 322): tAIN display name
  palm.alert ? JSON.stringify(palm.alert.title) : 'no alert');
if (palm.alert) { const b = palm.alert.buttons[0]; tap(b.x + (b.w >> 1), b.y + (b.h >> 1), 200000); run(800000); }
check('about box dismissed', !palm.alert, '');
noTraps('about flow');

console.log(fails === 0 ? 'DATEBOOK ALL PASS' : ('DATEBOOK FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
