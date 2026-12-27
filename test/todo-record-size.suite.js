'use strict';
/*
 * ToDo 123 (§4-187): Todo2 "DB integrity error" (ToDoDB.c:98) x51 in
 * the PIM monkey test, plus one "Record not found" (ToDo.c:2632).
 *
 * Root cause of the integrity error: _fldSetRegionSize resized the
 * record chunk from its PHYSICAL block size (rounded up to a 4-byte
 * boundary) instead of its logical size (§4-167), so every keystroke
 * in the list edit field inflated MemHandleSize by the padding
 * (a 5-byte record typed into reported 9, then 13, ...). To Do's
 * integrity scan compares MemHandleSize against the packed content
 * length and fired once per mismatched record on every edit commit
 * (checkbox tap, Details OK, ...). Deleted records were not the
 * trigger: one live record and no deleted entries reproduces it.
 *
 * "Record not found" was the app's own debug assert, fired when
 * the list reload peeked at the next row's stale row ID (the
 * deleted record's index; DmDeleteRecord sets localChunkID to
 * NULL, so DmQueryRecord on it returns NULL). That peek was
 * driven by the extra frmUpdateEvent (updateCode 0) Parm's
 * FrmReturnToForm used to send; release OS 3.5 sends none, and
 * since internal 258 (ToDo 228) neither does Parm, so the assert
 * no longer fires and the remaining data is intact.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');
const D = __dirname + '/../bundleApp/';
const PEN = 0xFF0000;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS' : 'FAIL') + ' ' + m); if (!c) fails++; };

function launch() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'ToDo.prc')),
    { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
  const run = virtualRun(cpu, palm);
  function setPen(down, x, y) { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
  function tap(x, y, s) { setPen(true, x, y); run(s || 300000); setPen(false, x, y); run(s || 300000); }
  function ctl(text) { return palm.activeForm.objects.find(o => o.type === 1 && o.text === text); }
  function tapCtl(text) {
    const o = ctl(text);
    if (!o) throw new Error('control not found: ' + text);
    tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), 400000);
    run(800000);
  }
  function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(150000); } }
  function addRecord(text) {
    tapCtl('New');
    typeStr(text);
    tap(80, 145, 400000); run(800000); // commit tap below the list
  }
  function db() { return palm.databases.find(d => d.name === 'ToDoDB'); }
  function recInfo() {
    return db().records.map(r => {
      const b = r.cell ? palm.heap.blockForCell(r.cell) : null;
      if (!b) return { attr: r.attr, req: null, desc: null };
      const bytes = Buffer.from(cpu.mem.subarray(b.addr, b.addr + palm.heap.logicalSize(b)));
      const dEnd = bytes.indexOf(0, 3);
      return {
        attr: r.attr, req: palm.heap.logicalSize(b),
        desc: bytes.subarray(3, dEnd < 0 ? bytes.length : dEnd).toString('latin1'),
        content: (() => { const n = bytes.indexOf(0, dEnd + 1); return n < 0 ? -1 : n + 1; })(),
      };
    });
  }
  function errCount(substr) {
    return palm.errorLog.filter(e => (e.detail || '').includes(substr))
      .reduce((a, e) => a + (e.count || 1), 0);
  }
  run(20000000);
  return { cpu, palm, run, tap, tapCtl, typeStr, addRecord, recInfo, errCount };
}

// --- A: typing in the list edit field keeps the chunk size exact ---
{
  const h = launch();
  h.tapCtl('New');
  h.typeStr('ZY');
  h.palm.queueKey(0x08); h.run(500000); // backspace: shrink path
  h.tap(80, 145, 400000); h.run(800000); // commit
  let recs = h.recInfo();
  ok(recs.length === 1 && recs[0].desc === 'Z', 'A: one record "Z" (got ' + JSON.stringify(recs) + ')');
  ok(recs[0].req === recs[0].content,
    'A: logical size == packed content (' + recs[0].req + ' vs ' + recs[0].content + ')');
  h.tap(7, 24, 400000); h.run(1000000); // completion checkbox: integrity scan
  h.tap(7, 24, 400000); h.run(1000000);
  ok(h.errCount('DB integrity error') === 0,
    'A: no DB integrity error after checkbox commits (got ' + h.errCount('DB integrity error') + ')');
  recs = h.recInfo();
  ok(recs[0].desc === 'Z' && recs[0].req === recs[0].content, 'A: record intact after commits');
}

// --- B: delete without archiving (chunk NULL tail) ---
{
  const h = launch();
  h.addRecord('Alpha');
  h.addRecord('Beta task');
  h.tap(60, 24, 400000); h.run(800000); // select first row
  h.tapCtl('Details...');
  h.tapCtl('Delete...');
  h.tap(20, 122, 400000); h.run(800000); // uncheck "Save archive copy on PC"
  h.tapCtl('OK');
  const recs = h.recInfo();
  ok(recs.length === 2, 'B: two entries remain (got ' + recs.length + ')');
  ok(recs[0].desc === 'Beta task' && recs[0].req === recs[0].content,
    'B: surviving record intact and exact-sized (got ' + JSON.stringify(recs[0]) + ')');
  ok((recs[1].attr & 0x80) !== 0 && recs[1].req === null,
    'B: deleted entry at tail with NULL chunk (got ' + JSON.stringify(recs[1]) + ')');
  h.tap(7, 24, 400000); h.run(1000000); // checkbox: integrity scan over deleted tail
  ok(h.errCount('DB integrity error') === 0,
    'B: no DB integrity error with deleted tail (got ' + h.errCount('DB integrity error') + ')');
  // No stale-row peek any more: FrmReturnToForm sends no
  // frmUpdateEvent on release OS 3.5 (internal 258, ToDo 228),
  // so the list reload that asserted on the deleted index is
  // not driven a second time with updateCode 0.
  ok(h.errCount('Record not found') === 0,
    'B: no Record not found assert (got ' + h.errCount('Record not found') + ')');
  ok(h.recInfo()[0].desc === 'Beta task', 'B: no data loss');
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
