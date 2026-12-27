'use strict';
/*
 * ToDo 32 (event-delivery audit) + ToDo 33 (full classic event model):
 * pin the observability of every event class for an app that runs its
 * OWN event loop and never registers a form handler.
 *
 * The audit (parmos.js, before this fix) found these classes were
 * generated only into a registered handler -- or not generated at
 * all -- so a handler-less app (the classic own-loop style, e.g.
 * Insider) could never observe them through EvtGetEvent:
 *   - tblEnter / tblSelect: synchronous handler call only, dropped
 *     for handler-less forms (tblSelect = ToDo 30).
 *   - tblExit: never generated (penUp outside a pressed table only
 *     restored the highlight visuals).
 *   - fldEnter: never generated (the field manager silently took
 *     focus on a penDown in an editable field).
 *   - lstEnter / lstSelect / lstExit: generated (queued) only when
 *     the app called the LstHandleEvent trap itself; FrmHandleEvent
 *     had NO list routing, although on hardware it dispatches a pen
 *     in a list to LstHandleEvent (Companion Table 10.1). An app
 *     relying on the form manager never saw list selections.
 * Everything else was already observable: pen/key raw events,
 * ctlEnter/ctlSelect/ctlExit (queued for handler-less forms since
 * §4-98), ctlRepeat, popSelect, fldChanged, fldHeightChanged,
 * sclEnter/sclRepeat/sclExit, menu, frmLoad/frmOpen/frmClose/
 * frmUpdate, appStop, nilEvent.
 *
 * The fix follows the §4-98 rule: a registered handler keeps the
 * exact old synchronous delivery (no double delivery); a form with
 * no handler gets the event queued for its own loop. List events
 * were already queue-only, so FrmHandleEvent now routes list pens
 * through the same _lstHandleEvent the trap uses.
 *
 * The probe app (testapp/evtlooptest.asm, creator EVLP) is a
 * synthetic own-loop app: EvtGetEvent -> log -> SysHandleEvent ->
 * MenuHandleEvent -> FrmHandleEvent -> own switch (frmLoad inits
 * the form, ctlSelect opens/closes the dialog, unhandled penDown /
 * penUp logged as $F001/$F002). It never calls FrmSetEventHandler.
 * Forms are real-format tFRM resources built below.
 *
 * Scenarios: button tap, table tap (two cells), table press +
 * release outside (tblExit), plain-list select, list press +
 * release outside (lstExit), field tap (fldEnter), typing
 * (fldChanged), scrollbar track tap (sclEnter/sclRepeat/sclExit),
 * popup trigger + choice (popSelect), dialog open/close
 * (frmLoad/frmOpen/frmClose/frmUpdate), empty-area pen reaching
 * the app, HOME (appStop).
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS, trapName } = require(path.join(BASE, 'parmos.js'));
const { launchApp, APP_BASE } = require(path.join(BASE, 'prcloader.js'));
const { assembleWithSymbols } = require(path.join(BASE, 'asm68k.js'));
const { wrapPrc } = require(path.join(BASE, 'testapp', 'make-prc.js'));
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

// ---------- real-format tFRM builders (modeled on make-prc.js) ----------
function enc() {
  const b = [];
  return {
    u8(v) { b.push(v & 0xFF); },
    w16(v) { b.push((v >> 8) & 0xFF, v & 0xFF); },
    w32(v) { b.push((v >>> 24) & 0xFF, (v >>> 16) & 0xFF, (v >>> 8) & 0xFF, v & 0xFF); },
    zeros(n) { for (let i = 0; i < n; i++) b.push(0); },
    cstr(s) { for (let i = 0; i < s.length; i++) b.push(s.charCodeAt(i) & 0xFF); b.push(0); },
    bytes() { if (b.length & 1) b.push(0); return new Uint8Array(b); },
  };
}
function titleObj(text, w) {
  const e = enc(); e.w16(0); e.w16(0); e.w16(w); e.w16(13); e.zeros(4); e.cstr(text); return e.bytes();
}
function controlObj(id, x, y, w, h, attr, style, text) {
  const e = enc(); e.w16(id); e.w16(x); e.w16(y); e.w16(w); e.w16(h); e.w16(0); e.w16(0);
  e.w16(attr); e.u8(style); e.u8(0); e.u8(0); e.u8(0); e.cstr(text); return e.bytes();
}
function tableObj(id, x, y, w, h, widths) {
  const e = enc(); e.w16(id); e.w16(x); e.w16(y); e.w16(w); e.w16(h);
  e.w16(0x4000); e.w16(widths.length); e.w16(2); e.zeros(58); // 74-byte header
  for (const wd of widths) { e.w16(wd); e.w16(0); e.w16(0); e.zeros(12); } // 18 B/col
  e.zeros(12 * 2); // row attrs
  e.zeros(8 * widths.length * 2); // items
  return e.bytes();
}
function fieldObj(id, x, y, w, h) {
  const e = enc(); e.w16(id); e.w16(x); e.w16(y); e.w16(w); e.w16(h); e.w16(0xE000);
  e.zeros(16); e.w16(0); /* maxChars @28 */ e.zeros(8); e.u8(0); /* font @38 */ e.u8(0); e.cstr('');
  return e.bytes();
}
function scrollObj(id, x, y, w, h) {
  const e = enc(); e.w16(x); e.w16(y); e.w16(w); e.w16(h); e.w16(id);
  e.w16(0x8000); e.w16(0); e.w16(0); e.w16(40); e.w16(10); e.zeros(4); return e.bytes(); // attr usable, value/min/max/page (ToDo 550)
}
function listObj(id, x, y, w, attr, items) {
  const e = enc(); e.w16(id); e.w16(x); e.w16(y); e.w16(w); e.w16(items.length * 11);
  e.w16(attr); e.w16(0); e.w16(0); e.w16(items.length); e.zeros(4); e.u8(0); e.zeros(9);
  e.zeros(4 * items.length); for (const s of items) e.cstr(s); return e.bytes();
}
function linkObj(ctl, lst) { const e = enc(); e.w16(ctl); e.w16(lst); return e.bytes(); }
function formRes(formId, bx, by, bw, bh, defBtn, objs) {
  // objs: [type, bytes][]
  const head = 68, dir = objs.length * 6;
  let off = head + dir;
  const offsets = objs.map(([, data]) => { const o = off; off += data.length; return o; });
  const e = enc();
  e.zeros(10); e.w16(bx); e.w16(by); e.w16(bw); e.w16(bh); e.zeros(22); // ..@40
  e.w16(formId); e.zeros(14); e.w16(defBtn); /* @56 */ e.zeros(4); e.w16(objs.length); /* @62 */ e.zeros(4);
  objs.forEach(([type], i) => { e.u8(type); e.u8(0); e.w32(offsets[i]); });
  for (const [, data] of objs) for (const byte of data) e.u8(byte);
  return e.bytes();
}

const form1000 = formRes(1000, 0, 0, 160, 160, 0, [
  [9, titleObj('EVT LOOP', 160)],
  [1, controlObj(1001, 4, 146, 40, 12, 0xC900, 0, 'TAP')],
  [3, tableObj(1002, 4, 16, 100, 22, [50, 50])],
  [0, fieldObj(1003, 4, 104, 120, 22)],
  [13, scrollObj(1004, 150, 16, 7, 60)],
  [1, controlObj(1005, 110, 146, 46, 12, 0xC800, 3, 'One')],
  [2, listObj(1006, 110, 124, 46, 0, ['One', 'Two'])],
  [10, linkObj(1005, 1006)],
  [2, listObj(1007, 4, 44, 100, 0x8000, ['Alpha', 'Beta', 'Gamma'])],
  [1, controlObj(1008, 52, 146, 40, 12, 0xC900, 0, 'DLG')],
]);
const form1100 = formRes(1100, 20, 50, 120, 60, 1101, [
  [9, titleObj('DLG', 120)],
  [1, controlObj(1101, 10, 46, 50, 12, 0xC900, 0, 'CLOSE')],
]);

const src = fs.readFileSync(path.join(BASE, 'testapp', 'evtlooptest.asm'), 'utf8');
const { bytes: assembled } = assembleWithSymbols(src);
const code = assembled.slice(APP_BASE); // .org padding stripped, as in make-prc.js
const prc = wrapPrc('EvtLoop', 'EVLP', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: code },
  { type: 'tFRM', id: 1000, data: form1000 },
  { type: 'tFRM', id: 1100, data: form1100 },
]);

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
let vnow = 0;
palm.nowFn = () => vnow;
launchApp(cpu, palm, prc, {});

const PEN = 0xFF0000, BTN = 0xFF0006;
const LOGN = 0x52100, LOGBUF = 0x52108;
function run(n) { let i = 0; while (i < n && !cpu.halted && !palm.appExited && !cpu.error) { cpu.step(); i++; if ((i & 16383) === 0) vnow += 10; } }
function setPen(down, x, y) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y) { setPen(true, x, y); run(600000); setPen(false, x, y); run(600000); }
function press(x, y) { setPen(true, x, y); run(600000); }
function movePen(x, y) { cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(600000); }
function release(x, y) { setPen(false, x, y); run(600000); }
function log() {
  const n = cpu.r16(LOGN), out = [];
  for (let i = 0; i < n; i++) {
    const a = LOGBUF + 8 * i;
    out.push([cpu.r16(a), cpu.r16(a + 2), cpu.r16(a + 4), cpu.r16(a + 6)]);
  }
  return out;
}
let cursor = 0;
// Assert the entries logged since the previous scenario are exactly
// `types` (eTypes), and return them for data-word spot checks.
function expectSeq(name, types) {
  const all = log();
  const got = all.slice(cursor);
  cursor = all.length;
  const ok = got.length === types.length && got.every((e, i) => e[0] === types[i]);
  check(name, ok, 'got [' + got.map(e => e[0].toString(16)).join(',') + '] want [' + types.map(t => t.toString(16)).join(',') + ']');
  return got;
}

// ---- boot: the app inits and draws form 1000 itself ----
run(2000000);
{
  // Since ToDo 36, activating the form's window also posts a
  // winEnterEvent between frmLoad and frmOpen, as on hardware.
  const got = expectSeq('boot: frmLoad(1000), winEnter, frmOpen(1000) reach the own loop', [23, 5, 24]);
  check('boot: frmLoad/frmOpen carry formID 1000', got.length === 3 && got[0][1] === 1000 && got[2][1] === 1000);
  const f = palm.activeForm;
  check('boot: form 1000 active and drawn, no handler registered', !!f && f.id === 1000 && f.drawn && !f.handler);
}

// ---- plain button: ctlEnter/ctlSelect queued (§4-98, regression pin) ----
{
  tap(24, 152);
  const got = expectSeq('button TAP: penDown, ctlEnter, penUp, ctlSelect', [1, 7, 2, 9]);
  check('button: ctlEnter/ctlSelect carry controlID 1001', got.length === 4 && got[1][1] === 1001 && got[3][1] === 1001);
}

// ---- table taps: tblEnter/tblSelect queued (ToDo 30/33) ----
{
  tap(29, 21);
  const got = expectSeq('table cell (0,0): penDown, tblEnter, penUp, tblSelect', [1, 18, 2, 19]);
  check('table (0,0): events carry tableID 1002, row 0, col 0',
    got.length === 4 && got[1][1] === 1002 && got[3][1] === 1002 && got[3][2] === 0 && got[3][3] === 0);
}
{
  tap(79, 32);
  const got = expectSeq('table cell (1,1): penDown, tblEnter, penUp, tblSelect', [1, 18, 2, 19]);
  check('table (1,1): tblSelect carries row 1, col 1',
    got.length === 4 && got[3][2] === 1 && got[3][3] === 1);
}

// ---- table press, drag out, release outside: tblExit (new event) ----
{
  press(29, 21); movePen(29, 100); release(29, 100);
  const got = expectSeq('table drag-out: penDown, tblEnter, penMove, penUp, tblExit', [1, 18, 3, 2, 31]);
  check('table drag-out: tblExit carries tableID 1002', got.length === 5 && got[4][1] === 1002);
}

// ---- plain list: FrmHandleEvent routing (new) -> lstEnter/lstSelect ----
{
  tap(20, 60);
  const got = expectSeq('list tap item 1: penDown, lstEnter, penUp, lstSelect', [1, 11, 2, 12]);
  check('list: lstEnter/lstSelect carry listID 1007, selection 1',
    got.length === 4 && got[1][1] === 1007 && got[1][2] === 1 && got[3][1] === 1007 && got[3][2] === 1);
  const lst = palm.activeForm.objects.find(o => o.type === 2 && o.id === 1007);
  check('list: selection state is 1', !!lst && lst.selection === 1);
}

// ---- list press on item 0, release outside: lstExit ----
{
  press(20, 49); release(20, 140);
  const got = expectSeq('list press-out: penDown, lstEnter, penUp, lstExit', [1, 11, 2, 13]);
  check('list press-out: lstEnter/lstExit carry selection 0',
    got.length === 4 && got[1][2] === 0 && got[3][2] === 0);
}

// ---- field tap: fldEnter queued (new); the raw penUp stays unhandled ----
{
  tap(20, 110);
  const got = expectSeq('field tap: penDown, fldEnter, penUp, penUp-unhandled marker', [1, 15, 2, 0xF002]);
  check('field: fldEnter carries fieldID 1003', got.length === 4 && got[1][1] === 1003);
}

// ---- typing into the focused field: keyDown then fldChanged ----
{
  palm.queueKey(0x78); run(600000);
  const got = expectSeq('typing: keyDown, fldChanged', [4, 17]);
  check('typing: keyDown chr 0x78, fldChanged fieldID 1003',
    got.length === 2 && got[0][1] === 0x78 && got[1][1] === 1003);
  const fld = palm.activeForm.objects.find(o => o.type === 0 && o.id === 1003);
  check('typing: field text is "x"', !!fld && fld.fieldText === 'x', fld && JSON.stringify(fld.fieldText));
}

// ---- scrollbar track tap: sclEnter, sclRepeat (page +10), sclExit ----
{
  tap(153, 60);
  const got = expectSeq('scrollbar: penDown, sclEnter, sclRepeat, penUp, sclExit', [1, 32, 34, 2, 33]);
  check('scrollbar: sclRepeat newValue is 10 (page size)',
    got.length === 5 && got[2][1] === 1004 && got[2][3] === 10);
}

// ---- popup trigger + choice: popSelect (already queued; pin) ----
{
  tap(120, 152); // trigger: opens the dynamic popup, no ctl events
  tap(120, 141); // "Two" row of the popup list
  const got = expectSeq('popup: penDown, penUp, penDown, penUp, popSelect', [1, 2, 1, 2, 14]);
  check('popup: popSelect carries controlID 1005', got.length === 5 && got[4][1] === 1005);
  const lst = palm.activeForm.objects.find(o => o.type === 2 && o.id === 1006);
  check('popup: list selection is 1 ("Two")', !!lst && lst.selection === 1);
}

// ---- dialog open via the app's own ctlSelect switch ----
{
  tap(72, 152);
  const got = expectSeq('DLG button: penDown, ctlEnter, penUp, ctlSelect, frmLoad(1100), winExit, winEnter, frmOpen(1100)',
    [1, 7, 2, 9, 23, 6, 5, 24]);
  check('DLG: ctlSelect 1008, frmLoad/frmOpen carry 1100',
    got.length === 8 && got[3][1] === 1008 && got[4][1] === 1100 && got[7][1] === 1100);
  check('DLG: dialog form 1100 is active', !!palm.activeForm && palm.activeForm.id === 1100);
}

// ---- dialog close: frmClose, back on form 1000, no frmUpdate ----
// Released OS 3.5 sends no frmUpdateEvent from FrmReturnToForm
// (only debug ROMs did); Parm's old frmUpdate updateCode 0 was
// read by Datebook as its own update code and corrupted the day
// view after a Details date change (ToDo 228 residual).
{
  tap(55, 102);
  const got = expectSeq('CLOSE button: penDown, ctlEnter, penUp, ctlSelect, frmClose(1100)',
    [1, 7, 2, 9, 28]);
  check('CLOSE: ctlSelect 1101, frmClose 1100, no frmUpdate',
    got.length === 5 && got[3][1] === 1101 && got[4][1] === 1100);
  check('CLOSE: form 1000 active again', !!palm.activeForm && palm.activeForm.id === 1000);
}

// ---- empty area: raw pen events fall through to the app ----
{
  tap(130, 70);
  expectSeq('empty area: penDown unhandled marker, penUp unhandled marker', [1, 0xF001, 2, 0xF002]);
}

// ---- HOME: appStop reaches the loop and the app exits cleanly ----
{
  cpu.mem[BTN] = 1; run(600000); cpu.mem[BTN] = 0;
  const got = expectSeq('HOME: appStopEvent', [22]);
  check('HOME: app exited', palm.appExited === true);
}

check('no unimplemented traps hit', palm.trapLog.length === 0,
  palm.trapLog.map(t => trapName(t.trap)).join(','));
check('error log empty', palm.errorLog.length === 0, JSON.stringify(palm.errorLog.slice(0, 3)));
// (cpu.halted is expected here: PilotMain returned into the
// launcher's exit sentinel after appStop -- that IS the clean exit.)
check('no cpu error', !cpu.error, cpu.error || '');

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
