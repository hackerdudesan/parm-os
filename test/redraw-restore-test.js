'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
/*
 * ToDo 31 (scoped repaints) + ToDo 34 (overlay save/restore):
 * pin that OS operations which change ONE thing on a form must not
 * erase what the app painted itself, and that closing an overlay
 * restores the covered pixels verbatim instead of redrawing the
 * form.
 *
 * Before this fix, these traps repainted the WHOLE form
 * (_drawForm), which repaints only the OS-managed objects:
 *   FrmSetTitle / FrmCopyTitle, FrmSetLabel / FrmCopyLabel,
 *   CtlSetGraphics, LstSetListChoices, FrmShowObject,
 *   CategoryCreateList, CategorySelect (on completion) -- and
 *   _closeDynPopup repainted the whole form to uncover the popup
 *   list. (CtlSetLabel / CategorySetTriggerLabel /
 *   FrmSetCategoryLabel / LstDrawList / LstSetSelection were
 *   already scoped in §4-98; FrmAlert, LstPopupList, the menu and
 *   the modal dialogs already saved/restored the covered bits.)
 *
 * The probe app (testapp/redrawtest.asm, creator RDTS) is a
 * classic own-loop app. After drawing form 1000 it paints four
 * WinDrawChars markers where no legitimate single-object repaint
 * may reach:
 *   MA (8,90)   open space -- destroyed by ANY whole-form redraw
 *   MB (60,72)  under the FrmAlert box (ToDo 573: the alert is
 *               the bottom-anchored modal form (2,58,156,100)
 *               for this 5-line message)
 *   MC (114,130) under the dynamic popup box (110,124,46,24)
 *   MD (8,40)   over list row 0, under the LstPopupList box
 *               (4,36,100,35)
 * The harness snapshots each marker rectangle after boot and
 * re-compares after every scenario.
 *
 * Scenarios: dynamic popup open/select (dyn restore), FrmAlert
 * (already save/restore; pin), LstPopupList (already save/restore;
 * pin), the OPS button's label/title-class trap sequence, and
 * CategorySelect choosing "All" (trigger-only repaint).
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

// ---------- real-format resource builders (modeled on event-delivery-test) ----------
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
function gfxControlObj(id, x, y, w, h, attr, style, bmp, selBmp) {
  const e = enc(); e.w16(id); e.w16(x); e.w16(y); e.w16(w); e.w16(h); e.w16(bmp); e.w16(selBmp);
  e.w16(attr); e.u8(style); e.u8(0); e.u8(0); e.u8(0); e.cstr(''); return e.bytes();
}
function labelObj(id, x, y, attr, font, text) {
  const e = enc(); e.w16(id); e.w16(x); e.w16(y); e.w16(attr); e.u8(font); e.zeros(5); e.cstr(text); return e.bytes();
}
function listObj(id, x, y, w, attr, items) {
  const e = enc(); e.w16(id); e.w16(x); e.w16(y); e.w16(w); e.w16(items.length * 11);
  e.w16(attr); e.w16(0); e.w16(0); e.w16(items.length); e.zeros(4); e.u8(0); e.zeros(9);
  e.zeros(4 * items.length); for (const s of items) e.cstr(s); return e.bytes();
}
function linkObj(ctl, lst) { const e = enc(); e.w16(ctl); e.w16(lst); return e.bytes(); }
function formRes(formId, bx, by, bw, bh, defBtn, objs) {
  const head = 68, dir = objs.length * 6;
  let off = head + dir;
  const offsets = objs.map(([, data]) => { const o = off; off += data.length; return o; });
  const e = enc();
  e.zeros(10); e.w16(bx); e.w16(by); e.w16(bw); e.w16(bh); e.zeros(22);
  e.w16(formId); e.zeros(14); e.w16(defBtn); e.zeros(4); e.w16(objs.length); e.zeros(4);
  objs.forEach(([type], i) => { e.u8(type); e.u8(0); e.w32(offsets[i]); });
  for (const [, data] of objs) for (const byte of data) e.u8(byte);
  return e.bytes();
}
function taltRes(type, numButtons, defBtn, title, message, buttons) {
  const e = enc();
  e.w16(type); e.w16(0); e.w16(numButtons); e.w16(defBtn);
  e.cstr(title); e.cstr(message);
  for (const b of buttons) e.cstr(b);
  return e.bytes();
}

// Object indices: 0 title, 1 label 1010, 2 list 1007, 3 trigger
// 1005, 4 list 1006, 5 link, 6 OPS, 7 ALERT, 8 POP, 9 gfx 1009,
// 10 TGT 1011, 11 selector trigger 1012, 12 CAT 1013.
const form1000 = formRes(1000, 0, 0, 160, 160, 0, [
  [9, titleObj('REDRAW', 160)],
  [8, labelObj(1010, 4, 20, 0x8000, 0, 'LBL')],
  [2, listObj(1007, 4, 36, 100, 0x8000, ['Alpha', 'Beta', 'Gamma'])],
  [1, controlObj(1005, 110, 146, 46, 12, 0xC800, 3, 'One')],
  [2, listObj(1006, 110, 124, 46, 0, ['One', 'Two'])],
  [10, linkObj(1005, 1006)],
  [1, controlObj(1001, 4, 146, 36, 12, 0xC900, 0, 'OPS')],
  [1, controlObj(1002, 44, 146, 40, 12, 0xC900, 0, 'ALERT')],
  [1, controlObj(1003, 86, 146, 22, 12, 0xC900, 0, 'POP')],
  [1, gfxControlObj(1009, 140, 20, 16, 14, 0xC940, 0, 2000, 2001)],
  [1, controlObj(1011, 112, 20, 26, 12, 0xC900, 0, 'TGT')],
  [1, controlObj(1012, 56, 20, 52, 12, 0xC800, 4, 'Unfiled')],
  [1, controlObj(1013, 4, 130, 36, 12, 0xC900, 0, 'CAT')],
]);

const src = fs.readFileSync(path.join(BASE, 'testapp', 'redrawtest.asm'), 'utf8');
const { bytes: assembled } = assembleWithSymbols(src);
const code = assembled.slice(APP_BASE);
const prc = wrapPrc('Redraw', 'RDTS', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: code },
  { type: 'tFRM', id: 1000, data: form1000 },
  { type: 'Talt', id: 1000, data: taltRes(0, 1, 0, 'T',
    'This alert message is long enough to cover the marker painted underneath it on the form.', ['OK']) },
]);

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
let vnow = 0;
palm.nowFn = () => vnow;
launchApp(cpu, palm, prc, {});

const PEN = 0xFF0000, BTN = 0xFF0006;
function run(n) { let i = 0; while (i < n && !cpu.halted && !palm.appExited && !cpu.error) { cpu.step(); i++; if ((i & 16383) === 0) vnow += 10; } }
function setPen(down, x, y) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y) { setPen(true, x, y); run(600000); setPen(false, x, y); run(600000); }
function runUntil(fn, tries) { for (let i = 0; i < (tries || 12); i++) { if (fn()) return true; run(600000); } return fn(); }

// Marker rectangles (x, y, w, h) around each WinDrawChars marker.
const MA = [6, 88, 22, 15], MB = [58, 70, 22, 15], MC = [112, 128, 22, 15], MD = [6, 38, 22, 15];
function snap(r) {
  const t = palm._screenTarget(), out = [];
  for (let j = 0; j < r[3]; j++) for (let i = 0; i < r[2]; i++) out.push(palm._getVal(t, r[0] + i, r[1] + j));
  return out;
}
function sameRect(name, before, r) {
  const now = snap(r);
  check(name, now.length === before.length && now.every((v, i) => v === before[i]));
}
function inkOf(a) { return a.reduce((n, v) => n + (v !== 0 ? 1 : 0), 0); }
function obj(id) { return palm.activeForm && palm.activeForm.objects.find(o => o.id === id); }

// ---- boot: form drawn, markers painted over it ----
run(2000000);
check('boot: form 1000 active and drawn', !!palm.activeForm && palm.activeForm.id === 1000 && palm.activeForm.drawn);
check('boot: category db opened by the app', cpu.r32(0x52044) !== 0, 'ref=0x' + cpu.r32(0x52044).toString(16));
const sMA = snap(MA), sMB = snap(MB), sMC = snap(MC), sMD = snap(MD);
check('boot: marker MA painted', inkOf(sMA) > 8, 'ink=' + inkOf(sMA));
check('boot: marker MB painted', inkOf(sMB) > 8, 'ink=' + inkOf(sMB));
check('boot: marker MC painted', inkOf(sMC) > 8, 'ink=' + inkOf(sMC));
check('boot: marker MD painted', inkOf(sMD) > 8, 'ink=' + inkOf(sMD));

// ---- dynamic popup: open via the trigger, choose "Two" ----
tap(133, 152);
check('dyn popup: opened on trigger tap', !!palm.dynPopup);
tap(120, 141); // "Two" row of the popup box (110,124,46,24)
check('dyn popup: closed after selection', !palm.dynPopup);
check('dyn popup: list 1006 selection is 1', !!obj(1006) && obj(1006).selection === 1);
sameRect('dyn popup: marker MC (under the box) restored verbatim', sMC, MC);
sameRect('dyn popup: marker MA untouched', sMA, MA);

// ---- FrmAlert: marker under the alert box survives ----
tap(64, 152); // ALERT button
check('alert: FrmAlert is up', runUntil(() => !!palm.alert));
if (palm.alert) {
  const b = palm.alert.box;
  check('alert: box covers the MB marker', MB[0] >= b.x && MB[1] >= b.y && MB[0] + MB[2] <= b.x + b.w && MB[1] + MB[3] <= b.y + b.h,
    'box=' + JSON.stringify(b));
  const btn = palm.alert.buttons[0];
  tap(btn.x + (btn.w >> 1), btn.y + (btn.h >> 1));
}
check('alert: dismissed', runUntil(() => !palm.alert));
sameRect('alert: marker MB (under the box) restored verbatim', sMB, MB);
sameRect('alert: marker MA untouched', sMA, MA);

// ---- LstPopupList: marker under the popup box survives ----
tap(97, 152); // POP button -> the app calls LstPopupList(list 1007)
check('poplist: modal popup is up', runUntil(() => !!palm.popList));
tap(20, 53); // "Beta" row of the box (4,36,100,35)
check('poplist: dismissed after selection', runUntil(() => !palm.popList));
check('poplist: list 1007 selection is 1', !!obj(1007) && obj(1007).selection === 1);
sameRect('poplist: marker MD (under the box) restored verbatim', sMD, MD);
sameRect('poplist: marker MA untouched', sMA, MA);

// ---- OPS: the label/title-class trap sequence ----
tap(22, 152); // OPS button
run(600000);
check('ops: CtlSetLabel set trigger text to "Two"', !!obj(1005) && obj(1005).text === 'Two', obj(1005) && obj(1005).text);
check('ops: title is "TITLE2" after FrmSetTitle + FrmCopyTitle',
  !!palm.activeForm && palm.activeForm.titleText === 'TITLE2' &&
  palm.activeForm.objects.find(o => o.type === 9).text === 'TITLE2');
check('ops: label is "LBL2" after FrmSetLabel + FrmCopyLabel', !!obj(1010) && obj(1010).text === 'LBL2', obj(1010) && obj(1010).text);
check('ops: CtlSetGraphics recorded the bitmap IDs', !!obj(1009) && obj(1009).bitmapID === 2000 && obj(1009).selBitmapID === 2001);
check('ops: LstSetListChoices replaced the items',
  !!obj(1007) && JSON.stringify(obj(1007).items) === JSON.stringify(['Red', 'Green', 'Blue']),
  obj(1007) && JSON.stringify(obj(1007).items));
check('ops: TGT button shown again (FrmShowObject)', !!obj(1011) && !obj(1011).hidden);
sameRect('ops: marker MA survives the label/title sequence', sMA, MA);
sameRect('ops: marker MB survives the label/title sequence', sMB, MB);
sameRect('ops: marker MC survives the label/title sequence', sMC, MC);

// ---- CategorySelect: choose "All"; only the trigger repaints ----
tap(22, 136); // CAT button -> the app calls CategorySelect
check('catselect: category popup is up', runUntil(() => !!palm.popList && palm.popList.owner === 'cat'));
tap(20, 42); // "All" row of the box (4,36,100,13)
check('catselect: dismissed after selection', runUntil(() => !palm.popList));
check('catselect: category word became 0xFF (All)', cpu.r16(0x52090) === 0xFF, 'cat=0x' + cpu.r16(0x52090).toString(16));
check('catselect: trigger label is "All"', !!obj(1012) && obj(1012).text === '\x82\xb7\x82\xd7\x82\xc4', obj(1012) && obj(1012).text);
sameRect('catselect: marker MA survives completion', sMA, MA);
sameRect('catselect: marker MB survives completion', sMB, MB);

// ---- HOME: clean exit ----
cpu.mem[BTN] = 1; run(600000); cpu.mem[BTN] = 0;
check('HOME: app exited', palm.appExited === true);
check('no unimplemented traps hit', palm.trapLog.length === 0,
  palm.trapLog.map(t => trapName(t.trap)).join(','));
check('error log empty', palm.errorLog.length === 0, JSON.stringify(palm.errorLog.slice(0, 3)));
check('no cpu error', !cpu.error, cpu.error || '');

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
