'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/Insider.prc');
/*
 * ToDo 28: Insider (appl/SBIN) — database list blank at launch, blank
 * again on scroll, Open button dead. Two general-path OS bugs, both
 * pinned end-to-end here with the user's own binary and a phone-like
 * database count (48 installed .prc files -> 50 databases; the phone
 * had 55).
 *
 * Bug A — "redraw one control" was implemented as "redraw the whole
 * form". CtlSetLabel ($A114), CategorySetTriggerLabel ($A108) and
 * FrmSetCategoryLabel ($A18F) all called _drawForm after changing a
 * label. _drawForm erases the entire form area and repaints only
 * OS-managed objects, so anything the app painted itself is wiped.
 * Insider draws its database rows with WinDrawChars and THEN refreshes
 * its three popup-trigger labels with CtlSetLabel — at launch the
 * first CtlSetLabel erased the rows it had just drawn (symptom 1:
 * empty list under the default "0..N" sort). After a sort change the
 * app sets the labels BEFORE redrawing, so the rows survived
 * (symptom 2: list appears under "A..Z") — the difference is call
 * order, not the sort itself. On every scroll repeat the app redraws
 * the rows and calls CtlSetLabel again (symptom 3: list blanks).
 * The same class sat in LstDrawList ($A1B1), which also repainted the
 * whole form instead of just the list. All four now repaint only the
 * object they changed (erase old+new bounds, redraw that object).
 * LstScrollList / LstMakeItemVisible already redrew list-locally and
 * are unchanged; so are FrmCopyTitle / CtlSetGraphics /
 * CategoryCreateList, which share the pattern but were left for a
 * separate pass.
 *
 * Bug B — ctl events were dropped for apps without a form handler.
 * Insider never calls FrmSetEventHandler; it switches on events in
 * its own loop after FrmHandleEvent (the classic style). Parm
 * delivered ctlEnter/ctlSelect/ctlExit ONLY synchronously into a
 * registered handler, so with no handler the events vanished — the
 * plain Open button (style 0) did nothing (symptom 4). List events
 * were already queued (lstEnter/lstSelect/popSelect), which is why
 * the popup triggers, lists and the repeater buttons worked. Now,
 * when a form has no handler, ctlEnter/ctlSelect/ctlExit are queued
 * like the list events (popup/selector triggers, style 3, excluded:
 * their penUp popup fallback already yields the hardware net effect,
 * a popSelect). Handler-registered delivery is byte-for-byte the old
 * path.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS, trapName } = require(path.join(BASE, 'parmos.js'));
const { virtualRun } = require('./vclock.js');
const { launchApp, parsePrc } = require(path.join(BASE, 'prcloader.js'));
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const T = path.join(BASE, 'testapp');
const D = path.join(T, '../bundleApp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(D, 'System.prc')));
// Phone-like install set: every .prc in testapp/ + testapp/real/ + bundleApp/,
// deduped by name|type|creator, Insider itself excluded (it is the
// launched app; the launcher copy would double-count).
const seen = new Set();
const installed = [];
for (const dir of [T, path.join(T, 'real'), D]) {
  for (const f of fs.readdirSync(dir).sort()) {
    if (!/\.prc$/i.test(f) || f === 'Insider.prc') continue;
    const bytes = new Uint8Array(fs.readFileSync(path.join(dir, f)));
    let prc; try { prc = parsePrc(bytes); } catch (e) { continue; }
    const key = prc.name + '|' + prc.type + '|' + prc.creator;
    if (seen.has(key)) continue;
    seen.add(key); installed.push(bytes);
  }
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(T, 'Insider.prc'))),
  { systemBytes, installedApps: installed });

const PEN = 0xFF0000;
const run = virtualRun(cpu, palm, { base: 0 });
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(x, y, true); run(s || 800000); setPen(x, y, false); run(s || 800000); }
// The database rows live in the band y 28..145 (drawn at y=26+10k).
function bandInk() { const t = palm._screenTarget(); let px = 0; for (let y = 28; y < 145; y++) for (let x = 0; x < 160; x++) if (palm._getVal(t, x, y) !== 0) px++; return px; }
function bandHash() { const t = palm._screenTarget(); let h = 0; for (let y = 28; y < 145; y++) for (let x = 0; x < 160; x++) { h = ((h * 31) + palm._getVal(t, x, y)) >>> 0; } return h; }
function unimplSeen() { return palm.trapLog.map(t => trapName(t.trap)); }

// ---- launch: dismiss the startup dialog (form 1300, OK at (130,1)) --
run(30000000);
tap(142, 6);
run(10000000);
check('main form 1000 is active after the startup dialog', palm.activeForm && palm.activeForm.id === 1000,
  palm.activeForm ? 'form ' + palm.activeForm.id : 'none');
check('the OS holds a phone-like database count', palm.databases.length >= 45,
  palm.databases.length + ' databases (' + installed.length + ' prc files installed)');

// ---- symptom 1: rows visible at launch under the default sort ------
check('SYMPTOM 1: database rows are drawn at launch (default sort 0..N)', bandInk() > 1000,
  bandInk() + ' px in the list band');

// ---- symptom 2: switch the sort popup to "A..Z"; rows stay ----------
tap(61, 6, 1500000); // sort popup trigger 1050
check('sort popup opened', !!palm.dynPopup, palm.dynPopup ? 'list ' + palm.dynPopup.listObj.id : 'no dynPopup');
if (palm.dynPopup) {
  const box = palm.dynPopup.box;
  const items = palm.dynPopup.listObj.items || [];
  const idx = items.findIndex(s => s === 'A..Z');
  check('sort popup contains "A..Z"', idx >= 0, JSON.stringify(items));
  if (idx >= 0) tap(box.x + 10, box.y + 1 + idx * 11 + 5, 1500000);
  run(10000000);
}
{
  const f1000 = palm._formById(1000);
  // (form 1000 also carries a zero-bounds stub with id 1050; the live
  // trigger is the one with real bounds)
  const trig = f1000 && f1000.objects.find(o => o.id === 1050 && o.bounds && o.bounds.w > 0);
  check('sort trigger now shows "A..Z"', !!trig && trig.text === 'A..Z', trig ? JSON.stringify(trig.text) : 'no trigger');
}
check('SYMPTOM 2: database rows are drawn after switching to A..Z', bandInk() > 1000,
  bandInk() + ' px in the list band');

// ---- symptom 3: scroll down with the repeater; rows stay + move -----
const beforeScroll = bandHash();
tap(147, 154, 1200000); // down repeater 1011
run(3000000);
check('SYMPTOM 3: database rows survive a scroll-down tap', bandInk() > 1000,
  bandInk() + ' px in the list band');
check('SYMPTOM 3: the visible rows actually scrolled', bandHash() !== beforeScroll,
  'band hash ' + beforeScroll.toString(16) + ' -> ' + bandHash().toString(16));

// ---- symptom 4: select a row, tap Open -> record viewer -------------
tap(60, 31, 1200000); // first row
run(3000000);
tap(143, 6, 1500000); // Open button 1040
run(10000000);
check('SYMPTOM 4: Open transitions to the record viewer (form 1100)', palm.activeForm && palm.activeForm.id === 1100,
  palm.activeForm ? 'form ' + palm.activeForm.id : 'none');
check('the record viewer is the "Insider-Rec" screen', !!palm.activeForm && (palm.activeForm.objects || []).some(o => o.type === 9 && o.text === 'Insider-Rec'),
  palm.activeForm ? 'form ' + palm.activeForm.id : 'none');

// ---- session hygiene -------------------------------------------------
check('app did not halt or exit', !cpu.halted && !palm.appExited && !cpu.error, cpu.error || '');
check('no unimplemented traps in the whole session', unimplSeen().length === 0, unimplSeen().join(','));
check('errorLog stayed empty', !palm.errorLog || palm.errorLog.length === 0,
  palm.errorLog && palm.errorLog.length ? JSON.stringify(palm.errorLog[0]) : '');

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
