'use strict';
// PARM OS FontSelect regression test (2026-11-23):
// FontSelect (sysTrapFontSelect 0xA320, FontID FontSelect(FontID)) was
// unimplemented -- Memo Pad's Options > Font... logged trap_A320 and
// returned 0, so the field font could never change. The dialog now
// runs on the shared modal machinery, mirroring the real System form
// (tFRM 11900 "Select Font", bounds (2,97,156,61)): a bold "Font:"
// label, push buttons labelled "A" in the font each selects, and
// OK/Cancel. Per the SDK API Reference the resource dialog offers
// exactly stdFont (0), boldFont (1) and largeBoldFont (7); Parm adds
// largeFont (2) as a fourth button at the user's request (ToDo 99,
// 2026-12-05), in FontID order, so the buttons now sit at std x=57,
// bold x=72, large x=87, largeBold x=102. OK returns the selection;
// Cancel returns the font passed in. Memo's call site passes the
// current font in the HIGH byte of its stack slot (measured).
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const { saveFbPng } = require('./dump-png.js');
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
// Record the font used for each string drawn inside the edit field
// (font objects carry no name; identify them by their offsets table).
const { PARM_FONTS } = require('../parmfont.js');
function fontName(f) { if (!f) return '(cur)'; for (const k in PARM_FONTS) if (PARM_FONTS[k].offsets === f.offsets) return k; return '?'; }
let drawnFonts = null;
const origDrawText = palm._drawText.bind(palm);
palm._drawText = (x, y, s, inv, f) => { if (drawnFonts && s && x === 0 && y >= 16 && y < 137) drawnFonts.push(fontName(f)); return origDrawText(x, y, s, inv, f); };
const origDrawTextInk = palm._drawTextInk.bind(palm); // ToDo 480: fields draw ink over underlines
palm._drawTextInk = (x, y, s, f) => { if (drawnFonts && s && x === 0 && y >= 16 && y < 137) drawnFonts.push(fontName(f)); return origDrawTextInk(x, y, s, f); };
function fieldFontNames(form) { drawnFonts = []; palm._drawForm(form); const r = drawnFonts.slice(); drawnFonts = null; return r; }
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
// Dialog geometry (absolute, from System tFRM 11900 + form origin (2,97)).
const A_STD = [64, 124], A_BOLD = [79, 124], A_LARGE = [94, 124], A_LARGEBOLD = [109, 124];
const BTN_OK = [25, 147], BTN_CANCEL = [68, 147];

run(20000000);
check('boots to the memo list (form 1000)', palm.activeForm && palm.activeForm.id === 1000);
const nw = ctlByText(palm.activeForm, 'New');
tap(nw.bounds.x + 11, nw.bounds.y + 6, 400000); run(1000000);
const ef = palm.activeForm;
check('edit form is 1100', !!ef && ef.id === 1100, 'id=' + (ef && ef.id));
const fld = ef && ef.objects.find(o => o.type === 0);
tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000);
for (const ch of 'Hello font') { palm.queueKey(ch.charCodeAt(0)); run(60000); }
run(1000000);
check('memo text typed', fld.fieldText === 'Hello font', JSON.stringify(fld.fieldText));

// --- open the dialog: it suspends with the current font highlighted
check('Options > Font... opens the FontSelect dialog', openFontDialog());
check('CPU suspended while the dialog is up', cpu.suspended === true);
saveFbPng(cpu, __dirname + '/shots/font-select-dialog.png', 2);
// --- choose the large "A" (largeBoldFont 7) and OK
tap(A_LARGEBOLD[0], A_LARGEBOLD[1], 300000); run(500000);
check('working selection is largeBold (7) before OK', !!palm.selFont && palm.selFont.sel === 7,
  palm.selFont ? 'sel=' + palm.selFont.sel : 'dialog gone');
tap(BTN_OK[0], BTN_OK[1], 300000); run(2000000);
check('dialog dismissed after OK', !palm.selFont);
check('field font is now largeBold (7)', fld.font === 7, 'font=' + fld.font);
const names = fieldFontNames(ef);
check('field redraws its text in largeBold', names.length > 0 && names.every(n => n === 'largeBold'), names.join(','));
saveFbPng(cpu, __dirname + '/shots/font-select-large.png', 2);

// --- reopen, pick std, then Cancel: font must stay largeBold
check('dialog reopens', openFontDialog());
tap(A_STD[0], A_STD[1], 300000); run(500000);
check('working selection moved to std (0)', !!palm.selFont && palm.selFont.sel === 0);
tap(BTN_CANCEL[0], BTN_CANCEL[1], 300000); run(2000000);
check('dialog dismissed after Cancel', !palm.selFont);
check('Cancel leaves the field font at largeBold (7)', fld.font === 7, 'font=' + fld.font);

// --- reopen, pick bold, OK: font becomes bold (1)
check('dialog reopens again', openFontDialog());
tap(A_BOLD[0], A_BOLD[1], 300000); run(500000);
tap(BTN_OK[0], BTN_OK[1], 300000); run(2000000);
check('field font is now bold (1)', fld.font === 1, 'font=' + fld.font);
const names2 = fieldFontNames(ef);
check('field redraws its text in bold', names2.length > 0 && names2.every(n => n === 'bold'), names2.join(','));

// --- reopen, pick large (2, the ToDo 99 fourth button), OK
check('dialog reopens for large', openFontDialog());
tap(A_LARGE[0], A_LARGE[1], 300000); run(500000);
check('working selection is large (2) before OK', !!palm.selFont && palm.selFont.sel === 2,
  palm.selFont ? 'sel=' + palm.selFont.sel : 'dialog gone');
tap(BTN_OK[0], BTN_OK[1], 300000); run(2000000);
check('dialog dismissed after OK (large)', !palm.selFont);
check('field font is now large (2)', fld.font === 2, 'font=' + fld.font);
const names3 = fieldFontNames(ef);
check('field redraws its text in large', names3.length > 0 && names3.every(n => n === 'large'), names3.join(','));
saveFbPng(cpu, __dirname + '/shots/font-select-large2.png', 2);

// --- reopen with large current: it must come up highlighted, and
// Cancel after touching std must return large (2) verbatim
check('dialog reopens with large current', openFontDialog());
check('incoming large (2) is the working selection', !!palm.selFont && palm.selFont.sel === 2,
  palm.selFont ? 'sel=' + palm.selFont.sel : 'dialog gone');
tap(A_STD[0], A_STD[1], 300000); run(500000);
tap(BTN_CANCEL[0], BTN_CANCEL[1], 300000); run(2000000);
check('dialog dismissed after Cancel (large)', !palm.selFont);
check('Cancel leaves the field font at large (2)', fld.font === 2, 'font=' + fld.font);

check('zero unimplemented traps in the whole flow', palm.trapLog.length === 0, 'count=' + palm.trapLog.length);
check('no CPU error', !cpu.error, String(cpu.error || ''));
console.log(fails === 0 ? 'FONT-SELECT ALL PASS' : ('FONT-SELECT FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
