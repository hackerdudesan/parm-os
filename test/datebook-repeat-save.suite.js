'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
/*
 * §4-58: Date Book — the user's error log (2026-11-27 21:50:38) showed
 *   Datebook.c:964 "Invalid index"
 *   DateDay.c:5223 "Error saving appointment"
 * when an appointment was saved.
 *
 * Investigation result: the pair reproduces EXACTLY in one flow —
 * create a Weekly repeating appointment, edit an occurrence's text,
 * and commit. The app then creates the exception record: before
 * attaching it, it calls DmRecordInfo / DmSetRecordInfo with index
 * 0xFFFF (dmMaxRecordIndex, the "not yet attached" marker) and marks
 * the record dirty through that path. Those two calls fail (0xFFFF is
 * the invalid/not-found sentinel across the record API family — the
 * documented semantics of dmMaxRecordIndex cover only the index
 * POINTER of DmNewRecord / DmAttachRecord), the app logs the two
 * debug messages, attaches the record properly, and finishes the
 * save correctly: the database ends up with the parent record
 * (dirty) and the exception record holding the edited text.
 *
 * Decision (recorded in the status doc): NO emulator change. The two
 * entries are ErrDisplayFileLineMsg debug chatter, invisible on a
 * release ROM — the same class as DateDay.c:4448 "Record not on day",
 * which this flow also produces and which was already classified
 * benign. Inventing a "0xFFFF = last record" semantic for
 * DmRecordInfo/DmSetRecordInfo would risk breaking apps that pass
 * the sentinel expecting failure.
 *
 * This test pins the behavior: the save completes, the data is
 * correct, and the only app reports are the known benign set.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp, parsePrc } = require(path.join(BASE, 'prcloader.js'));
const { virtualRun } = require('./vclock.js');
const REAL = path.join(BASE, 'bundleApp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/Launcher.prc')));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(REAL, f))))];
const byCreator = {};
for (const b of installed) byCreator[parsePrc(b).creator] = b;
const PEN = 0xFF0000;
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.evtRateLimit = false;
launchApp(cpu, palm, byCreator['date'], { systemBytes, installedApps: installed });
const run = virtualRun(cpu, palm);
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(x, y, true); run(s || 400000); setPen(x, y, false); run(s || 400000); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
function objById(fid, oid) { const f = palm._formById(fid); return f ? f.objects.find(o => o.id === oid) : null; }
function tapObj(fid, oid) { const o = objById(fid, oid); if (!o) return false; tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), 400000); run(1000000); return true; }
function recText(rec) {
  const addr = cpu.r32(rec.cell);
  const n = palm.heap.sizeOf(addr);
  let s = '';
  for (let i = 0; i < n; i++) { const c = cpu.r8(addr + i); s += (c >= 32 && c < 127) ? String.fromCharCode(c) : '.'; }
  return s;
}

run(5000000);
// New appointment -> text -> time-slot commit
tap(55, 153, 400000); run(2000000);
if (palm.selTime) { tap(25, 146, 400000); run(1500000); }
typeStr('WeeklyEdit'); run(500000);
tap(80, 23, 400000); run(800000);
// Details -> Repeat -> Weekly -> OK -> Details OK
tapObj(1000, 1016);
tapObj(1300, 1313); tapObj(1400, 1404); tapObj(1400, 1430);
tapObj(1300, 1316); run(1000000);
const db = palm.databases.find(d => d.name === 'DatebookDB');
check('one record after creating the weekly appointment', db && db.records.length === 1, db && db.records.length);
// Edit the occurrence's text and commit by tapping another slot
tap(80, 23, 400000); run(800000);
typeStr('X'); run(500000);
tap(80, 60, 400000); run(1200000);
if (palm.alert) { // "change which occurrences?" style alert, if shown
  const b = palm.alert.buttons[0];
  tap(b.x + (b.w >> 1), b.y + (b.h >> 1), 400000); run(1500000);
}
check('save completed: parent + exception record exist', db.records.length === 2, db.records.length);
check('edited text saved in the exception record', db.records.some(r => recText(r).includes('WeeklyEditX')),
  db.records.map(recText).join(' | '));
const reports = palm.errorLog.filter(e => e.kind === 'app').map(e => e.detail);
// §4-87: Datebook2's debug reports carry the full build path
// ("build/Datebook/segsrc/src/Datebook/Src/DateDay.c:4448 ...");
// normalize to the file:line form before comparing with the benign set.
const norm = (r) => r.replace(/^.*\//, '');
const benign = /^(Datebook\.c:964 Invalid index|DateDay\.c:5223 Error saving appointment|DateDay\.c:4448 Record not on day)$/;
// §4-170 supersedes the §4-58 reading of this check: the pair was
// reproduced here only because the weekly record this flow created
// was itself corrupted by the CtlSetValue bug (days-of-week mask 0 —
// "repeats on no days"), which pushed the app's exception save onto
// its error path. With a valid weekly record the same flow saves
// cleanly and neither report occurs — the hardware behaviour for a
// valid record. The §4-58 decision stands (no invented 0xFFFF
// semantics for DmRecordInfo/DmSetRecordInfo); that path is simply
// no longer exercised. Pin the clean outcome instead.
check("the §4-58 pair no longer occurs for a valid weekly record (§4-170)", !reports.some(r => norm(r).startsWith('Datebook.c:964')) && !reports.some(r => norm(r).startsWith('DateDay.c:5223')), JSON.stringify(reports));
check('no other app reports', reports.every(r => benign.test(norm(r))), JSON.stringify(reports));
check('no unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
check('no cpu error / no fatal stop', !cpu.error && !palm.fatalStop, cpu.error || '');
console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
