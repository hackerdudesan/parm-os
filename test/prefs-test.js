'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
/*
 * Parm OS Preferences integrated test (2026-12-12, user order):
 * the six former Prefs tests are merged into one file, run as
 * sequential sections. Every check the six files pinned is kept:
 *
 *   1. formats  — Formats panel changes visible through both the
 *      78-byte struct image and PrefGetPreference, reflected in
 *      Date Book's 12/24-hour labels, surviving OS re-creation.
 *   2. panel    — an installed 'panl' panel appears after the four
 *      built-in categories under its tAIN name, opens on
 *      selection, and Prefs reopens on cmd 14.
 *   3. version  — System panel version/build labels equal the
 *      stamp sources, storage rows track OS accounting, and the
 *      Licences field carries the credit text and scrolls.
 *   4. timezone — Language panel time zone: UTC factory default,
 *      TimGetSeconds shift, choices 17/43 as two encodings of one
 *      clamped, persisted offset, panel round trip.
 *   5. icon     — Preferences.prc carries tAIB 1000/1001, the
 *      Launcher grid has no generic cell, the Prefs cell shows
 *      real icon ink, and Prefs launches from its cell. (This
 *      section's page sandbox now carries the synthetic
 *      performance clock the other page tests use; without it
 *      every pumped frame ran the full 400,000 steps and this
 *      section alone took ~78 s of the old suite.)
 *   6. page     — on the built page, a Formats change autosaves
 *      to parmos.sysprefs.v1 and survives a reload.
 *
 * Deliberately NOT merged: sound-volume-prefs-test.js (sound
 * volume choices + Amida de Go jingle end to end; belongs with
 * the sound/Amida flow) and todo198-prefs-db-test.js (Saved/
 * Unsaved Preferences databases mirroring appPrefs, pinned via
 * FileZ; a database-existence regression, not the Prefs UI).
 */

// ================= section: formats =================
// Formats panel: panel change visible via struct image + choice accessor, Date Book 12/24h display, survives OS re-creation (former prefs-formats-test.js, §4-85)
async function sectionFormats() {
console.log('--- prefs section: formats ---');
/*
 * PARM OS 3.5 - Preferences / Formats panel test (§4-85).
 *
 * The built-in Preferences app (testapp/prefs.asm + the real-format
 * tFRM 1000 from make-prc.js buildPrefsPrc) offers the Formats panel
 * with six popup rows. This test drives the real UI with pen taps
 * and verifies the §4-85 contract:
 *   (a) a change made in the panel is visible through BOTH system
 *       preference views -- the 78-byte struct image (what
 *       PrefGetPreferences copies out) and the choice accessor
 *       (PrefGetPreference, which is what the panel itself reads
 *       back when it reopens and seeds its trigger labels);
 *   (b) a change is reflected in a real app's display: Date Book's
 *       day-view hour labels switch between 12-hour ("1:00") and
 *       24-hour ("13:00") renderings with the time format;
 *   (c) the values survive an OS re-creation (the exported store
 *       image seeds a fresh PalmOS instance, the same path the
 *       page's localStorage persistence uses).
 * The store layout (offsets in the 78-byte image): dateFormat 3,
 * longDateFormat 4, weekStartDay 5, timeFormat 6, numberFormat 7,
 * measurementSystem 9. Defaults are the enUS ones.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

const REAL = path.join(__dirname, '../bundleApp');
const TESTAPP = path.join(__dirname, '../testapp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(TESTAPP, '../bundleApp/Launcher.prc')));
const prefsBytes = new Uint8Array(fs.readFileSync(path.join(TESTAPP, '../bundleApp/Preferences.prc')));
const datebookBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'Datebook.prc')));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(REAL, f)))), prefsBytes];

const PEN = 0xFF0000, FB = 0xF00000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

let cpu, palm, vrun;
function startApp(bytes, seedPrefs) {
  cpu = new CPU68K();
  palm = new PalmOS(cpu);
  vrun = virtualRun(cpu, palm);
  palm.evtRateLimit = false;
  if (seedPrefs) palm.setSysPrefsBytes(seedPrefs);
  launchApp(cpu, palm, bytes, { systemBytes, installedApps: installed });
}
function run(n) { vrun(n); }
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(x, y, true); run(s || 400000); setPen(x, y, false); run(s || 400000); }
function px(x, y) { return cpu.r8(FB + y * 160 + x); }
const store = () => palm.sysPrefsBytes();
const objText = (id) => { const o = palm._formById(1000).objects.find(q => q.id === id); return o ? o.text : null; };
const TRIGGERS = [1100, 1110, 1120, 1130, 1140, 1150];
const triggerTexts = () => TRIGGERS.map(objText);
// Open row r's popup and pick item i. Trigger for row r is at
// (74, 18+22r, 82, 13); the popup box starts at the list's bounds
// (74, 18+22r) with 11 px rows from boxY+1.
function pickRow(r, i) {
  tap(100, 24 + 22 * r);
  tap(100, 18 + 22 * r + 6 + 11 * i);
  run(300000);
}

// --- 1: defaults -------------------------------------------------
startApp(prefsBytes);
run(2000000);
check('Preferences opens its Formats form', !!palm._formById(1000));
check('category trigger shows Formats', objText(1002) === 'Formats', objText(1002));
check('default trigger labels (enUS)', JSON.stringify(triggerTexts()) ===
  JSON.stringify(['M/D/Y', 'Month D, Y', 'HH:MM am/pm', 'Sunday', '1,000.00', 'English']),
  JSON.stringify(triggerTexts()));
// longDateFormat factory default is 7 (dfMDYLongWithComma) since
// ToDo 326 put the long-date formats on the official DateFormatType
// enum numbers (was 8 under the old off-by-one numbering).
check('default store bytes', JSON.stringify([3, 4, 5, 6, 7, 9].map(i => store()[i])) ===
  JSON.stringify([0, 7, 0, 1, 0, 0]), [3, 4, 5, 6, 7, 9].map(i => store()[i]).join(','));
check('no unimplemented traps at open', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error at open', !cpu.error, cpu.error || '');

// --- 2: change every row through the UI --------------------------
pickRow(0, 1); // short date -> D/M/Y (value 1)
check('short date stored (struct byte 3 = 1)', store()[3] === 1, 'byte=' + store()[3]);
check('short date trigger updated', objText(1100) === 'D/M/Y', objText(1100));
pickRow(1, 1); // long date -> D Month, Y (value 11, official enum since ToDo 326)
check('long date stored (struct byte 4 = 11)', store()[4] === 11, 'byte=' + store()[4]);
check('long date trigger updated', objText(1110) === 'D Month, Y', objText(1110));
pickRow(2, 1); // time -> HH:MM (tfColon24h = 2, ToDo 365)
check('time format stored (struct byte 6 = 2)', store()[6] === 2, 'byte=' + store()[6]);
check('time trigger updated', objText(1120) === 'HH:MM', objText(1120));
pickRow(3, 1); // week starts -> Monday (value 1)
check('week start stored (struct byte 5 = 1)', store()[5] === 1, 'byte=' + store()[5]);
check('week trigger updated', objText(1130) === 'Monday', objText(1130));
pickRow(4, 2); // numbers -> "1 000,00" (value 2)
check('number format stored (struct byte 7 = 2)', store()[7] === 2, 'byte=' + store()[7]);
check('numbers trigger updated', objText(1140) === '1 000,00', objText(1140));
pickRow(5, 1); // units -> Metric (measurementSystem 1)
check('measurement system stored (struct byte 9 = 1)', store()[9] === 1, 'byte=' + store()[9]);
check('units trigger updated', objText(1150) === 'Metric', objText(1150));
check('no unimplemented traps after edits', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error after edits', !cpu.error, cpu.error || '');
const exported = store();

// --- 3: (a)+(c) reopen on a fresh OS seeded with the export ------
// The panel seeds its labels through PrefGetPreference, so matching
// labels on reopen prove the accessor and the struct agree, and
// that the values survived the OS re-creation.
tap(18, 152); // Done
run(500000);
check('Done exits the app', palm.appExited === true);
startApp(prefsBytes, exported);
run(2000000);
check('reopened labels reflect the changed values (accessor view)',
  JSON.stringify(triggerTexts()) ===
  JSON.stringify(['D/M/Y', 'D Month, Y', 'HH:MM', 'Monday', '1 000,00', 'Metric']),
  JSON.stringify(triggerTexts()));
check('store image unchanged by the reopen (struct view)',
  JSON.stringify(store()) === JSON.stringify(exported));

// --- 4: (b) Date Book reflects the time format -------------------
// Day-view hour column, band 5 = the 1 PM row (rows are 11 px from
// y=18, first row 8:00): "1:00" starts at x=8, "13:00" at x=3
// (measured on this build for both modes).
function band5Stats() {
  let ink = 0, minX = 99;
  for (let y = 18 + 5 * 11; y < 18 + 6 * 11; y++) for (let x = 0; x < 26; x++) {
    if (px(x, y) > 127) { ink++; if (x < minX) minX = x; }
  }
  return { ink, minX };
}
startApp(datebookBytes, exported); // timeFormat = 2 tfColon24h (24h)
run(5000000);
let st = band5Stats();
check('Date Book shows 24-hour labels after the panel change', st.minX <= 4 && st.ink >= 45,
  'minX=' + st.minX + ' ink=' + st.ink);
startApp(datebookBytes); // defaults: timeFormat = 1 tfColonAMPM (12h)
run(5000000);
st = band5Stats();
check('Date Book shows 12-hour labels at the default', st.minX >= 7,
  'minX=' + st.minX + ' ink=' + st.ink);
check('no unimplemented traps in Date Book', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error anywhere', !cpu.error, cpu.error || '');

return failures;
}

// ================= section: panel =================
// Added preference panels: synthetic panl listed after built-ins under tAIN name, opens on selection, Prefs reopens on cmd 14 (former prefs-panel-test.js, ToDo 134)
async function sectionPanel() {
console.log('--- prefs section: panel ---');
/*
 * ToDo 134 (§4-203) — added preference panels in Prefs.
 *
 * Official basis (Palm OS SDK Reference, Document 3003-002):
 * a preference panel is a database of type sysFileTPanel ('panl',
 * SystemResources.h); SysCreatePanelList(UInt16 *panelCount,
 * MemHandle *panelIDs) (p.750) enumerates them, and
 * sysAppLaunchCmdPanelCalledFromApp (13) / ReturnFromPanel (14)
 * (p.69) cover an application invoking a panel directly -- the
 * Preferences shell itself enters a panel with NormalLaunch.
 *
 * The synthetic panel (make-prc.js buildPanelPrc: database name
 * TestPanelDB, tAIN name "Test Panel", creator TPNL) must appear
 * after the four built-in categories under its tAIN name, open on
 * selection (launchRequest naming the panel, cmd 0), and Prefs
 * must reopen when relaunched with cmd 14. With no panel
 * installed the category list stays the four built-ins.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');
const { buildPanelPrc } = require('../testapp/make-prc.js');

const ROOT = path.join(__dirname, '..');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc')));
const prefsBytes = new Uint8Array(fs.readFileSync(path.join(ROOT, 'bundleApp/Preferences.prc')));
const panelBytes = buildPanelPrc();
const fourcc = (s) => (((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) |
  (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0);

const PEN = 0xFF0000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

let cpu, palm, vrun;
function startApp(bytes, installed, launchRequest) {
  cpu = new CPU68K();
  palm = new PalmOS(cpu);
  vrun = virtualRun(cpu, palm);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, bytes, { systemBytes, installedApps: installed, launchRequest: launchRequest || null });
}
function run(n) { vrun(n); }
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(x, y, true); run(s || 400000); setPen(x, y, false); run(s || 400000); }
const catItems = () => {
  const f = palm._formById(1000);
  const o = f && f.objects.find(q => q.id === 1001);
  return o ? o.items : null;
};

// --- 1: no panel installed: four built-ins only --------------------
startApp(prefsBytes, [prefsBytes]);
run(2000000);
check('Prefs opens Formats', !!palm._formById(1000));
check('category list is the four built-ins',
  JSON.stringify(catItems()) === JSON.stringify(['Formats', 'Language', 'System', 'Licences']),
  JSON.stringify(catItems()));
check('no unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));

// --- 2: panel installed: listed under its tAIN name ----------------
startApp(prefsBytes, [prefsBytes, panelBytes]);
run(2000000);
check('category list appends the panel tAIN name',
  JSON.stringify(catItems()) ===
    JSON.stringify(['Formats', 'Language', 'System', 'Licences', 'Test Panel']),
  JSON.stringify(catItems()));
check('no unimplemented traps with panel', palm.trapLog.length === 0,
  JSON.stringify(palm.trapLog.slice(0, 3)));

// --- 3: selecting it switches to the panel (NormalLaunch) ----------
tap(130, 6);            // open category popup
tap(130, 6 + 11 * 4);   // pick "Test Panel"
run(500000);
check('Prefs exits on panel selection', palm.appExited === true);
const req = palm.launchRequest;
check('launch request names the panel',
  !!req && req.type === fourcc('panl') && req.creator === fourcc('TPNL') &&
    req.name === 'TestPanelDB' && req.cmd === 0,
  JSON.stringify(req && { type: req.type, creator: req.creator, name: req.name, cmd: req.cmd }));

// --- 4: the panel itself opens and can quit -------------------------
startApp(panelBytes, [prefsBytes, panelBytes], req);
run(2000000);
check('panel form opens', !!palm._formById(1000) && palm.activeForm && palm.activeForm.id === 1000,
  palm.activeForm ? 'active=' + palm.activeForm.id : 'no active form');
check('no unimplemented traps in panel', palm.trapLog.length === 0,
  JSON.stringify(palm.trapLog.slice(0, 3)));
tap(119, 150); // QUIT button of the synthetic panel form
run(500000);
check('panel quits', palm.appExited === true);
check('panel leaves no launch request', palm.launchRequest === null);

// --- 5: Prefs reopens on ReturnFromPanel (cmd 14) -------------------
startApp(prefsBytes, [prefsBytes, panelBytes], { cmd: 14 });
run(2000000);
check('Prefs reopens after ReturnFromPanel', !!palm._formById(1000));
check('panel still listed after return',
  JSON.stringify(catItems()) ===
    JSON.stringify(['Formats', 'Language', 'System', 'Licences', 'Test Panel']),
  JSON.stringify(catItems()));
check('no cpu error', !cpu.error, cpu.error || '');

return failures;
}

// ================= section: version =================
// System/Licences panels: category switching, version/build stamp vs version.json, storage rows vs OS accounting, Licences text + scroll (former prefs-version-test.js, ToDo 81/82/91)
async function sectionVersion() {
console.log('--- prefs section: version ---');
/*
 * ToDo 81 + 82 + 91 — the Prefs app's System (form 3000; the ToDo 81
 * Version panel, renamed by ToDo 91) and Licences (form 4000)
 * panels.
 *
 * Drives the real Preferences.prc through its UI (same harness style
 * as japanese-prefs-test). The category popup lists four panels
 * ['Formats','Language','System','Licences'] and switching works
 * between all of them. The System panel's version/build labels must
 * equal the stamp sources — "0.1." + the internal number from
 * version.json (repo root, the single source of truth) and the
 * build date/time recorded in testapp/prefs-version.json by the
 * build that produced the on-disk Preferences.prc (no hard-coded
 * literals: the next version bump must keep this test green). The
 * storage rows are queried by the app itself at frmOpen
 * (MemHeapID / MemHeapSize / MemHeapFreeBytes on the storage heap):
 * the total is the 4 MiB LocalStorage capacity in KB (ToDo
 * 474/641; the internal 8 MiB arena is never reported) and the
 * used figure is (total - free) in KB from the host residual,
 * NOT the OS-side store accounting (PalmOS._storageUsedBytes),
 * which keeps tracking database sizes separately below. The Licences
 * panel's read-only field must carry the credit text (set by the
 * app via FldSetTextPtr at frmOpen) and scroll through its
 * scrollbar.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

const ROOT = path.join(__dirname, '..');
const REAL = path.join(ROOT, 'bundleApp');
const TESTAPP = path.join(ROOT, 'testapp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(TESTAPP, '../bundleApp/Launcher.prc')));
const prefsBytes = new Uint8Array(fs.readFileSync(path.join(TESTAPP, '../bundleApp/Preferences.prc')));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(REAL, f)))), prefsBytes];

// Expected stamp values, read from the stamp sources.
const internal = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8')).internal;
const record = JSON.parse(fs.readFileSync(path.join(TESTAPP, 'prefs-version.json'), 'utf8'));
const EXPECTED_VERSION = '0.1.' + internal;
const EXPECTED_STAMP = record.buildStamp;

const PEN = 0xFF0000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

let cpu, palm, vrun;
function startApp() {
  cpu = new CPU68K();
  palm = new PalmOS(cpu);
  vrun = virtualRun(cpu, palm);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, prefsBytes, { systemBytes, installedApps: installed });
}
function run(n) { vrun(n); }
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(x, y, true); run(s || 400000); setPen(x, y, false); run(s || 400000); }
const obj = (formId, id) => {
  const f = palm._formById(formId);
  return f ? f.objects.find(q => q.id === id) : null;
};
const objText = (formId, id) => { const o = obj(formId, id); return o ? o.text : null; };
const ink = (x, y) => palm._getVal(palm._screenTarget(), x, y) !== 0;
function inkIn(x0, y0, x1, y1) { let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (ink(x, y)) n++; return n; }
function inkSig(x0, y0, x1, y1) { let s = ''; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) s += ink(x, y) ? '1' : '0'; return s; }
// Category popup: trigger (109,0,51,13); item i taps at y = 6 + 11*i.
function pickCategory(i) { tap(130, 6); tap(130, 6 + 11 * i); run(300000); }

// --- 0: stamp sources agree ---------------------------------------
check('version record matches version.json', record.internal === internal && record.version === EXPECTED_VERSION,
  'record=' + JSON.stringify(record));
check('build stamp recorded', typeof EXPECTED_STAMP === 'string' && EXPECTED_STAMP.length >= 16, EXPECTED_STAMP);

// --- 1: open; the category popup lists all four panels ------------
startApp();
run(2000000);
check('Preferences opens its Formats form', !!palm._formById(1000));
const catItems = (obj(1000, 1001) || {}).items;
check('category list is the four panels', JSON.stringify(catItems) ===
  JSON.stringify(['Formats', 'Language', 'System', 'Licences']), JSON.stringify(catItems));
check('no unimplemented traps at open', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error at open', !cpu.error, cpu.error || '');

// --- 2: System panel -----------------------------------------------
// ToDo 474: seed the host LocalStorage residual (capacity 4 MiB);
// Used = capacity - free, Free = the residual itself.
palm.hostStorageFreeBytes = 0x400000 - 1234567;
pickCategory(2);
run(500000);
check('System form (3000) is open', !!palm._formById(3000) && palm.activeForm && palm.activeForm.id === 3000,
  palm.activeForm ? 'active=' + palm.activeForm.id : 'no active form');
check('category trigger shows System', objText(3000, 1002) === 'System', objText(3000, 1002));
check('version label is the stamped version', objText(3000, 1301) === EXPECTED_VERSION, objText(3000, 1301));
check('build label is the stamped build date/time', objText(3000, 1303) === EXPECTED_STAMP, objText(3000, 1303));
check('version string is drawn', inkIn(66, 17, 110, 30) > 10, 'ink=' + inkIn(66, 17, 110, 30));
check('build stamp is drawn', inkIn(66, 33, 158, 46) > 10, 'ink=' + inkIn(66, 33, 158, 46));
// Storage rows (ToDo 474): Storage = LocalStorage capacity 4 MiB,
// Used = capacity - residual, Free = the residual, all in KB.
const kbOf = (bytes) => Math.floor(bytes / 1024) + ' KB';
check('storage label shows the 4 MiB capacity', objText(3000, 1305) === '4096 KB', objText(3000, 1305));
check('used label is capacity minus the seeded residual', objText(3000, 1307) === kbOf(1234567),
  objText(3000, 1307) + ' vs ' + kbOf(1234567));
check('free label is the seeded residual', objText(3000, 1313) === kbOf(0x400000 - 1234567),
  objText(3000, 1313));
check('storage figure is drawn', inkIn(66, 49, 120, 62) > 10, 'ink=' + inkIn(66, 49, 120, 62));
check('used figure is drawn', inkIn(66, 65, 120, 78) > 10, 'ink=' + inkIn(66, 65, 120, 78));
// Application row (ToDo 252/474): IndexedDB used, filled from the
// host page's 'Parm' feature 1 (KB), in its own frame below the
// usage bar. With no host measurement it reads "N/A".
check('row labels read Free / Application, no User Data row',
  objText(3000, 1312) === 'Free:' && objText(3000, 1308) === 'Application:' && !obj(3000, 1310),
  [objText(3000, 1312), objText(3000, 1308)].join('/'));
check('Application row shows N/A without host figure',
  objText(3000, 1309) === 'N/A', objText(3000, 1309));
palm.features.set(0x5061726D + '/1', 2048);   // Application: 2048 KB
pickCategory(0); // Formats
run(500000);
pickCategory(2); // System again: frmOpen re-reads the features
run(500000);
check('Application row shows host KB', objText(3000, 1309) === '2048 KB', objText(3000, 1309));
check('storage rows unchanged by Application figure',
  objText(3000, 1305) === '4096 KB' && objText(3000, 1307) === kbOf(1234567),
  objText(3000, 1305) + '/' + objText(3000, 1307));
check('Application figure is drawn in its frame', inkIn(66, 121, 120, 134) > 10, 'ink=' + inkIn(66, 121, 120, 134));
check('usage bar frame is drawn', inkIn(8, 98, 152, 108) > 100, 'ink=' + inkIn(8, 98, 152, 108));

// --- 2b: the used figure tracks databases of known sizes -----------
// DB1: 2 records of 51,196 B -> totalBytes 102,408 (data + 8/record;
// a single 102,392 B record would exceed the hardware chunk cap
// memMaxChunkAllocSize 65505, ToDo 510).
// DB2: 4 records of 25,600 B -> totalBytes 102,432. Together the
// store must grow by exactly 204,840 bytes, the capacity must not
// move, and the panel (re-opened so frmOpen re-queries) must show
// the new used figure.
const usedBefore = palm._storageUsedBytes();
function addProbeDb(name, recSizes) {
  const db = palm._createDb(name, 0x50524245, 0x44415441, false); // 'PRBE'/'DATA'
  for (const s of recSizes) {
    const hb = palm._newHandleBlock(s);
    db.records.push({ cell: hb.cell, uniqueID: ++palm._uidSeq, attr: 0 });
  }
  return palm._dbSize(db).totalBytes;
}
const addedBytes = addProbeDb('SysProbeDB1', [51196, 51196]) + addProbeDb('SysProbeDB2', [25600, 25600, 25600, 25600]);
check('probe databases add the expected store bytes', palm._storageUsedBytes() - usedBefore === addedBytes && addedBytes === 204840,
  'delta=' + (palm._storageUsedBytes() - usedBefore));
pickCategory(0); // Formats
run(500000);
pickCategory(2); // System again: frmOpen re-queries the heap figures
run(500000);
check('capacity stays constant after adding databases', objText(3000, 1305) === '4096 KB', objText(3000, 1305));
check('used label still follows the host residual, not the store', objText(3000, 1307) === kbOf(1234567),
  objText(3000, 1307));
check('no unimplemented traps after the storage queries', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error after the storage queries', !cpu.error, cpu.error || '');

// --- 3: Licences panel ---------------------------------------------
pickCategory(3);
run(500000);
check('Licences form (4000) is open', !!palm._formById(4000) && palm.activeForm && palm.activeForm.id === 4000,
  palm.activeForm ? 'active=' + palm.activeForm.id : 'no active form');
check('category trigger shows Licences', objText(4000, 1002) === 'Licences', objText(4000, 1002));
const field = obj(4000, 1400);
const licText = field ? (field.fieldText || '') : '';
check('field carries no Amida de Go credit (removed 2026-12-23: not bundled, licence unconfirmed)',
  !licText.includes('Amida') && !licText.includes('Youchan'),
  JSON.stringify(licText.slice(0, 60)));
check('field ends with the ToDo 108 closing line (verbatim)',
  licText.trimEnd().endsWith('and Special thanks to all Palm OS related developper and users!'),
  JSON.stringify(licText.slice(-80)));
check('field carries the Misaki credit', licText.includes('Misaki Gothic'), '');
check('field carries the Shinonome credit', licText.includes('Shinonome Gothic 12') && licText.includes('Public Domain'), '');
check('first licence line is drawn', inkIn(2, 18, 146, 30) > 10, 'ink=' + inkIn(2, 18, 146, 30));
// internal 363: the field attr was 0xC020, whose 0x0020 is
// justification=right (bits 5-4), not hasScrollBar (0x0800);
// once ToDo 522 implemented justification the credit text drew
// right-aligned. Pin left justification and left-edge ink.
check('Licences field is left-justified (attr justification bits 0)',
  !!field && palm._fldJustify(field) === 0,
  'attr=0x' + (field ? (field.attr >>> 0).toString(16) : '?'));
check('first licence line starts at the left edge', inkIn(2, 18, 20, 30) > 5,
  'ink=' + inkIn(2, 18, 20, 30));
const bar = obj(4000, 1401);
check('scrollbar range is scrollable (max > 0)', !!bar && bar.sclMax > 0, 'sclMax=' + (bar && bar.sclMax));
check('field starts at the top', !!field && (field.scrollPos || 0) === 0, 'scrollPos=' + (field && field.scrollPos));

// --- 4: scroll down and back up through the scrollbar ---------------
const sigBefore = inkSig(2, 18, 146, 139);
tap(153, 134); // the bar's down-arrow zone (bar at (148,18,10,121))
run(500000);
check('down-arrow tap scrolls the field', !!field && (field.scrollPos || 0) > 0, 'scrollPos=' + (field && field.scrollPos));
check('visible field window changed after scrolling', inkSig(2, 18, 146, 139) !== sigBefore);
tap(153, 22); // the bar's up-arrow zone
run(500000);
check('up-arrow tap scrolls back to the top', !!field && (field.scrollPos || 0) === 0, 'scrollPos=' + (field && field.scrollPos));
// Hardware up/down buttons (chrPageDown/chrPageUp, ToDo 220): the
// Licences field must page-scroll and the bar must follow.
palm.queueKey(0x0C); // page-down rocker
run(500000);
check('page-down button scrolls the Licences field (ToDo 220)', !!field && (field.scrollPos || 0) > 0, 'scrollPos=' + (field && field.scrollPos));
check('scrollbar follows the page-down button (ToDo 220)', !!bar && (bar.sclValue || 0) === (field && field.scrollPos),
  'sclValue=' + (bar && bar.sclValue) + ' scrollPos=' + (field && field.scrollPos));
palm.queueKey(0x0B); // page-up rocker
run(500000);
check('page-up button scrolls back to the top (ToDo 220)', !!field && (field.scrollPos || 0) === 0, 'scrollPos=' + (field && field.scrollPos));
check('no unimplemented traps after scrolling', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error after scrolling', !cpu.error, cpu.error || '');

// --- 5: the other panels still work from here ------------------------
pickCategory(1); // Language
run(500000);
check('Language form still opens from Licences', palm.activeForm && palm.activeForm.id === 2000,
  palm.activeForm ? 'active=' + palm.activeForm.id : 'no active form');
// Fresh boot, no stored sysprefs: the trigger seeds from the factory
// default language, which is Japanese since the user's 2026-12-03
// order (it was English before v130).
check('language trigger seeded to Japanese (fresh-boot default)', objText(2000, 1200) === 'Japanese', objText(2000, 1200));
pickCategory(0); // Formats
run(500000);
check('Formats form still opens from Language', palm.activeForm && palm.activeForm.id === 1000,
  palm.activeForm ? 'active=' + palm.activeForm.id : 'no active form');
check('Formats rows still seeded (first trigger = M/D/Y)', objText(1000, 1100) === 'M/D/Y', objText(1000, 1100));
pickCategory(2); // System again, from Formats
run(500000);
check('System form reopens with the same stamp', palm.activeForm && palm.activeForm.id === 3000 &&
  objText(3000, 1301) === EXPECTED_VERSION && objText(3000, 1303) === EXPECTED_STAMP);
tap(18, 152); // Done
run(500000);
check('Done exits the app', palm.appExited === true);
check('no unimplemented traps at end', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error at end', !cpu.error, cpu.error || '');

return failures;
}

// ================= section: timezone =================
// Time zone in Language panel: UTC+09:00 factory default (ToDo 272), TimGetSeconds shift, choices 17/43 encodings + clamp + persistence, panel round trip (former timezone-prefs-test.js, ToDo 187)
async function sectionTimezone() {
console.log('--- prefs section: timezone ---');
/*
 * ToDo 187 — time-zone setting in Prefs > Language and the clock
 * reading it feeds.
 *
 * Official basis (Palm OS SDK Reference, Document Number 3003-002):
 *   UInt32 TimGetSeconds(void)                     (Time Manager, p.554)
 *     -- the device date/time in seconds since 1904-01-01 00:00.
 *   void TimSecondsToDateTime(UInt32 seconds, DateTimePtr dateTimeP)
 *                                                  (p.555)
 *   UInt32 TimDateTimeToSeconds(DateTimePtr dateTimeP)  (p.554)
 *   UInt32 PrefGetPreference(SystemPreferencesChoice choice)
 *                                                  (Preferences, p.675)
 *   void PrefSetPreference(SystemPreferencesChoice choice,
 *                          UInt32 value)           (p.678)
 * Choice numbers (SDK Preferences.h): 17 prefMinutesWestOfGMT,
 * 18 prefDaylightSavings, 43 prefTimeZone (OS 4.0 addition, like
 * prefLanguage 48), 44 prefDaylightSavingAdjustment.
 * prefTimeZone is an Int16 of minutes WEST of GMT (UTC+9 -> -540).
 * The legacy choice 17, despite its name, is measured EAST from GMT
 * as an unsigned value with 24 hours added west of GMT
 * (UTC+9 -> 540, UTC-5 -> 1140).
 *
 * Design pins:
 *  1. The factory default is UTC+09:00 (ToDo 272, with the
 *     factory-default Japanese language): prefTimeZone reads
 *     -540 out of the box. A saved sysPrefs image is honoured
 *     verbatim -- a legacy image (bytes 18..19 = 0) keeps its
 *     UTC clock and an explicitly saved zone is never
 *     overwritten -- so existing users' records do not move
 *     until they pick a zone themselves.
 *  2. Setting a zone shifts TimGetSeconds (the local-wall reading)
 *     and every other "now" on the same scale (alarm seconds,
 *     SelectDay's today), while the pure conversions
 *     TimSecondsToDateTime / TimDateTimeToSeconds do not apply the
 *     offset a second time.
 *  3. Choices 17 and 43 are two encodings of the one stored offset,
 *     clamped to UTC-12:00..UTC+14:00, persisted in the sysPrefs
 *     image (bytes 18..19, signed big-endian minutes west).
 *  4. End to end: the Prefs Language panel shows a Time zone row
 *     (UTC+09:00 by default, ToDo 272); from a stored UTC image,
 *     picking UTC+09:00 stores -540 and the row reopens showing
 *     UTC+09:00 from the exported image.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const SCRATCH = 0x2F0000;
function prefGet(cpu, palm, choice) {
  const savedA7 = cpu.a[7]; // safe to probe while an app is running
  cpu.a[7] = SCRATCH;
  cpu.w8(SCRATCH, choice);
  palm.traps[0xA2D1](palm); // PrefGetPreference
  cpu.a[7] = savedA7;
  return cpu.d[0] | 0;
}
function prefSet(cpu, palm, choice, value) {
  cpu.a[7] = SCRATCH;
  cpu.w8(SCRATCH, choice);
  cpu.w32(SCRATCH + 2, value >>> 0);
  palm.traps[0xA2D2](palm); // PrefSetPreference
}
function timGetSeconds(cpu, palm) {
  cpu.a[7] = SCRATCH;
  palm.traps[0xA0F5](palm); // TimGetSeconds
  return cpu.d[0] >>> 0;
}
const utcPalmNow = () => Math.floor(Date.now() / 1000) + 2082844800;
function freshOS() {
  const cpu = new CPU68K();
  return { cpu, palm: new PalmOS(cpu) };
}

// ---------- 1: factory default UTC+09:00; stored image respected ----------
{
  const { cpu, palm } = freshOS();
  check('default prefTimeZone (43) is -540 (UTC+09:00, ToDo 272)', prefGet(cpu, palm, 43) === -540, 'got ' + prefGet(cpu, palm, 43));
  check('default prefMinutesWestOfGMT (17) is 540', prefGet(cpu, palm, 17) === 540, 'got ' + prefGet(cpu, palm, 17));
  const before = utcPalmNow() + 9 * 3600;
  const got = timGetSeconds(cpu, palm);
  check('default TimGetSeconds is the UTC+09:00 reading',
    Math.abs(got - before) <= 2, 'got ' + got + ' want~' + before);
  const img = palm.sysPrefsBytes();
  check('sysPrefs image stays 78 bytes, tz bytes 18..19 are 0xFDE4 (-540)',
    img.length === 78 && img[18] === 0xFD && img[19] === 0xE4,
    'len=' + img.length + ' b18=' + img[18] + ' b19=' + img[19]);
  // Legacy/stored image: bytes 18..19 = 0 (UTC, as saved by an
  // existing user) must stay UTC -- never overwritten (ToDo 272).
  const legacyImg = img.slice();
  legacyImg[18] = 0; legacyImg[19] = 0;
  const legacy = freshOS();
  legacy.palm.setSysPrefsBytes(legacyImg);
  check('stored UTC image reads UTC on both choices',
    prefGet(legacy.cpu, legacy.palm, 43) === 0 && prefGet(legacy.cpu, legacy.palm, 17) === 0);
}

// ---------- 2: UTC+9 via prefTimeZone ----------
{
  const { cpu, palm } = freshOS();
  prefSet(cpu, palm, 43, -540); // UTC+09:00
  check('prefTimeZone reads back -540 (minutes west)',
    prefGet(cpu, palm, 43) === -540, 'got ' + prefGet(cpu, palm, 43));
  check('legacy choice 17 reads the east encoding 540',
    prefGet(cpu, palm, 17) === 540, 'got ' + prefGet(cpu, palm, 17));
  const before = utcPalmNow() + 9 * 3600;
  const got = timGetSeconds(cpu, palm);
  check('TimGetSeconds shifts by +9h', Math.abs(got - before) <= 2,
    'got ' + got + ' want~' + before);
  const img = palm.sysPrefsBytes();
  check('stored as signed BE minutes west at bytes 18..19 (0xFDE4)',
    img[18] === 0xFD && img[19] === 0xE4, 'b18=' + img[18] + ' b19=' + img[19]);
  const again = freshOS();
  again.palm.setSysPrefsBytes(img);
  check('zone survives OS re-creation via the sysPrefs image',
    prefGet(again.cpu, again.palm, 43) === -540 && prefGet(again.cpu, again.palm, 17) === 540);
  // Alarm seconds share the TimGetSeconds scale.
  palm.nowFn = () => 0; // 1970-01-01T00:00:00Z
  check('alarm clock is on the same local-wall scale (+9h)',
    palm._alarmNowSecs() === 2082844800 + 9 * 3600, 'got ' + palm._alarmNowSecs());
  // SelectDay "today" follows the zone: 2026-12-10T20:00Z is
  // already 2026-12-11 in UTC+9.
  // ToDo 439: _todayYMD reads _now(), so pin nowFn (not Date.now).
  palm.nowFn = () => Date.UTC(2026, 11, 10, 20, 0, 0);
  const t = palm._todayYMD();
  check('SelectDay today follows the zone (2026-12-11 at UTC+9)',
    t.y === 2026 && t.m === 12 && t.d === 11, JSON.stringify(t));
}

// ---------- 3: legacy choice 17 encoding + clamping ----------
{
  const { cpu, palm } = freshOS();
  prefSet(cpu, palm, 17, 1140); // legacy encoding of UTC-05:00
  check('legacy set 1140 stores west +300 (UTC-5)',
    prefGet(cpu, palm, 43) === 300 && prefGet(cpu, palm, 17) === 1140,
    'c43=' + prefGet(cpu, palm, 43) + ' c17=' + prefGet(cpu, palm, 17));
  const before = utcPalmNow() - 5 * 3600;
  check('TimGetSeconds shifts by -5h', Math.abs(timGetSeconds(cpu, palm) - before) <= 2);
  prefSet(cpu, palm, 43, -2000);
  check('prefTimeZone clamps to UTC+14:00 (west -840)',
    prefGet(cpu, palm, 43) === -840, 'got ' + prefGet(cpu, palm, 43));
  prefSet(cpu, palm, 43, 2000);
  check('prefTimeZone clamps to UTC-12:00 (west +720)',
    prefGet(cpu, palm, 43) === 720, 'got ' + prefGet(cpu, palm, 43));
  check('daylight saving choices read 0 (not modelled)',
    prefGet(cpu, palm, 18) === 0 && prefGet(cpu, palm, 44) === 0);
}

// ---------- 4: pure conversions do not re-apply the offset ----------
{
  const { cpu, palm } = freshOS();
  prefSet(cpu, palm, 43, -540);
  const secs = Math.floor(Date.UTC(2026, 11, 10, 15, 4, 5) / 1000) + 2082844800;
  cpu.a[7] = SCRATCH;
  cpu.w32(SCRATCH, secs);
  cpu.w32(SCRATCH + 4, SCRATCH + 64);
  palm.traps[0xA0FC](palm); // TimSecondsToDateTime
  const f = [];
  for (let i = 0; i < 7; i++) f.push(cpu.r16(SCRATCH + 64 + i * 2));
  check('TimSecondsToDateTime converts the given seconds verbatim (no second offset)',
    JSON.stringify(f.slice(0, 6)) === JSON.stringify([5, 4, 15, 10, 12, 2026]),
    JSON.stringify(f));
  cpu.a[7] = SCRATCH;
  cpu.w32(SCRATCH, SCRATCH + 64);
  palm.traps[0xA0FD](palm); // TimDateTimeToSeconds
  check('TimDateTimeToSeconds is the exact inverse',
    (cpu.d[0] >>> 0) === secs, 'got ' + (cpu.d[0] >>> 0) + ' want ' + secs);
}

// ---------- 5: Prefs Language panel end to end ----------
const ROOT = path.join(__dirname, '..');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc')));
const prefsBytes = new Uint8Array(fs.readFileSync(path.join(ROOT, 'bundleApp/Preferences.prc')));
const PEN = 0xFF0000;
let cpu, palm, vrun;
function startApp(seedPrefs) {
  cpu = new CPU68K();
  palm = new PalmOS(cpu);
  vrun = virtualRun(cpu, palm);
  palm.evtRateLimit = false;
  if (seedPrefs) palm.setSysPrefsBytes(seedPrefs);
  launchApp(cpu, palm, prefsBytes, { systemBytes, installedApps: [prefsBytes] });
}
function run(n) { vrun(n); }
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(x, y, true); run(s || 400000); setPen(x, y, false); run(s || 400000); }
const objText = (formId, id) => {
  const f = palm._formById(formId);
  const o = f && f.objects.find(q => q.id === id);
  return o ? o.text : null;
};
function pickCategory(i) { tap(130, 6); tap(130, 6 + 11 * i); run(300000); }

startApp();
run(2000000);
pickCategory(1); // Language
run(500000);
check('Language form (2000) is open', palm.activeForm && palm.activeForm.id === 2000,
  palm.activeForm ? 'active=' + palm.activeForm.id : 'no active form');
check('time-zone trigger defaults to UTC+09:00 (ToDo 272)', objText(2000, 1210) === 'UTC+09:00',
  objText(2000, 1210));
// The picking flow below starts from a stored UTC image (an
// existing user's saved setting), so picking UTC+09:00 is a
// real change to store.
{
  const seed = palm.sysPrefsBytes();
  seed[18] = 0; seed[19] = 0;
  startApp(seed);
  run(2000000);
  pickCategory(1);
  run(500000);
  check('stored UTC image shows UTC+00:00 in the panel',
    objText(2000, 1210) === 'UTC+00:00', objText(2000, 1210));
}
// Open the tz popup (trigger at (74,40,82,13); list shows 11 rows,
// selection UTC+00:00 is index 24, so the box top is index 14) and
// scroll down 18 rows with the down-arrow zone to bring UTC+09:00
// (index 42) to the last visible row, then pick it.
tap(115, 46);
for (let i = 0; i < 18; i++) tap(150, 153, 60000);
tap(115, 148);
run(300000);
check('picking UTC+09:00 updates the trigger', objText(2000, 1210) === 'UTC+09:00',
  objText(2000, 1210));
check('picking UTC+09:00 stores prefTimeZone -540',
  prefGet(cpu, palm, 43) === -540, 'got ' + prefGet(cpu, palm, 43));
check('no unimplemented traps in the panel', palm.trapLog.length === 0,
  JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error in the panel', !cpu.error, cpu.error || '');
const exported = palm.sysPrefsBytes();
run(500000);
tap(18, 152); // Done
run(500000);
check('Done exits the app', palm.appExited === true);
startApp(exported);
run(2000000);
pickCategory(1);
run(500000);
check('reopened panel shows UTC+09:00 (persistence round-trip)',
  objText(2000, 1210) === 'UTC+09:00', objText(2000, 1210));
check('language row still seeded (Japanese)', objText(2000, 1200) === 'Japanese',
  objText(2000, 1200));
check('no unimplemented traps at end', palm.trapLog.length === 0,
  JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error at end', !cpu.error, cpu.error || '');
// ToDo 217: drag selection in the popup. The plus-side zones start
// below the fold; dragging to another row and releasing there must
// select it (not revert to the prior zone), and dragging into the
// box's bottom edge must auto-scroll and select on release there
// (the box reaches the screen bottom, so there is no room to drag
// past it and its last row's border pixels are part of the row).
tap(115, 46); // reopen tz popup (selection UTC+09:00, index 42)
setPen(115, 60, true); run(200000);
setPen(115, 82, true); run(200000);
setPen(115, 82, false); run(400000);
check('dragging to another row selects it (ToDo 217)',
  objText(2000, 1210) !== 'UTC+09:00' && objText(2000, 1210) !== 'UTC+00:00',
  objText(2000, 1210));
const beforeEdge = objText(2000, 1210);
tap(115, 46); // reopen
setPen(115, 140, true); run(200000);
for (const y of [150, 156, 158, 159]) { setPen(115, y, true); run(200000); }
setPen(115, 159, false); run(400000);
check('bottom-edge drag auto-scrolls and selects a later zone (ToDo 217)',
  objText(2000, 1210) > beforeEdge, beforeEdge + ' -> ' + objText(2000, 1210));

return failures;
}

// ================= section: icon =================
// Prefs icon: tAIB 1000/1001 in Preferences.prc, no generic Launcher cell, real ink, launches from cell (former prefs-icon-test.js, ToDo 77)
async function sectionIcon() {
console.log('--- prefs section: icon ---');
/*
 * ToDo 77: the bundled Prefs app gets a real icon.
 *
 * Prefs (bundleApp/Preferences.prc, built by make-prc.js buildPrefsPrc)
 * used to carry no icon resource at all, so the Launcher always drew
 * it with the generic glyph (a 22x21 frame with a filled 6x6 square,
 * launcher.asm diGeneric) -- the glyph the user learned to read as
 * "the Prefs icon" when ToDo 76 made EVERY app fall back to it.
 * buildPrefsPrc now adds an original sliders-motif tAIB 1000 (32x32,
 * the shape the real apps carry) and tAIB 1001 (15x9 small icon).
 *
 * This suite pins, on the built page (same DOM-stub harness shape as
 * pdb-install-page-test):
 *   1. Preferences.prc carries tAIB 1000 (32x32 1bpp header) and
 *      tAIB 1001.
 *   2. The Launcher grid renders NO generic cell at all (pre-fix
 *      exactly one: Prefs), and the Prefs cell carries real icon
 *      ink (the sliders), not a blank.
 *   3. Prefs still launches from its cell (the extra resources do
 *      not disturb the app).
 */
const fs = require('fs');
const vm = require('vm');
const BASE = __dirname + '/../';
const html = fs.readFileSync(BASE + 'index.html', 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

// ---------- 1. The PRC itself ----------
{
  const b = fs.readFileSync(BASE + 'bundleApp/Preferences.prc');
  const n = b.readUInt16BE(0x4C);
  const res = {};
  for (let i = 0; i < n; i++) {
    const o = 78 + i * 10;
    const type = b.toString('latin1', o, o + 4), id = b.readUInt16BE(o + 4), off = b.readUInt32BE(o + 6);
    const end = (i + 1 < n) ? b.readUInt32BE(78 + (i + 1) * 10 + 6) : b.length;
    res[type + '/' + id] = { off, size: end - off };
  }
  const big = res['tAIB/1000'], small = res['tAIB/1001'];
  check('Preferences.prc carries tAIB 1000 and tAIB 1001', !!big && !!small,
    Object.keys(res).join(','));
  check('tAIB 1000 is a 32x32 1bpp bitmap (16-byte header + 128 bytes of rows)',
    !!big && big.size === 144 && b.readUInt16BE(big.off) === 32 && b.readUInt16BE(big.off + 2) === 32 &&
    b.readUInt16BE(big.off + 4) === 4,
    big ? 'size=' + big.size : 'missing');
  check('tAIB 1001 is a 15x9 small icon',
    !!small && b.readUInt16BE(small.off) === 15 && b.readUInt16BE(small.off + 2) === 9,
    small ? 'size=' + small.size : 'missing');
}

// ---------- DOM / browser stubs (mirrors pdb-install-page-test) ----------
class El {
  constructor(tag, id) {
    this.tagName = (tag || 'div').toUpperCase(); this.id = id || '';
    this.children = []; this.listeners = {}; this.style = {}; this.textContent = ''; this.className = ''; this.value = ''; this.files = null;
    const classes = new Set();
    this.classList = { add: (c) => classes.add(c), remove: (c) => classes.delete(c), toggle: (c) => { classes.has(c) ? classes.delete(c) : classes.add(c); }, contains: (c) => classes.has(c) };
  }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  removeEventListener() {}
  fire(t, ev) { ev = ev || {}; ev.preventDefault = ev.preventDefault || (() => {}); ev.stopPropagation = ev.stopPropagation || (() => {}); ev.target = this; (this.listeners[t] || []).slice().forEach(fn => fn(ev)); }
  click() { this.fire('click'); }
  appendChild(c) { this.children.push(c); return c; }
  set innerHTML(v) { if (v === '') this.children = []; this._html = v; }
  get innerHTML() { return this._html || ''; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 160, height: 160 }; }
  setPointerCapture() {}
  getContext() { if (!this._ctx) { const self = this; this._ctx = { createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), putImageData: (img) => { self._lastImage = img; } }; } return this._ctx; }
}
function makeIdb() {
  const stores = new Map();
  const newReq = () => ({ result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null });
  const complete = (r, value) => { Promise.resolve().then(() => { r.result = value; if (r.onsuccess) r.onsuccess(); }); };
  const db = { objectStoreNames: { contains: (n) => stores.has(n) }, createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); },
    transaction: () => ({ objectStore: (n) => ({ getAll: () => { const r = newReq(); complete(r, [...stores.get(n).values()]); return r; },
        get: (key) => { const r = newReq(); complete(r, stores.get(n).get(key)); return r; }, put: (rec) => { const r = newReq(); const k = rec.slot !== undefined ? rec.slot : rec.id; stores.get(n).set(k, rec); complete(r, k); return r; }, delete: (key) => { const r = newReq(); stores.get(n).delete(key); complete(r, undefined); return r; } }) }) };
  return { open: () => { const r = newReq(); Promise.resolve().then(() => { r.result = db; if ((!stores.has('slots') || !stores.has('apps')) && r.onupgradeneeded) r.onupgradeneeded(); if (r.onsuccess) r.onsuccess(); }); return r; }, _stores: stores };
}
class FakeBlob { constructor(parts, opts) { this.parts = parts; this.type = (opts && opts.type) || ''; } }
class FakeFile { constructor(parts, name, opts) { this.parts = parts; this.name = name; this.type = (opts && opts.type) || ''; } }
function makePage(storage) {
  const byId = {};
  const mk = (tag, id, cls) => { const e = new El(tag, id); if (cls) cls.split(' ').forEach(c => e.classList.add(c)); byId[id] = e; return e; };
  const canvas = mk('canvas', 'lcd');
  mk('button', 'btn-home'); mk('button', 'btn-menu'); mk('button', 'btn-more');
  mk('div', 'more-menu', 'dropdown');
  mk('button', 'mi-reset'); mk('button', 'mi-panel'); mk('button', 'mi-evt60'); mk('button', 'mi-depth'); mk('button', 'mi-install'); mk('button', 'mi-wipe-pim');
  mk('button', 'mi-backup'); mk('button', 'mi-wipe'); mk('button', 'mi-export'); mk('button', 'mi-export-copy'); mk('button', 'mi-export-scoped'); mk('button', 'mi-export-small');
  mk('div', 'export-panel'); mk('span', 'export-part-label'); mk('textarea', 'export-text');
  mk('button', 'export-prev'); mk('button', 'export-next'); mk('button', 'export-copy'); mk('button', 'export-close');
  mk('p', 'export-copy-msg');
  mk('button', 'err-badge', 'err-badge');
  mk('button', 'pim-date'); mk('button', 'pim-addr'); mk('button', 'pim-todo'); mk('button', 'pim-memo');
  mk('button', 'rocker-up'); mk('button', 'rocker-down');
  const kb = mk('div', 'kb');
  const toggleables = [mk('p', '', 'sub toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel note toggleable'), mk('div', 'backup-panel', 'panel toggleable')];
  mk('div', 'backup-slots'); mk('p', 'backup-msg');
  mk('button', 'btn-run'); mk('button', 'btn-step');
  const selSpeed = mk('select', 'sel-speed'); selSpeed.value = '400000';
  mk('pre', 'regs'); mk('pre', 'app-status');
  mk('button', 'btn-clear-errlog'); mk('pre', 'err-log');
  mk('button', 'btn-reset-address');
  const prcFile = mk('input', 'prc-file');
  const intervals = []; const timers = [];
  let rafCb = null;
  const docListeners = {};
  const documentStub = { visibilityState: 'visible', body: new El('body'), getElementById: (id) => byId[id] || null, createElement: (tag) => new El(tag), querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : [], addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); } };
  const sandbox = {
    console, performance: (() => { let t = 0; return { now: () => (t += 1) }; })(), atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
    document: documentStub, localStorage: storage, indexedDB: makeIdb(), navigator: { userAgent: 'prefs-icon-page-test' }, Blob: FakeBlob, File: FakeFile,
    URL: { createObjectURL: () => 'blob:stub', revokeObjectURL: () => {} }, confirm: () => true, location: { reload: () => {}, search: '' },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, clearInterval: () => {},
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, requestAnimationFrame: (fn) => { rafCb = fn; }, addEventListener: () => {},
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(scripts.join('\n'), sandbox, { filename: 'index.html' });
  const pump = (n) => { for (let i = 0; i < n; i++) { const cb = rafCb; rafCb = null; if (!cb) break; cb(); } };
  return { byId, canvas, kb, pump, prcFile, sandbox };
}
function makeStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); }, key: (i) => { const ks = [...map.keys()]; return i < ks.length ? ks[i] : null; }, get length() { return map.size; }, _map: map };
}

// ---------- Launcher icon inspection (from pdb-install-page-test) ----------
function inkMap(page) {
  const img = page.canvas._lastImage;
  if (!img) return null;
  const d = img.data, W = img.width;
  const ink = new Set();
  for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
    const o = (y * W + x) * 4;
    const lum = 0.3 * d[o] + 0.5 * d[o + 1] + 0.2 * d[o + 2];
    if (lum < 110) ink.add(x + ',' + y);
  }
  return ink;
}
function genericPattern(cx, cy) {
  const s = new Set();
  for (let x = 15; x < 15 + 22; x++) { s.add((cx + x) + ',' + (cy + 1)); s.add((cx + x) + ',' + (cy + 21)); }
  for (let y = 1; y < 1 + 21; y++) { s.add((cx + 15) + ',' + (cy + y)); s.add((cx + 36) + ',' + (cy + y)); }
  for (let y = 8; y < 8 + 6; y++) for (let x = 23; x < 23 + 6; x++) s.add((cx + x) + ',' + (cy + y));
  return s;
}
function cellIconInk(page, idx) {
  const ink = inkMap(page);
  const col = idx % 3, row = Math.floor(idx / 3);
  const cx = col * 53, cy = 20 + row * 35;
  const cell = new Set();
  for (const p of ink) {
    const [x, y] = p.split(',').map(Number);
    if (x >= cx && x < cx + 53 && y >= cy + 1 && y <= cy + 21) cell.add(p);
  }
  return cell;
}
function cellIsGeneric(page, idx) {
  const cell = cellIconInk(page, idx);
  const col = idx % 3, row = Math.floor(idx / 3);
  const gen = genericPattern(col * 53, 20 + row * 35);
  if (cell.size !== gen.size) return false;
  for (const p of gen) if (!cell.has(p)) return false;
  return true;
}
const status = (page) => page.byId['app-status'].textContent.split('\n')[0];
function tapCell(page, idx) {
  const col = idx % 3, row = Math.floor(idx / 3);
  const x = col * 53 + 26, y = 20 + row * 35 + 17;
  page.canvas.fire('pointerdown', { clientX: x, clientY: y });
  page.pump(1);
  page.canvas.fire('pointerup', { clientX: x, clientY: y });
  const seen = [];
  for (let s = 0; s < 16; s++) { page.pump(5); const st = status(page); if (!seen.length || seen[seen.length - 1] !== st) seen.push(st); }
  return seen;
}

// ---------- 2+3. The Launcher grid on the built page ----------
// Bundled grid order is display-name order (ToDo 508; Launcher
// itself skipped; ToDo 495/604 moved the PIM apps and
// Snakey/AmidaDeGo/J-DOC to download, DA Launcher
// preinstalled again 2026-12-24): DALauncher 0, Prefs 1.
const PREFS_CELL = 1;
{
  const page = makePage(makeStorage());
  page.pump(60);
  check('Launcher boots', status(page).startsWith('アプリ: Launcher'), status(page));
  let generic = 0;
  for (let i = 0; i < 2; i++) if (cellIsGeneric(page, i)) generic++;
  check('no generic cell in the grid (pre-fix exactly one: Prefs)', generic === 0, 'generic=' + generic + '/2');
  const ink = cellIconInk(page, PREFS_CELL);
  check('the Prefs cell carries real icon ink (the sliders motif)', ink.size >= 40, 'ink=' + ink.size);
  const seen = tapCell(page, PREFS_CELL);
  check('Prefs launches from its cell', seen.some(s => s.startsWith('アプリ: Prefs')), seen.join(' ==> '));
}

return failures;
}

// ================= section: page =================
// Built page: Launcher -> Prefs, time-format change autosaved to parmos.sysprefs.v1, survives reload, units change keeps prior byte (former prefs-page-test.js, §4-85)
async function sectionPage() {
console.log('--- prefs section: page ---');
/*
 * Page-level test for the Preferences app and the system-preference
 * persistence (§4-85). Loads the BUILT index.html into a vm context
 * with a DOM stub and a Map-backed localStorage (same harness shape
 * as launcher-page-test):
 *   1. Boot: the Launcher lists the bundled apps in
 *      display-name order; the Prefs cell (entry 1 = row 0, col 1)
 *      launches the Preferences app.
 *   2. In the panel, change the time format to "HH:MM" (24-hour);
 *      the 700 ms autosave flushes the unified store image to
 *      localStorage under parmos.sysprefs.v1 (byte 6 = timeFormat).
 *   3. Reload (fresh context, same storage): Preferences opens with
 *      the stored image seeded; changing Units to Metric and
 *      flushing again writes byte 9 = 1 while byte 6 stays 0 --
 *      proving the pre-reload value survived the round trip.
 */
const fs = require('fs');
const vm = require('vm');
const BASE = __dirname + '/../';
const html = fs.readFileSync(BASE + 'index.html', 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

// ---------- DOM / browser stubs (mirrors launcher-page-test) ----------
class El {
  constructor(tag, id) {
    this.tagName = (tag || 'div').toUpperCase();
    this.id = id || '';
    this.children = [];
    this.listeners = {};
    this.style = {};
    this.textContent = '';
    this.className = '';
    this.value = '';
    this.files = null;
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c) => { classes.has(c) ? classes.delete(c) : classes.add(c); },
      contains: (c) => classes.has(c),
    };
  }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  removeEventListener() {}
  fire(t, ev) { ev = ev || {}; ev.preventDefault = ev.preventDefault || (() => {}); ev.stopPropagation = ev.stopPropagation || (() => {}); ev.target = this; (this.listeners[t] || []).slice().forEach(fn => fn(ev)); }
  click() { this.fire('click'); }
  appendChild(c) { this.children.push(c); return c; }
  set innerHTML(v) { if (v === '') this.children = []; this._html = v; }
  get innerHTML() { return this._html || ''; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 160, height: 160 }; }
  setPointerCapture() {}
  getContext() {
    if (!this._ctx) {
      const self = this;
      this._ctx = {
        createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: (img) => { self._lastImage = img; },
      };
    }
    return this._ctx;
  }
}

function makePage(storage) {
  const byId = {};
  const mk = (tag, id, cls) => { const e = new El(tag, id); if (cls) cls.split(' ').forEach(c => e.classList.add(c)); byId[id] = e; return e; };
  const canvas = mk('canvas', 'lcd');
  mk('button', 'btn-home'); mk('button', 'btn-menu'); mk('button', 'btn-more');
  mk('div', 'more-menu', 'dropdown');
  mk('button', 'mi-reset'); mk('button', 'mi-panel'); mk('button', 'mi-evt60'); mk('button', 'mi-depth'); mk('button', 'mi-install'); mk('button', 'mi-wipe-pim'); mk('button', 'mi-backup'); mk('button', 'mi-reset-address');
  mk('button', 'err-badge', 'err-badge');
  mk('button', 'pim-date'); mk('button', 'pim-addr'); mk('button', 'pim-todo'); mk('button', 'pim-memo');
  mk('button', 'rocker-up'); mk('button', 'rocker-down');
  const kb = mk('div', 'kb');
  const toggleables = [mk('p', '', 'sub toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable'), mk('div', 'panel note toggleable'), mk('div', 'backup-panel', 'panel toggleable')]; mk('div', 'backup-slots'); mk('p', 'backup-msg');
  mk('button', 'btn-run'); mk('button', 'btn-step');
  const selSpeed = mk('select', 'sel-speed'); selSpeed.value = '400000';
  mk('pre', 'regs'); mk('pre', 'app-status');
  mk('button', 'btn-clear-errlog'); mk('pre', 'err-log');
  mk('button', 'btn-reset-address');
  const prcFile = mk('input', 'prc-file');
  const intervals = [];
  let rafCb = null;
  const docListeners = {};
  const documentStub = {
    visibilityState: 'visible',
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new El(tag),
    querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : [],
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
  };
  const sandbox = {
    // performance: a real browser always has it, and cpu.run only
    // honors the 25 ms frame budget when it exists (§4-35). Without
    // it each pumped frame runs the full 400,000 steps, so the
    // Launcher's press loop burns >0.5 s of wall-clock EvtGetEvent
    // waits inside the single frame after penDown and a quick tap
    // becomes a long press (menu instead of launch) before the
    // queued penUp is applied on the next frame (§4-232).
    console, performance, atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
    document: documentStub,
    localStorage: storage,
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {},
    setTimeout: (fn) => 0,
    requestAnimationFrame: (fn) => { rafCb = fn; },
    addEventListener: () => {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(scripts.join('\n'), sandbox, { filename: 'index.html' });
  const pump = (n) => { for (let i = 0; i < n; i++) { const cb = rafCb; rafCb = null; if (!cb) break; cb(); } };
  const fireInterval = (ms) => { intervals.filter(i => i.ms === ms).forEach(i => i.fn()); };
  return { byId, canvas, kb, pump, fireInterval, prcFile };
}

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    _map: map,
  };
}

function penDown(page, x, y) { page.canvas.fire('pointerdown', { clientX: x, clientY: y }); }
function penUp(page, x, y) { page.canvas.fire('pointerup', { clientX: x, clientY: y }); }
function tapAt(page, x, y) { penDown(page, x, y); page.pump(4); penUp(page, x, y); page.pump(8); }
const status = (page) => page.byId['app-status'].textContent;
const savedPrefs = (storage) => {
  const raw = storage.getItem('parmos.sysprefs.v1');
  if (!raw) return null;
  try { const a = JSON.parse(raw); return Array.isArray(a) && a.length === 78 ? a : null; } catch (e) { return null; }
};
// Prefs cell in the Launcher grid: entry 1 (row 0, col 1),
// display-name order (ToDo 508; PIM download apps, ToDo 604).
function openPreferences(page) {
  tapAt(page, 79, 37);
  page.pump(30);
}

await (async () => {
  const storage = makeStorage();

  // ---------- page 1: launch Preferences, change the time format ----------
  let page = makePage(storage);
  page.pump(40);
  check('boot: Launcher auto-started', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);
  openPreferences(page);
  check('Preferences launches from the grid', status(page).startsWith('アプリ: Prefs'), status(page).split('\n')[0]);
  tapAt(page, 100, 68); // Time trigger (row 2)
  page.pump(6);
  tapAt(page, 100, 79); // "HH:MM" (item 1)
  page.pump(20);
  page.fireInterval(700); // autosave flush
  let sp = savedPrefs(storage);
  check('store image saved to parmos.sysprefs.v1', !!sp, sp ? 'len=' + sp.length : 'missing');
  check('timeFormat byte 6 = 2 after the change', !!sp && sp[6] === 2, sp ? 'byte6=' + sp[6] : 'missing');
  page.byId['btn-home'].fire('pointerdown');
  page.pump(20);
  check('HOME returns to the Launcher', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);

  // ---------- page 2: reload -- the value must survive ----------
  page = makePage(storage);
  page.pump(40);
  check('reload: Launcher auto-started', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);
  openPreferences(page);
  check('Preferences launches after reload', status(page).startsWith('アプリ: Prefs'), status(page).split('\n')[0]);
  tapAt(page, 100, 134); // Units trigger (row 5)
  page.pump(6);
  tapAt(page, 100, 145); // "Metric" (item 1)
  page.pump(20);
  page.fireInterval(700);
  sp = savedPrefs(storage);
  check('units byte 9 = 1 after the second change', !!sp && sp[9] === 1, sp ? 'byte9=' + sp[9] : 'missing');
  check('timeFormat byte 6 still 2 (survived the reload)', !!sp && sp[6] === 2, sp ? 'byte6=' + sp[6] : 'missing');

})();
  return failures;
}

(async () => {
  let total = 0;
  for (const [name, fn] of [['formats', sectionFormats], ['panel', sectionPanel],
      ['version', sectionVersion], ['timezone', sectionTimezone],
      ['icon', sectionIcon], ['page', sectionPage]]) {
    const t0 = Date.now();
    total += await fn();
    console.log('--- prefs section ' + name + ' done in ' +
      ((Date.now() - t0) / 1000).toFixed(1) + 's ---');
  }
  console.log(total === 0 ? 'ALL PASS' : total + ' FAILURES');
  process.exit(total === 0 ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
