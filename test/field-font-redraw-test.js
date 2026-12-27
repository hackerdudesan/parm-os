'use strict';
// PARM OS FldSetFont redraw regression test (2026-11-30, ToDo 54):
// Memo Pad's Options > Font... flow is FontSelect -> FldSetFont ->
// FldGetScrollValues/SclSetScrollBar (trap-traced): the app issues NO
// redraw call of its own, yet on the reference OS the field visibly
// re-renders in the new font -- FldSetFont itself erases and redraws
// a visible field (the same "if the field is visible, it is redrawn"
// contract the SDK states for FldSetBounds). Parm's FldSetFont only
// mutated the font state, so the dialog dismissed back to the saved
// pre-dialog pixels and the font change silently never appeared
// (compare harness memo-font scenario: Parm screen hash identical
// before/after OK, reference ink grows). The existing
// font-select-test pins the STATE (fld.font) and forces its own
// _drawForm to check glyphs, which masked the missing redraw; this
// test pins the actual framebuffer with no forced redraw.
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');
const D = __dirname + '/../bundleApp/';
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'MemoPad.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
const PEN = 0xFF0000;
const run = virtualRun(cpu, palm);
function setPen(down, x, y) { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, steps) { setPen(true, x, y); run(steps || 300000); setPen(false, x, y); run(steps || 300000); }
function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
// Ink + FNV hash over a screen rect, read from the live framebuffer.
function regionStats(r) {
  const t = palm._screenTarget();
  let ink = 0, h = 0x811c9dc5;
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
    const v = palm._getVal(t, x, y) !== 0 ? 1 : 0;
    ink += v; h = Math.imul(h ^ v, 0x01000193) >>> 0;
  }
  return { ink, hash: h.toString(16) };
}
function openFontDialog() {
  palm.pressMenuButton(); run(300000);
  const ui = palm.menuUI;
  if (!ui) return false;
  let pi = -1, ii = -1;
  ui.bar.pulldowns.forEach((p, a) => p.items.forEach((it, b) => { if (it.text.replace(/\x85$/,'') === 'Font') { pi = a; ii = b; } }));
  if (pi < 0) return false;
  const t = ui.titleXs[pi];
  tap(t.x + (t.w >> 1), 5, 300000); run(300000);
  const u2 = palm.menuUI;
  tap(u2.pull.x + 12, u2.pull.y + 1 + ii * 11 + 5, 300000);
  run(1500000);
  return !!palm.selFont;
}
// Dialog geometry (absolute, System tFRM 11900 + form origin (2,97)).
// ToDo 99 (2026-12-05) added largeFont as a fourth button at x=87, so
// largeBold moved from x=87 to x=102 (tap center 94 -> 109).
const A_BOLD = [79, 124], A_LARGEBOLD = [109, 124];
const BTN_OK = [25, 147];

run(20000000);
check('boots to the memo list (form 1000)', palm.activeForm && palm.activeForm.id === 1000);
const nw = ctlByText(palm.activeForm, 'New');
tap(nw.bounds.x + 11, nw.bounds.y + 6, 400000); run(1000000);
const ef = palm.activeForm;
check('edit form is 1100', !!ef && ef.id === 1100, 'id=' + (ef && ef.id));
const fld = ef && ef.objects.find(o => o.type === 0);
tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000);
for (const ch of 'Font test line\nSecond line\nThird 123') { palm.queueKey(ch.charCodeAt(0)); run(60000); }
run(1000000);
check('memo text typed', fld.fieldText === 'Font test line\nSecond line\nThird 123', JSON.stringify(fld.fieldText));
const before = regionStats(fld.bounds);
check('field drawn in std font before the dialog', before.ink > 0, 'ink=' + before.ink);

// --- choose largeBold and OK: the SCREEN must change with no app redraw
check('Options > Font... opens the FontSelect dialog', openFontDialog());
tap(A_LARGEBOLD[0], A_LARGEBOLD[1], 300000); run(500000);
tap(BTN_OK[0], BTN_OK[1], 300000); run(2000000);
check('dialog dismissed after OK', !palm.selFont);
check('field font state is largeBold (7)', fld.font === 7, 'font=' + fld.font);
const large = regionStats(fld.bounds);
check('screen redrawn in largeBold after OK (no forced redraw)', large.hash !== before.hash,
  'hash ' + before.hash + ' -> ' + large.hash);
check('largeBold ink exceeds std ink', large.ink > before.ink, 'ink ' + before.ink + ' -> ' + large.ink);

// --- choose bold and OK: the screen must change again
check('dialog reopens', openFontDialog());
tap(A_BOLD[0], A_BOLD[1], 300000); run(500000);
tap(BTN_OK[0], BTN_OK[1], 300000); run(2000000);
check('field font state is bold (1)', fld.font === 1, 'font=' + fld.font);
const bold = regionStats(fld.bounds);
check('screen redrawn in bold after OK', bold.hash !== large.hash && bold.hash !== before.hash,
  'hash ' + large.hash + ' -> ' + bold.hash);

check('zero unimplemented traps in the whole flow', palm.trapLog.length === 0, 'count=' + palm.trapLog.length);
check('no CPU error', !cpu.error, String(cpu.error || ''));
console.log(fails === 0 ? 'FIELD-FONT-REDRAW ALL PASS' : ('FIELD-FONT-REDRAW FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
