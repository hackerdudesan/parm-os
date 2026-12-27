'use strict';
/*
 * ToDo 179 (2026-12-09 user report, plan-C environment): in Date2,
 * launching a DA while editing an appointment and closing it left
 * the entered text invisible (data intact; moving the date away
 * and back redrew it). The faint rectangle in the report
 * screenshot is the page's #ime-input bridge element (opacity
 * .05, fixed over the screen top), not a framebuffer residue.
 *
 * test/date2-da-wordcount-restore-test.js pins the fresh-instance
 * path with the user's Japanese DA Launcher + acWord Count. This
 * test pins the phone-like path the report came from: one
 * persistent PalmOS (plan C), the embedded DA Launcher +
 * acWord Count + SimpleClock, Japanese text still being edited
 * in the day-view table, and a tap on another row after the DA
 * exits (the report screenshot shows editing moved to 4:00 with
 * the 1:00 text gone). Details and Note editing are covered too.
 * Every round trip must leave the framebuffer pixel-identical.
 * Headless reproduction of the report itself has not succeeded;
 * this guards the restore behaviour against regressions
 * (including the §4-252 overlay-transition changes, ToDo 174).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp, parsePrc, parseDbImage } =
  require('../prcloader.js');

const ROOT = path.join(__dirname, '..');
const read = f => new Uint8Array(fs.readFileSync(path.join(ROOT, f)));
const SYS = read('bundleApp/System.prc');
const EMBEDDED_FILES = [
  'bundleApp/Launcher.prc', 'bundleApp/Datebook.prc',
  'bundleApp/MemoPad.prc', 'bundleApp/ToDo.prc',
  'bundleApp/AddressBook.prc', 'bundleApp/Snakey.prc',
  'bundleApp/Preferences.prc', 'bundleApp/AmidaDeGoColor.prc',
  'bundleApp/JDocReaderJ.prc', 'bundleApp/DALauncher.prc',
  'bundleApp/AcWordCount.prc',
];
const EMBEDDED = EMBEDDED_FILES.map(read);
const byFile = f => EMBEDDED[EMBEDDED_FILES.indexOf(f)];
const PEN = 0xFF0000, FB = 0xF00000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const vrun = virtualRun(cpu, palm, { base: 0 });
function run(n) {
  vrun(n);
  if (palm._alarmPollFrame) palm._alarmPollFrame();
}
function runIdle(maxSteps, minSteps) {
  let done = 0, idle = 0;
  while (done < maxSteps && !cpu.error && !palm.appExited) {
    const chunk = Math.min(50000, maxSteps - done);
    run(chunk); done += chunk;
    // A selected command-bar command is held for ~0.5 s of
    // feedback before it executes (ToDo 223); the app is not
    // idle while that action is pending, so keep running until
    // it has been dispatched.
    if (cpu.suspended && done >= (minSteps || 0) &&
        !(palm.cmdBar && palm.cmdBar.pendingAction)) {
      if (++idle >= 2) break;
    } else idle = 0;
  }
}
function tap(x, y) {
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  runIdle(900000, 60000);
  cpu.mem[PEN] = 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  runIdle(900000, 60000);
}
function startApp(bytes) {
  const opts = {
    installedPrCs: EMBEDDED.map(b => parseDbImage(b)),
    nextPrc: parsePrc(bytes), systemPrc: parsePrc(SYS),
  };
  if (palm.appDb) {
    const can = palm.canResetAppSession(opts);
    if (!can.ok) throw new Error('reset blocked: ' + can.reasons);
    const reset = palm.resetAppSession(opts);
    if (!reset.ok) throw new Error('reset failed: ' + reset.reasons);
    palm._setScreenMode(8, true);
  }
  launchApp(cpu, palm, bytes, {
    systemBytes: SYS, installedApps: EMBEDDED,
    embeddedApps: EMBEDDED,
  });
  runIdle(2500000, 200000);
}
function snap() {
  return Uint8Array.from(cpu.mem.slice(FB, FB + 160 * 160));
}
function diffCount(a, b) {
  let d = 0;
  for (let i = 0; i < 160 * 160; i++) if (a[i] !== b[i]) d++;
  return d;
}
function inkRow(y0, y1) {
  let n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = 26; x < 160; x++)
      if (cpu.r8(FB + y * 160 + x) > 127) n++;
  return n;
}
function typeBytes(bs) {
  for (const b of bs) { palm.queueKey(b); run(150000); }
  runIdle(900000, 60000);
}
// あかさたな in SJIS.
const JP = [0x82, 0xA0, 0x82, 0xA9, 0x82, 0xB3, 0x82, 0xBD, 0x82, 0xC8];

function daRoundTrip(label, name) {
  const before = snap();
  palm.pressCommandButton();
  runIdle(900000, 60000);
  tap(150, 152); // DA Launcher button, rightmost slot
  const list = palm.activeForm;
  const lst = list && list.objects.find(o => o.items);
  const row = lst ? lst.items.indexOf(name) : -1;
  check(label + ': DA list offers ' + name,
    !!list && list.id === 9900 && row >= 0,
    JSON.stringify(lst && lst.items));
  if (row < 0) return;
  tap(lst.bounds.x + 27, lst.bounds.y + row * 11 + 5);
  check(label + ': ' + name + ' dialog up',
    !!palm.activeForm &&
    (palm.activeForm.id === 9000 || palm.activeForm.id === 9950),
    'form=' + (palm.activeForm && palm.activeForm.id));
  const ok = palm.activeForm &&
    palm.activeForm.objects.find(o => o.text === 'OK');
  if (ok) tap(ok.bounds.x + (ok.bounds.w >> 1),
    ok.bounds.y + (ok.bounds.h >> 1));
  runIdle(900000, 60000);
  const d = diffCount(before, snap());
  check(label + ': framebuffer identical after ' + name + ' exit',
    d === 0, 'diff=' + d);
}

// DA Launcher ON.
startApp(byFile('bundleApp/DALauncher.prc'));
const running = palm.activeForm.objects.find(o => o.id === 1201);
tap(running.bounds.x + (running.bounds.w >> 1),
  running.bounds.y + (running.bounds.h >> 1));
check('DA Launcher is ON', (palm.notifyRegs || []).length > 0);

// Date2 day view, Japanese text being edited in the 1:00 row
// (table rows are 11px from y=18; 1:00 is y=73..84).
startApp(byFile('bundleApp/Datebook.prc'));
check('Date2 day view up',
  !!palm.activeForm && palm.activeForm.id === 1000);
tap(110, 78);
typeBytes(JP);
const inkBefore = inkRow(73, 84);
check('appointment text entered', inkBefore > 100, 'ink=' + inkBefore);

daRoundTrip('table edit', 'acWord Count');
check('text still displayed after acWord Count',
  inkRow(73, 84) === inkBefore,
  'ink ' + inkBefore + ' -> ' + inkRow(73, 84));
daRoundTrip('table edit', 'SimpleClock DA');
// Second launch of each DA after typing more (stale save-behind
// would resurrect the older screen here).
typeBytes([0x82, 0xCD, 0x82, 0xDC]); // はま
daRoundTrip('table edit 2nd', 'acWord Count');
daRoundTrip('table edit 2nd', 'SimpleClock DA');
// The report screenshot: after the DA, editing sits on the 4:00
// row and the 1:00 text is gone. Tapping another row commits the
// edit and redraws the row from the record; the text must stay.
const inkEdited = inkRow(73, 84);
tap(110, 111); // 4:00 row
check('text survives tapping another row after DA exit',
  inkRow(73, 84) > 100,
  'ink ' + inkEdited + ' -> ' + inkRow(73, 84));

// Details form (1300) over the day view.
const det = palm.activeForm.objects.find(o => o.id === 1016);
tap(det.bounds.x + (det.bounds.w >> 1),
  det.bounds.y + (det.bounds.h >> 1));
check('Details form up',
  !!palm.activeForm && palm.activeForm.id === 1300,
  'form=' + (palm.activeForm && palm.activeForm.id));
daRoundTrip('details', 'acWord Count');
daRoundTrip('details', 'SimpleClock DA');

// Note editor from Details, Japanese text in the note field.
const note = palm.activeForm.objects.find(o => o.id === 1319);
tap(note.bounds.x + (note.bounds.w >> 1),
  note.bounds.y + (note.bounds.h >> 1));
check('Note form up', !!palm.activeForm && palm.activeForm.id !== 1300,
  'form=' + (palm.activeForm && palm.activeForm.id));
tap(80, 60);
typeBytes([...JP, ...JP]);
daRoundTrip('note edit', 'acWord Count');
daRoundTrip('note edit', 'SimpleClock DA');

check('no errors',
  palm.errorLog.length === 0 && palm.trapLog.length === 0,
  JSON.stringify(palm.errorLog));
console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
