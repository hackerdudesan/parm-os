'use strict';
/*
 * ToDo 8 phase 1 — data-driven Japanese display in a real app.
 *
 * A genuine MemoDB is produced by Memo Pad itself (one memo created
 * through the UI in English mode), exported through the OS snapshot
 * path (exportDataDbs — the page's localStorage format), and its
 * record bytes are replaced with an SJIS memo. A fresh instance in
 * Japanese mode imports the snapshot (importDataDbs) and launches
 * Memo Pad: the list must draw the Japanese title through
 * WinDrawChars and the framebuffer cells must match the Misaki
 * glyphs. The same snapshot in English mode draws the same bytes as
 * Latin glyphs instead (pattern must NOT match Misaki).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');
const { JP_FONT_DATA } = require('../jpfont.js');

const D = path.join(__dirname, '../bundleApp');
const memoBytes = new Uint8Array(fs.readFileSync(path.join(D, 'MemoPad.prc')));
const systemBytes = new Uint8Array(fs.readFileSync(path.join(D, 'System.prc')));

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const B = (arr) => String.fromCharCode(...arr);
// Title: 日本語テスト (93FA 967B 8CEA 8365 8358 8367), body: 本文です
const TITLE_BYTES = [0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA, 0x83, 0x65, 0x83, 0x58, 0x83, 0x67];
const BODY_BYTES = [0x96, 0x7B, 0x96, 0xDE, 0x82, 0xC5, 0x82, 0xB7];
const TITLE = B(TITLE_BYTES);

const misaki = Buffer.from(JP_FONT_DATA.misaki.glyphsB64, 'base64');
function sjisJisIndex(lead, trail) {
  const a = lead - (lead <= 0x9F ? 0x81 : 0xC1);
  let ku, ten;
  if (trail >= 0x9F) { ku = 2 * a + 2; ten = trail - 0x9E; }
  else { ku = 2 * a + 1; ten = trail - (trail <= 0x7E ? 0x3F : 0x40); }
  return (ku - 1) * 94 + (ten - 1);
}
function misakiBit(jisIdx, row, col) {
  const base = jisIdx * 8 + row;
  return ((misaki[base + (col >> 3)] >> (7 - (col & 7))) & 1) !== 0;
}

// --- step 1: a genuine MemoDB from Memo Pad itself ------------------
function bootMemo(langType, snap) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  if (langType !== undefined) {
    // Seed a stored-preference image (language byte 10 + country
    // byte 2 in step, as PrefSetPreference writes them). bootMemo(0)
    // is a stored ENGLISH preference — since the user's 2026-12-03
    // order the unseeded factory default is Japanese, so English
    // must be seeded explicitly.
    const img = palm.sysPrefsBytes();
    img[10] = langType;
    img[2] = langType === 6 ? 13 : 23;
    palm.setSysPrefsBytes(img);
  }
  if (snap) palm.importDataDbs(snap);
  const draws = [];
  const origDrawChars = palm.traps[0xA220];
  palm.traps[0xA220] = (os) => {
    const x = os.a16(6), y = os.a16(8);
    if (x === 17) draws.push({ x, y, s: os.readStr(os.a32(0), os.a16(4)) });
    return origDrawChars(os);
  };
  launchApp(cpu, palm, memoBytes, { systemBytes });
  const run = virtualRun(cpu, palm, { base: 0 });
  return { cpu, palm, draws, run };
}

let snap;
{
  const { cpu, palm, run } = bootMemo(0, null);
  const PEN = 0xFF0000;
  const setPen = (down, x, y) => { cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  const tap = (x, y, steps) => { setPen(true, x, y); run(steps || 300000); setPen(false, x, y); run(steps || 300000); };
  const ctlByText = (form, text) => form && form.objects.find(o => o.type === 1 && (o.text || '') === text);
  run(20000000);
  check('Memo Pad boots to the list', palm.activeForm && palm.activeForm.id === 1000);
  const nw = ctlByText(palm.activeForm, 'New');
  if (nw) tap(nw.bounds.x + (nw.bounds.w >> 1), nw.bounds.y + (nw.bounds.h >> 1), 400000);
  run(1000000);
  const ef = palm.activeForm;
  const fld = ef && ef.objects.find(o => o.type === 0);
  if (fld) { tap(fld.bounds.x + 20, fld.bounds.y + 5, 300000); palm.queueKey(0x58); run(300000); } // 'X'
  const done = ctlByText(palm.activeForm, 'Done');
  if (done) tap(done.bounds.x + (done.bounds.w >> 1), done.bounds.y + (done.bounds.h >> 1), 400000);
  run(1500000);
  snap = palm.exportDataDbs();
  const db = (snap.dbs || []).find(d => d.name === 'MemoDB');
  check('genuine MemoDB exported with one record', !!db && db.records.length === 1,
    db ? 'records=' + db.records.length : 'no MemoDB');
  // Replace the record's bytes with the SJIS memo (title \n body \0).
  const recBytes = [...TITLE_BYTES, 0x0A, ...BODY_BYTES, 0x00];
  db.records[0].data = Buffer.from(recBytes).toString('base64');
}

// --- step 2: Japanese mode renders the SJIS title -------------------
function glyphMismatches(palm, x0, y0) {
  const ink = (x, y) => palm._getVal(palm._screenTarget(), x, y) !== 0;
  let bad = 0;
  const pairs = [[0x93, 0xFA], [0x96, 0x7B], [0x8C, 0xEA]];
  pairs.forEach(([lead, trail], k) => {
    const idx = sjisJisIndex(lead, trail);
    for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
      if (ink(x0 + k * 8 + col, y0 + 2 + row) !== misakiBit(idx, row, col)) bad++; // ToDo 85 offset (was +3)
    }
  });
  return bad;
}
{
  const { palm, draws, run } = bootMemo(6, snap);
  run(20000000);
  check('JP Memo Pad boots to the list', palm.activeForm && palm.activeForm.id === 1000);
  const titleDraws = draws.filter(d => d.s === TITLE);
  check('JP list draws the SJIS title through WinDrawChars', titleDraws.length > 0,
    'draws=' + draws.map(d => JSON.stringify(d.s)).join(','));
  if (titleDraws.length) {
    const d = titleDraws[titleDraws.length - 1];
    const bad = glyphMismatches(palm, d.x, d.y);
    check('JP list title pixels match Misaki 日本語', bad === 0, 'mismatches=' + bad);
  }
  check('no unimplemented traps in JP Memo Pad', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
}
// --- step 3: English mode control -----------------------------------
{
  const { palm, draws, run } = bootMemo(0, snap);
  run(20000000);
  const titleDraws = draws.filter(d => d.s === TITLE);
  check('EN list draws the same record bytes', titleDraws.length > 0);
  if (titleDraws.length) {
    const d = titleDraws[titleDraws.length - 1];
    const bad = glyphMismatches(palm, d.x, d.y);
    check('EN list title pixels do NOT match Misaki (Latin rendering)', bad > 8, 'mismatches=' + bad);
  }
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
