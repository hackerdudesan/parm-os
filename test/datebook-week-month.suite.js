'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/DatebookReference.prc');
// Parm OS ToDo 104 pin test (2026-12-06): Date Book's Week and Month
// views were broken in three ways on the user's phone (Datebook2):
//   1. The Week view title showed the raw template "^0" (genuine app)
//      or the bytes "NV" out of the code segment (Datebook2), and the
//      label showed "Week  ^1" / garbage, instead of e.g. "Dec '26"
//      and "Week  50".
//   2. The Week view's Week icon never latched selected.
//   3. The Month view's Month icon never latched selected.
// Root causes (both general-path, measured against the reference
// emulator with the same app):
//   1. IntlDispatch selector 26 -- TxtParamString, documented as
//      Char* TxtParamString(const Char* inTemplate, const Char*
//      param0, const Char* param1, const Char* param2, const Char*
//      param3) (SDK Reference 3003-002, Text Manager) -- was
//      unimplemented, so A0 kept whatever the previous call left in
//      it and FrmCopyTitle / FrmCopyLabel consumed that stale
//      pointer. The app builds the title from tSTR 1104 "^0 - ^1"
//      (or 1105 "^0") over DateTemplateToAscii pieces of the week's
//      first/last days, and the label from tSTR 1100 "Week  ^1".
//   2. FrmSetControlGroupSelection matched controls strictly by the
//      groupNum argument, but Date Book passes groupNum 2 for the
//      view-switcher icons on all three view forms while the
//      Week/Month form resources author those icons with group byte
//      1 (Day form: 2). The real OS anchors the selection on the
//      target control's own group; Parm now does the same.
// The week number follows the Thursday rule (the week belongs to the
// year containing its Thursday; week 1 contains the year's first
// Thursday) -- fitted against 9 measured dates on the fixed build.
// For one-digit weeks the app itself passes the number with a
// leading 0x19 byte in the parameter buffer; TxtParamString copies
// parameters verbatim (as the real OS does), so the label check
// strips control bytes before comparing.
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const D = __dirname + '/../bundleApp/';
const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const APP_FILES = ['Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(__dirname + '/../bundleApp/Launcher.prc'));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(D + '/' + f)))];
const FB = 0xF00000;
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const MON = ['1\x8c\x8e', '2\x8c\x8e', '3\x8c\x8e', '4\x8c\x8e', '5\x8c\x8e', '6\x8c\x8e', '7\x8c\x8e', '8\x8c\x8e', '9\x8c\x8e', '10\x8c\x8e', '11\x8c\x8e', '12\x8c\x8e']; // 599-3: Japanese mode month names (SJIS byte strings)
const DAY = 86400000;
function sundayOf(d) { return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - d.getUTCDay())); }
function piece(d) { return MON[d.getUTCMonth()] + " '" + String(d.getUTCFullYear() % 100).padStart(2, '0'); }
function expectedWeekTitle(now) {
  const first = sundayOf(now), last = new Date(first.getTime() + 6 * DAY);
  if (first.getUTCFullYear() !== last.getUTCFullYear()) return piece(first) + ' - ' + piece(last);
  if (first.getUTCMonth() !== last.getUTCMonth()) return MON[first.getUTCMonth()] + ' - ' + piece(last);
  return piece(first);
}
function expectedWeekNumber(now) {
  const thu = new Date(sundayOf(now).getTime() + 4 * DAY); // Thursday of this week
  const jan1 = new Date(Date.UTC(thu.getUTCFullYear(), 0, 1));
  const firstThu = new Date(jan1.getTime() + ((4 - jan1.getUTCDay() + 7) % 7) * DAY);
  return Math.round((thu - firstThu) / (7 * DAY)) + 1;
}

function boot(prcPath) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(prcPath)), { systemBytes, installedApps: installed });
  let i = 0;
  while (i < 5000000 && !cpu.halted && !palm.appExited && !cpu.error) { cpu.step(); i++; }
  const run = virtualRun(cpu, palm);
  const px = (x, y) => cpu.r8(FB + y * 160 + x);
  const ink = (b) => { let n = 0; for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) if (px(x, y) !== 0) n++; return n; }; // ToDo 449: selected block is purple, count non-white
  const pressDate = () => { palm.setKeyState(0x0204, true); run(2000000); palm.setKeyState(0x0204, false); run(2000000); };
  return { cpu, palm, ink, pressDate };
}

function exercise(tag, prcPath) {
  const { cpu, palm, ink, pressDate } = boot(prcPath);
  check(tag + ': boots to the day view (form 1000)', !!palm._formById(1000) && !cpu.error, String(cpu.error || ''));
  // Parm's factory time zone is UTC+09:00 (ToDo 272), so the
  // app's "today" is the JST date: shift now by +9h and read
  // its UTC fields as the JST wall date.
  const now = new Date(Date.now() + 9 * 3600 * 1000);

  pressDate(); // Day -> Week (form 1100)
  const wf = palm.activeForm;
  check(tag + ': Date key cycles to the week view (form 1100)', !!wf && wf.id === 1100, wf && String(wf.id));
  const wTitle = wf && wf.objects.find(o => o.type === 9);
  check(tag + ': week title is the expanded month piece (TxtParamString)',
    !!wTitle && wTitle.text === expectedWeekTitle(now),
    wTitle && JSON.stringify(wTitle.text) + ' expected ' + JSON.stringify(expectedWeekTitle(now)));
  const wLabel = wf && wf.objects.find(o => o.id === 1104);
  const wLabelClean = wLabel && wLabel.text.replace(/[\x00-\x1f]/g, '');
  check(tag + ': week label is "Week  <n>" with the week number substituted',
    wLabelClean === 'Week  ' + expectedWeekNumber(now),
    JSON.stringify(wLabel && wLabel.text) + ' expected week ' + expectedWeekNumber(now));
  const wIcons = [1105, 1106, 1107, 1108].map(id => wf && wf.objects.find(o => o.id === id));
  check(tag + ': week icon is the selected control in its group',
    !!wIcons[1] && wIcons[1].value === 1 && wIcons.every((o, k) => k === 1 || !o.value),
    wIcons.map(o => o && o.value).join(','));
  check(tag + ': week icon renders selected, the others do not',
    !!wIcons[1] && ink(wIcons[1].bounds) > 50 && wIcons.every((o, k) => k === 1 || ink(o.bounds) < 40),
    wIcons.map(o => o && ink(o.bounds)).join(','));

  pressDate(); // Week -> Month (form 1200)
  const mf = palm.activeForm;
  check(tag + ': Date key cycles to the month view (form 1200)', !!mf && mf.id === 1200, mf && String(mf.id));
  const mTitle = mf && mf.objects.find(o => o.type === 9);
  const expMonth = MON[now.getUTCMonth()] + ' ' + now.getUTCFullYear();
  check(tag + ': month title is "<Mon> <yyyy>"', !!mTitle && mTitle.text === expMonth,
    mTitle && JSON.stringify(mTitle.text) + ' expected ' + JSON.stringify(expMonth));
  const mIcons = [1204, 1205, 1206, 1207].map(id => mf && mf.objects.find(o => o.id === id));
  check(tag + ': month icon is the selected control in its group',
    !!mIcons[2] && mIcons[2].value === 1 && mIcons.every((o, k) => k === 2 || !o.value),
    mIcons.map(o => o && o.value).join(','));
  check(tag + ': month icon renders dark/selected, the others do not',
    !!mIcons[2] && ink(mIcons[2].bounds) > 50 && mIcons.every((o, k) => k === 2 || ink(o.bounds) < 40),
    mIcons.map(o => o && ink(o.bounds)).join(','));

  check(tag + ': zero unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
  check(tag + ': app still running', !palm.appExited && !cpu.error, String(cpu.error || ''));
}

exercise('Datebook2', D + 'Datebook.prc');
exercise('Genuine', __dirname + '/../testapp/DatebookReference.prc');

console.log(fails === 0 ? 'DATEBOOK-WEEK-MONTH ALL PASS' : ('DATEBOOK-WEEK-MONTH FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
