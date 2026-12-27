'use strict';
/*
 * ToDo 137 (§4-206) — drag text selection in a field.
 *
 * User phone report (v186): text in a field cannot be selected.
 * Official basis (Palm OS SDK Reference, Document 3003-002):
 * FldHandleEvent (p.214) handles penDown/keyDown/fldEnter and
 * updates the field visually; FldSetSelection (p.228) sets the
 * selection and highlights it if the field is visible, with
 * start=end cancelling the highlight; FldInsert (p.215) replaces
 * the current selection. Dragging the pen across field text must
 * therefore grow a highlighted selection that FldGetSelection /
 * FldCopy see, and typing or backspace must replace it.
 *
 * Driven on the real Memo Pad edit field.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const D = __dirname + '/../bundleApp/';
const PEN = 0xFF0000;
const FB = 0xF00000;
let fails = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
};

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm._setScreenMode(1, false); // 1bpp pixel checks below
let vnow = 0;
palm.nowFn = () => vnow;
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'MemoPad.prc')),
  { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
const run = (n) => { for (let i = 0; i < n && !cpu.error; i++) { cpu.step(); if ((i & 16383) === 0) vnow += 10; } };
const setPen = (down, x, y) => { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
const tap = (x, y, s) => { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); };
const typeStr = (s) => { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } };
const px = (x, y) => (cpu.mem[FB + y * 20 + (x >> 3)] & (0x80 >> (x & 7))) !== 0;
function drag(x0, y0, x1, y1) {
  setPen(true, x0, y0); run(300000);
  for (let i = 1; i <= 8; i++) {
    setPen(true, Math.round(x0 + (x1 - x0) * i / 8), Math.round(y0 + (y1 - y0) * i / 8));
    run(200000);
  }
  setPen(false, x1, y1); run(400000);
}

run(5000000);
const newCtl = palm.activeForm.objects.find(o => o.type === 1 && (o.text || '') === 'New');
tap(newCtl.bounds.x + (newCtl.bounds.w >> 1), newCtl.bounds.y + (newCtl.bounds.h >> 1), 400000);
run(1000000);
const fld = palm.activeForm.objects.find(o => o.type === 0);
check('memo edit field open', !!fld && palm.activeForm.id === 1100);
tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000);
typeStr('Hello world foo');
run(1000000);
check('text typed', palm._fldText(fld) === 'Hello world foo', palm._fldText(fld));

const y = fld.bounds.y + 5;
const wHello = palm._textWidth('Hello');
const wAll = palm._textWidth('Hello world foo');
// Drag from before "Hello" to just after it.
drag(fld.bounds.x + 1, y, fld.bounds.x + wHello, y);
check('drag selects "Hello" (0..5)', fld.selFirst === 0 && fld.selLast === 5,
  `sel=${fld.selFirst}..${fld.selLast} ins=${fld.insPt}`);
// Highlight: the selected span's background is inverted, so most
// pixels in the span are dark (unselected text is mostly light).
let dark = 0, total = 0;
for (let yy = fld.bounds.y; yy < fld.bounds.y + 11; yy++)
  for (let xx = fld.bounds.x; xx < fld.bounds.x + wHello; xx++) { total++; if (px(xx, yy)) dark++; }
check('selection is highlighted (inverted span)', dark > total / 2, `dark=${dark}/${total}`);

// Reverse drag over "world" (offset 6..11).
const wHelloSp = palm._textWidth('Hello ');
const wHelloWorld = palm._textWidth('Hello world');
drag(fld.bounds.x + wHelloWorld, y, fld.bounds.x + wHelloSp, y);
check('reverse drag selects "world" (6..11)', fld.selFirst === 6 && fld.selLast === 11,
  `sel=${fld.selFirst}..${fld.selLast}`);

// Typing replaces the selection.
typeStr('there');
run(1000000);
check('typing replaces selection', palm._fldText(fld) === 'Hello there foo', palm._fldText(fld));
check('selection collapsed after typing', fld.selFirst === fld.selLast,
  `sel=${fld.selFirst}..${fld.selLast}`);

// Select all by dragging past the end, then backspace deletes it.
drag(fld.bounds.x + 1, y, fld.bounds.x + wAll + 30, y);
check('drag past end selects whole text', fld.selFirst === 0 && fld.selLast === palm._fldText(fld).length,
  `sel=${fld.selFirst}..${fld.selLast} len=${palm._fldText(fld).length}`);
palm.queueKey(0x08); run(400000);
check('backspace deletes selection', palm._fldText(fld) === '', JSON.stringify(palm._fldText(fld)));

// A plain tap leaves no selection.
typeStr('abc');
run(500000);
tap(fld.bounds.x + 2, y, 300000);
check('tap collapses selection', fld.selFirst === fld.selLast, `sel=${fld.selFirst}..${fld.selLast}`);

console.log(fails ? `FAILURES: ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
