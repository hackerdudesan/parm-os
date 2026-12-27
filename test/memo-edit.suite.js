'use strict';
// PARM OS Memo Pad EDIT-form scroll regression test (2026-11-23):
// a memo longer than the edit field's 11 visible lines showed no
// scroll bar and the field never scrolled. Two stacked causes:
//  1. CPU: flagsSub/flagsAdd computed C from the UNMASKED result,
//     so CMP.W with pointer residue in Dn's high word set C
//     spuriously. Memo's EditViewUpdateScrollBar compares
//     textHeight > fieldHeight with an UNSIGNED BLS; the phantom
//     borrow took the "fits" branch and it called
//     SclSetScrollBar(max = 0) forever -- no thumb, no scrolling.
//     (Unit-level pins for this live in cpu-test T7/T8.)
//  2. Field scroll machinery was missing: FldScrollField was an
//     empty stub, FldGetScrollValues always reported scrollPos 0
//     (and a '\n' count instead of the wrapped line count),
//     _fldDraw ignored scrollPos, and FrmDrawForm's field branch
//     bypassed _fldDraw entirely. The manager now keeps a real
//     scroll position: typing scrolls to keep the caret visible,
//     FldScrollField/FldSetScrollPosition move the window, and all
//     field drawing goes through _fldDraw.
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
function tapCtl(o, steps) { if (o) tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), steps); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch === '\n' ? 0x0A : ch.charCodeAt(0)); run(60000); } }
// Strings the field draws inside its rect, top to bottom.
let drawn = null;
const origDrawText = palm._drawText.bind(palm);
palm._drawText = (x, y, s, inv, f) => { if (drawn && s && x === 0 && y >= 16 && y < 137) drawn.push(s); return origDrawText(x, y, s, inv, f); };
const origDrawTextInk = palm._drawTextInk.bind(palm); // ToDo 480
palm._drawTextInk = (x, y, s, f) => { if (drawn && s && x === 0 && y >= 16 && y < 137) drawn.push(s); return origDrawTextInk(x, y, s, f); };
function drawnFieldLines(form) { drawn = []; palm._drawForm(form); const r = drawn.slice(); drawn = null; return r; }
function dragThumb(bar, toY, steps) {
  const t = palm._sclThumb(bar); if (!t) return;
  const fromY = t.ty + (t.th >> 1);
  setPen(true, 156, fromY); run(300000);
  for (let i = 1; i <= steps; i++) { setPen(true, 156, Math.round(fromY + (toY - fromY) * i / steps)); run(150000); }
  setPen(false, 156, toY); run(2000000);
}

run(20000000);
check('boots to the memo list (form 1000)', palm.activeForm && palm.activeForm.id === 1000);
// --- new memo, 20 lines (field shows 11)
tapCtl(ctlByText(palm.activeForm, 'New'), 400000); run(1000000);
const ef = palm.activeForm;
check('edit form is 1100', !!ef && ef.id === 1100, 'id=' + (ef && ef.id));
const fld = ef && ef.objects.find(o => o.type === 0);
const bar = ef && ef.objects.find(o => o.type === 13);
check('edit field and scroll bar exist', !!fld && !!bar);
if (fld) tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000);
let text = '';
for (let i = 1; i <= 20; i++) text += 'Line ' + String(i).padStart(2, '0') + (i < 20 ? '\n' : '');
typeStr(text);
run(2000000);
// --- bug 1: the bar must offer scrolling (max = 20 - 11 = 9)
check('scroll bar max is 9 (textHeight 20 - fieldHeight 11)', !!bar && bar.sclMax === 9 && bar.sclPage === 10,
  bar ? `max=${bar.sclMax} page=${bar.sclPage}` : 'no bar');
const thumb = bar && palm._sclThumb(bar);
check('scroll bar thumb is drawn (partial height)', !!thumb && thumb.th < bar.bounds.h, thumb ? 'th=' + thumb.th + '/' + bar.bounds.h : 'no thumb');
// --- bug 2a: typing past the bottom scrolls the field to the caret
check('field scrolled to keep the caret visible (scrollPos 9)', !!fld && fld.scrollPos === 9, 'scrollPos=' + (fld && fld.scrollPos));
check('scroll bar value follows the field (value 9)', !!bar && bar.sclValue === 9, 'val=' + (bar && bar.sclValue));
const bottomPage = drawnFieldLines(ef);
check('visible lines are Line 10..Line 20', bottomPage.length === 11 && bottomPage[0] === 'Line 10' && bottomPage[10] === 'Line 20',
  'first=' + bottomPage[0] + ' last=' + bottomPage[bottomPage.length - 1] + ' n=' + bottomPage.length);
saveFbPng(cpu, __dirname + '/shots/memo-edit-scroll.png', 2);
// --- bug 2b: dragging the thumb scrolls the field via FldScrollField
dragThumb(bar, 22, 12);
check('thumb drag to the top scrolls the field back (scrollPos 0)', !!fld && fld.scrollPos === 0, 'scrollPos=' + (fld && fld.scrollPos));
const topPage = drawnFieldLines(ef);
check('visible lines are Line 01..Line 11 again', topPage.length === 11 && topPage[0] === 'Line 01' && topPage[10] === 'Line 11',
  'first=' + topPage[0] + ' last=' + topPage[topPage.length - 1]);
saveFbPng(cpu, __dirname + '/shots/memo-edit-top.png', 2);
dragThumb(bar, 130, 12);
check('thumb drag to the bottom scrolls to the end (scrollPos 9)', !!fld && fld.scrollPos === 9, 'scrollPos=' + (fld && fld.scrollPos));
// --- reopening the saved memo: bar set from frmOpen, window at top
tapCtl(ctlByText(palm.activeForm, 'Done'), 400000); run(1500000);
check('back at the list', palm.activeForm && palm.activeForm.id === 1000);
tap(80, 23, 400000); run(1500000); // tap the memo's row
const ef2 = palm.activeForm;
check('memo reopens in the edit form', !!ef2 && ef2.id === 1100, 'id=' + (ef2 && ef2.id));
const fld2 = ef2 && ef2.objects.find(o => o.type === 0);
const bar2 = ef2 && ef2.objects.find(o => o.type === 13);
check('reopened: bar max 9, value 0, field at top', !!bar2 && bar2.sclMax === 9 && bar2.sclValue === 0 && !!fld2 && (fld2.scrollPos || 0) === 0,
  bar2 ? `max=${bar2.sclMax} val=${bar2.sclValue}` : 'no bar');
const reopenPage = drawnFieldLines(ef2);
check('reopened: visible lines are Line 01..Line 11', reopenPage.length === 11 && reopenPage[0] === 'Line 01' && reopenPage[10] === 'Line 11',
  'first=' + reopenPage[0] + ' last=' + reopenPage[reopenPage.length - 1]);
check('zero unimplemented traps in the whole flow', palm.trapLog.length === 0, 'count=' + palm.trapLog.length);
check('no CPU error', !cpu.error, String(cpu.error || ''));
console.log(fails === 0 ? 'MEMO-EDIT ALL PASS' : ('MEMO-EDIT FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
