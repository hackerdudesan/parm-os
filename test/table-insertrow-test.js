'use strict';
/*
 * §4-46 (2026-11-27): in To Do, scrolling (and adding a second item)
 * sometimes made the table's left side -- the checkbox and priority
 * number columns -- disappear on some rows. Root cause: Parm OS's
 * TblInsertRow initialized every item of the inserted row to
 * customTableItem (style 1). The ROM To Do inserts a row at 0 when a
 * second record is created (and rotates rows the same way when
 * scrolling) and afterwards re-sets ONLY the text column's style plus
 * the row's data; it never re-sets the checkbox (0) / numeric (4)
 * styles and no frmUpdateEvent follows, so with the reset those
 * cells stayed custom with no draw procedure and never drew again.
 * The real Table Manager's shift behaves like a memory move of the
 * item array: the inserted row inherits the items of the row that
 * occupied the insertion point, and only the row attributes are
 * reset. Datebook's day view prepends rows the same way and relies
 * on the time column's custom style surviving the insert.
 *
 * Pins: (1) after creating a 2nd To Do item, row 0 keeps styles
 * (0,4,6,1,1) and its checkbox/priority cells have pixels;
 * (2) after rocker scrolling down and back up in a 12-item list,
 * every visible row keeps styles (0,4,6,1,1) and left-cell pixels.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const BASE = path.join(__dirname, '..');
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.evtRateLimit = false;
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/ToDo.prc'))),
  { systemBytes: new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/System.prc'))) });
const PEN = 0xFF0000, FB = 0xF00000;
const run = virtualRun(cpu, palm);
function setPen(d, x, y) { cpu.w8(PEN, d ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(60000); } }
function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
function tapCtl(o, s) { tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s); }
function darkIn(x0, y0, x1, y1) { let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (cpu.r8(FB + y * 160 + x) === 255) n++; return n; }
function addItem(text) {
  tapCtl(ctlByText(palm.activeForm, 'New'), 300000); run(500000);
  typeStr(text); run(300000);
  tap(80, 60, 300000); run(600000);
}
function leftCellsOk(label) {
  let bad = [];
  for (let r = 0; r < t.rows.length; r++) {
    if (!t.rows[r].usable) continue;
    const b0 = palm._tblItemBounds(tblObj, r, 0), b1 = palm._tblItemBounds(tblObj, r, 1);
    if (!b0 || !b1 || b0.y >= 139) continue;
    const styles = t.items[r].map(i => i.style).join(',');
    const d0 = darkIn(b0.x, b0.y, b0.x + b0.w, b0.y + b0.h);
    const d1 = darkIn(b1.x, b1.y, b1.x + b1.w, b1.y + b1.h);
    if (styles !== '0,4,6,1,1' || d0 < 10 || d1 < 2) bad.push('row' + r + '(styles=' + styles + ',d0=' + d0 + ',d1=' + d1 + ')');
  }
  check(label, bad.length === 0, bad.length ? bad.join(' ') : 'all visible rows keep checkbox+priority');
}

run(20000000);
const tblObj = palm.activeForm.objects.find(o => o.type === 3);
const t = palm._tblState(tblObj);

addItem('task01');
check('styles after 1st item', t.items[0].map(i => i.style).join(',') === '0,4,6,1,1',
  t.items[0].map(i => i.style).join(','));
addItem('task02'); // triggers TblInsertRow(0)
check('styles after 2nd item (post-insert row 0)', t.items[0].map(i => i.style).join(',') === '0,4,6,1,1',
  t.items[0].map(i => i.style).join(','));
leftCellsOk('left cells after 2nd item');

for (let i = 3; i <= 12; i++) addItem('task' + String(i).padStart(2, '0'));
run(1000000);
leftCellsOk('left cells at top of 12-item list');
for (let i = 0; i < 2; i++) { palm.queueKey(0x0C); run(1000000); } // rocker PageDown
leftCellsOk('left cells after PageDown scroll');
for (let i = 0; i < 4; i++) { palm.queueKey(0x0B); run(1000000); } // rocker PageUp
leftCellsOk('left cells after PageUp scroll back');

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
