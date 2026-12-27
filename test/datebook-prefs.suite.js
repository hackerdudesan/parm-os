'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
// Date Book Preferences dialog (form 1800) — permanent regression for
// the 2026-11-24 user report:
//  1. popup lists could not be opened (Alarm Sound / Remind Me /
//     Play Every / Alarm Preset unit): resource-form popup triggers
//     were never linked to their lists (FormPopupType), and the
//     alarm-sound list is custom-drawn from the SndCreateMidiList
//     handle, which needs the stock "System MIDI Sounds" database.
//  2. the Start/End ▲▼ repeaters did nothing: ctlRepeat events were
//     never generated. A quick tap must step exactly once; holding
//     must keep stepping (hardware ground truth from the reference
//     emulator: one tap 8:00 -> 9:00, ~14 steps per 1.7 s hold).
//  3. Start/End showed 0:00: PrefGet/SetAppPreferences collapsed
//     the saved and unsaved preference stores into one key, so the
//     114-byte unsaved struct written at every launch clobbered the
//     26-byte saved dialog struct. They are separate stores now.
// The in-dialog Alarm Preset checkbox toggle (off->on showing the
// number/unit controls without reopening the dialog) still does not
// take effect until the dialog is reopened -- the app decides from
// state outside the trap surface (leading hypothesis: it reads the
// FormType object array from memory, which this HLE keeps zeroed;
// same family as the known Details-checkbox issue, status doc 4-8).
// With the preset already ON in the saved prefs (the user's state),
// the controls are shown at open and the unit popup works -- that
// path IS asserted below.
const fs = require('fs');
const BASE = __dirname + '/../';
const cpu68k = require(BASE + 'cpu68k.js');
const parmos = require(BASE + 'parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require(BASE + 'prcloader.js');
const D = BASE + 'bundleApp/';
const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(BASE + 'bundleApp/Launcher.prc'));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(D + f)))];
const PEN = 0xFF0000;
let fails = 0;
// §4-87: Datebook2 authors its pop-up lists one visible row tall, so
// an item may start scrolled away; scroll with the pop-up's own arrow
// strip until the row shows, then tap it -- the gesture a user makes
// on the real List Manager. Works for full-height lists too (no
// scrolling needed there).
function pickDyn(palm, tap, run, idx) {
  let guard = 0;
  while (palm.dynPopup && (idx < palm.dynPopup.top || idx >= palm.dynPopup.top + palm.dynPopup.vis) && guard++ < 24) {
    const b = palm.dynPopup.box;
    if (idx >= palm.dynPopup.top + palm.dynPopup.vis) tap(b.x + b.w - 6, b.y + b.h - 6);
    else tap(b.x + b.w - 6, b.y + 5);
    run(300000);
  }
  if (!palm.dynPopup) return;
  const b = palm.dynPopup.box;
  tap(b.x + 10, b.y + 1 + (idx - palm.dynPopup.top) * 11 + 5);
  run(600000);
}
function check(name, cond, extra) {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function makeWorld(seed) {
  const cpu = new cpu68k.CPU68K();
  const palm = new parmos.PalmOS(cpu);
  // §4-36: virtual clock advancing with executed steps at the CPU's
  // native tick rate (~10 ms per 16384 steps: 4 cycles/step, 100
  // ticks/s), so the timed waits' tick bonuses track the cycle clock
  // instead of swamping it (a faster clock made ctlRepeat fire
  // dozens of times per tap). The EvtGetEvent rate limit (ON by
  // default) and the timed waits read this clock through
  // palm.nowFn, so they resolve in virtual time inside this
  // suite's step budgets; on the real clock a budget is consumed
  // by wait polls before a single 1/60 s interval elapses,
  // starving the app of event-loop iterations.
  if (seed) palm.importDataDbs(seed);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes, installedApps: installed });
  const run = virtualRun(cpu, palm, { base: 0 });
  const setPen = (x, y, down) => { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  const tap = (x, y, s) => { setPen(x, y, true); run(s || 300000); setPen(x, y, false); run(s || 300000); };
  const tapObj = (id) => {
    const o = palm.activeForm.objects.find(q => q.id === id);
    tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1)); run(400000);
  };
  const openPrefs = () => {
    palm.pressMenuButton(); run(400000);
    const ui = palm.menuUI;
    if (ui.open !== 2) { const t = ui.titleXs[2]; tap(t.x + (t.w >> 1), 5, 200000); run(400000); }
    const pull = palm.menuUI.pull;
    tap(pull.x + 12, pull.y + 1 + 1 * 11 + 5, 200000); run(1500000);
    return palm.activeForm && palm.activeForm.id === 1800;
  };
  const dlgPrefs = () => {
    const snap = palm.exportDataDbs();
    for (const k of Object.keys(snap.prefs || {})) {
      const bytes = Buffer.from(snap.prefs[k].data, 'base64');
      if (bytes.length === 26) return bytes;
    }
    return null;
  };
  const ink = (x0, y0, x1, y1) => {
    let n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (palm._getPx(palm._screenTarget(), x, y)) n++;
    return n;
  };
  return { cpu, palm, run, setPen, tap, tapObj, openPrefs, dlgPrefs, ink };
}

// ---------- part 1: fresh install ----------
{
  const W = makeWorld(null);
  const { palm, run, setPen, tap, tapObj, openPrefs, dlgPrefs, ink } = W;
  run(5000000);
  check('prefs open #1', openPrefs());
  tapObj(1814); run(800000); // OK
  let b = dlgPrefs();
  check('default start hour is 8', !!b && b[1] === 8, b && b[1]);
  check('default end hour is 18', !!b && b[3] === 18, b && b[3]);
  // saved (26B, dialog) and unsaved (114B, launch) stores coexist
  const keys = [...palm.appPrefs.keys()].filter(k => k.startsWith('1684108389/0'));
  check('saved and unsaved prefs stores coexist',
    keys.some(k => k.endsWith('/s')) && keys.some(k => k.endsWith('/u')), keys.join(','));
  const defBytes = b && Buffer.from(b);

  check('prefs open #2', openPrefs());
  const form = palm.activeForm;
  const trig = (id) => form.objects.find(o => o.id === id);
  // Alarm Sound: custom-drawn popup fed by SndCreateMidiList
  tap(105, 90); run(600000);
  check('alarm sound popup opens', !!palm.dynPopup && palm.dynPopup.listObj.id === 1818,
    palm.dynPopup && palm.dynPopup.listObj.id);
  check('alarm sound rows are drawn (custom draw function)', ink(95, 88, 155, 160) > 200, ink(95, 88, 155, 160));
  if (palm.dynPopup) {
    pickDyn(palm, tap, run, 2); // Bird
    check('alarm sound popup closes after pick', !palm.dynPopup);
  }
  // Remind Me: plain popup list
  tapObj(1819); run(600000);
  check('remind popup opens', !!palm.dynPopup && palm.dynPopup.listObj.id === 1820,
    palm.dynPopup && palm.dynPopup.listObj.id);
  if (palm.dynPopup) {
    pickDyn(palm, tap, run, 3); // 5 Times
    check('remind trigger follows pick', trig(1819).text === '5 Times', JSON.stringify(trig(1819).text));
  }
  // Play Every: plain popup list
  tapObj(1821); run(600000);
  check('play every popup opens', !!palm.dynPopup && palm.dynPopup.listObj.id === 1822,
    palm.dynPopup && palm.dynPopup.listObj.id);
  if (palm.dynPopup) {
    pickDyn(palm, tap, run, 2); // 10 minutes
    check('play every trigger follows pick', trig(1821).text === '10 minutes', JSON.stringify(trig(1821).text));
  }
  // Repeater: one quick tap = exactly one step
  tap(148, 23); run(400000); // ▲ Start
  tapObj(1814); run(800000); // OK
  b = dlgPrefs();
  check('quick ▲ tap steps start 8 -> 9', !!b && b[1] === 9, b && b[1]);
  check('sound pick persisted (byte 21 changed)', !!b && !!defBytes && b[21] !== defBytes[21],
    defBytes && (defBytes[21] + '->' + b[21]));

  // Hold ▲: multiple steps (app pushes End along once Start passes it)
  check('prefs open #3', openPrefs());
  setPen(148, 23, true); run(2000000); setPen(148, 23, false); run(400000);
  tapObj(1814); run(800000);
  b = dlgPrefs();
  check('hold ▲ steps start by >= 4', !!b && b[1] >= 13, b && b[1]);
  check('end stays >= 18 during start hold', !!b && b[3] >= 18, b && b[3]);

  // Hold ▼ End: multiple steps down
  check('prefs open #4', openPrefs());
  const endBefore = dlgPrefs()[3];
  setPen(148, 50, true); run(2000000); setPen(148, 50, false); run(400000);
  tapObj(1814); run(800000);
  b = dlgPrefs();
  check('hold ▼ steps end by >= 4', !!b && b[3] <= endBefore - 4, endBefore + '->' + (b && b[3]));

  // Quick ▼: exactly one step back
  check('prefs open #5', openPrefs());
  const startBefore = dlgPrefs()[1];
  tap(148, 31); run(400000); // ▼ Start
  tapObj(1814); run(800000);
  b = dlgPrefs();
  check('quick ▼ tap steps start by exactly 1', !!b && b[1] === startBefore - 1,
    startBefore + '->' + (b && b[1]));
}

// ---------- part 2: Alarm Preset already ON in the saved prefs ----------
{
  // 26-byte dialog struct with the preset on (captured shape: start 9,
  // end 18, remind 5, play-every 600 s, sound index stored at byte 21).
  const dlg = Buffer.from('00090012000000010101010000000005025800000000eeee032c', 'hex');
  const seed = {
    v: 1, dbs: [],
    prefs: { '1684108389/0/s': { version: 4, data: dlg.toString('base64') } },
  };
  const W = makeWorld(seed);
  const { palm, run, tap, openPrefs } = W;
  run(5000000);
  check('prefs open (preset on)', openPrefs());
  const form = palm.activeForm;
  const cb = form.objects.find(o => o.id === 1809);
  const unit = form.objects.find(o => o.id === 1812);
  check('preset checkbox starts on', (cb.value !== undefined ? cb.value : (cb.attr & 0x1000) ? 1 : 0) === 1);
  check('unit trigger usable and labelled Minutes', !!(unit.attr & 0x8000) && unit.text === 'Minutes',
    'attr 0x' + unit.attr.toString(16) + ' text ' + JSON.stringify(unit.text));
  tap(unit.bounds.x + (unit.bounds.w >> 1), unit.bounds.y + (unit.bounds.h >> 1)); run(600000);
  check('preset unit popup opens', !!palm.dynPopup && palm.dynPopup.listObj.id === 1813,
    palm.dynPopup && palm.dynPopup.listObj.id);
  if (palm.dynPopup) {
    pickDyn(palm, tap, run, 2); // Days
    check('unit trigger follows pick', unit.text === 'Days', JSON.stringify(unit.text));
  }
}

// ---------- part 3: returning user -- settings must survive relaunch ----------
// Regression for the 2026-11-24 17:44 report "datebook settings are
// not saved". Once an unsaved struct exists (every launch after the
// first), Date Book's launch sequence reads it back and writes it
// back with PrefSetAppPreferences whose `saved` Boolean byte
// (stack+14) is 0 but whose padding byte (stack+15) holds garbage
// (measured 0x0E). The old prefKey OR-ed the padding byte in, so the
// write-back landed in the SAVED store and destroyed the 26-byte
// dialog struct on every relaunch. Fresh-install flows (part 1)
// never hit it: with no unsaved struct yet, the launch writes take
// a clean (0, 0) path.
{
  const DATE = '1684108389/0';
  // Authentic 114-byte unsaved struct, captured from a fresh launch.
  const cap = makeWorld(null);
  cap.run(5000000);
  const uRec = cap.palm.appPrefs.get(DATE + '/u');
  check('capture: unsaved struct exists after fresh launch', !!uRec && uRec.bytes.length === 114);
  const uSeed = { version: uRec.version, data: Buffer.from(uRec.bytes).toString('base64') };
  // Valid 26-byte saved struct with distinctive values (start 10, end 19).
  const dlg = Buffer.from('00090012000000010101010000000005025800000000eeee032c', 'hex');
  dlg[1] = 10; dlg[3] = 19;
  const seed = {
    v: 1, dbs: [],
    prefs: {
      [DATE + '/s']: { version: 4, data: dlg.toString('base64') },
      [DATE + '/u']: uSeed,
    },
  };
  const sRec = (palm) => palm.appPrefs.get(DATE + '/s');
  let W = makeWorld(seed);
  W.run(5000000);
  let s = sRec(W.palm);
  check('relaunch leaves the saved store intact',
    !!s && s.version === 4 && s.bytes.length === 26 && s.bytes[1] === 10 && s.bytes[3] === 19,
    s && ('v' + s.version + ' len' + s.bytes.length + ' b1=' + s.bytes[1] + ' b3=' + s.bytes[3]));
  check('prefs open (returning user)', W.openPrefs());
  W.tap(148, 23); W.run(400000); // ▲ Start once: 10 -> 11 iff the dialog read the saved value
  W.tapObj(1814); W.run(800000); // OK
  s = sRec(W.palm);
  check('dialog read back saved start (10 -> 11)', !!s && s.bytes[1] === 11, s && s.bytes[1]);

  // Page-reload round trip: export -> JSON -> fresh instance -> import.
  const snap = JSON.parse(JSON.stringify(W.palm.exportDataDbs()));
  W = makeWorld(snap);
  W.run(5000000);
  s = sRec(W.palm);
  check('saved settings survive a page reload',
    !!s && s.version === 4 && s.bytes.length === 26 && s.bytes[1] === 11 && s.bytes[3] === 19,
    s && ('v' + s.version + ' len' + s.bytes.length + ' b1=' + s.bytes[1] + ' b3=' + s.bytes[3]));
  check('prefs open (after reload)', W.openPrefs());
  W.tap(148, 23); W.run(400000);
  W.tapObj(1814); W.run(800000);
  s = sRec(W.palm);
  check('post-reload edit steps from the reloaded value (11 -> 12)', !!s && s.bytes[1] === 12, s && s.bytes[1]);
}

// ---------- part 4: the user's already-clobbered saved store self-heals ----------
// His phone's saved store already holds the 114-byte launch struct
// (destroyed by the bug above). One dialog OK must rewrite it as a
// proper 26-byte struct, and it must then persist like part 3.
{
  const DATE = '1684108389/0';
  const cap = makeWorld(null);
  cap.run(5000000);
  const uRec = cap.palm.appPrefs.get(DATE + '/u');
  const uSeed = { version: uRec.version, data: Buffer.from(uRec.bytes).toString('base64') };
  const seed = { v: 1, dbs: [], prefs: { [DATE + '/s']: uSeed, [DATE + '/u']: uSeed } };
  let W = makeWorld(seed);
  W.run(5000000);
  check('prefs open (clobbered saved store)', W.openPrefs());
  W.tap(148, 23); W.run(400000);
  W.tapObj(1814); W.run(800000); // OK rewrites the saved store
  let s = W.palm.appPrefs.get(DATE + '/s');
  check('one OK rewrites the clobbered saved store as 26B v4',
    !!s && s.version === 4 && s.bytes.length === 26,
    s && ('v' + s.version + ' len' + s.bytes.length));
  const healed = s && s.bytes[1];
  const snap = JSON.parse(JSON.stringify(W.palm.exportDataDbs()));
  W = makeWorld(snap);
  W.run(5000000);
  s = W.palm.appPrefs.get(DATE + '/s');
  check('healed saved store survives the next relaunch',
    !!s && s.version === 4 && s.bytes.length === 26 && s.bytes[1] === healed,
    s && ('v' + s.version + ' len' + s.bytes.length + ' b1=' + s.bytes[1]));
}

console.log(fails ? ('FAILURES: ' + fails) : 'DATEBOOK-PREFS ALL PASS');
process.exit(fails ? 1 : 0);
