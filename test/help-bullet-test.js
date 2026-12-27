'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/PiledCard.prc');
/*
 * §4-55: help (Tips) text — bullet paragraphs and the Done button.
 *
 * User report 2026-11-27 20:37 (Memo Pad Tips screenshot, opened via
 * the §4-50 (i) button): (1) every paragraph starts with a hollow
 * square; (2) the Done button is a squared rectangle and should be a
 * normal button.
 *
 * (1) Cause — DIFFERENT from §4-53's CR (same mojibake family, other
 * mechanism): MemoPad's help string (tSTR 1211) starts paragraphs
 * with byte 0x95, Palm's bullet character, whose glyph EXISTS in the
 * system fonts (3x3 solid dot, advance 4). But _decodeResString
 * decoded resource bytes as Shift_JIS: 0x95 is an SJIS lead byte and
 * the following 0x20 an invalid trail, so the pair collapsed to
 * U+FFFD and drew as the missing glyph. All PIM help strings use
 * the 0x95 bullet (Datebook 1320/1812/1911, MemoPad 1415, ToDo
 * 1222/1415, AddressBook 1216, System 10019-10021).
 * Fix: decode fatally; if the bytes are not valid Shift_JIS, fall
 * back to Palm Latin byte identity. Validated over every tSTR of
 * the built-in apps + the Japanese test apps: PIM help takes the
 * Latin route, genuine Japanese help (PiledCard) keeps SJIS.
 *
 * (2) Fix: _drawHelp's Done button now uses the standard button
 * rendering (§4-52 rule): _drawButtonFrame rounded frame 1px outside
 * the bounds, pressed = frame area inverted. Geometry unchanged.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

const PEN = 0xFF0000, FB = 0xF00000;
const DIR = __dirname + '/../bundleApp/';
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.evtRateLimit = false;
launchApp(cpu, palm, fs.readFileSync(DIR + 'MemoPad.prc'), { systemBytes: fs.readFileSync(DIR + 'System.prc') });
const vrun = virtualRun(cpu, palm);
function run(n) { try { vrun(n); } catch (e) { console.log('FAULT', e.message); } }
function tap(x, y) { cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(400000); cpu.mem[PEN] = 0; run(1200000); }
function tapCtl(form, text) { const o = form && form.objects.find(o => o.type === 1 && o.text === text); if (!o) return false; tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1)); return true; }
const ink = (x, y) => cpu.mem[FB + y * 160 + x] !== 0;
function inkCount(x0, y0, w, h) { let n = 0; for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (ink(x, y)) n++; return n; }

run(20000000);
tapCtl(palm.activeForm, 'New'); run(1000000);
for (const ch of 'Memo1') { palm.queueKey(ch.charCodeAt(0)); run(100000); }
run(500000);
tapCtl(palm.activeForm, 'Details'); run(3000000);
check('memo details dialog (1200)', palm.activeForm.id === 1200, palm.activeForm && palm.activeForm.id);
const hr = palm._helpIconRect(palm.activeForm); // dialog position varies; ask the OS where the (i) is
check('(i) icon rect present', !!hr, JSON.stringify(hr));
if (hr) { tap(hr.x + 5, hr.y + 5); run(3000000); } // §4-50 route
check('help opened', !!palm.helpDlg);
if (palm.helpDlg) {
  const l0 = palm.helpDlg.lines[0];
  check('help line 0 starts with the bullet byte 0x95', l0.charCodeAt(0) === 0x95 && l0.charCodeAt(1) === 0x20,
    'codes=' + [l0.charCodeAt(0), l0.charCodeAt(1)].map(c => '0x' + c.toString(16)).join(','));
  // Bullet glyph: FrmHelp body is boldFont (ToDo 527), whose
  // intentional 0x95 glyph is a 3x3 dot at the line head (text starts at
  // box.x+8, box.y+9; dot rows are +4..+6 of the 11px line). The
  // missing glyph would be a 5-wide hollow box at the line top.
  const lx = palm.helpDlg.box.x + 5, ly = palm.helpDlg.box.y + 15; // _drawHelp's text origin (ToDo 539)
  check('bullet dot drawn (bold 3x3)', inkCount(lx, ly + 4, 3, 3) === 9, 'ink=' + inkCount(lx, ly + 4, 3, 3));
  check('no hollow box at the line head', inkCount(lx, ly + 1, 5, 3) === 0, 'ink=' + inkCount(lx, ly + 1, 5, 3));
  const b = palm.helpDlg.okBtn;
  check('Done button has the rounded frame (cut corner)', !ink(b.x - 1, b.y - 1) && ink(b.x + 3, b.y - 1) && ink(b.x - 1, b.y + 3),
    JSON.stringify(b));
  tap(b.x + (b.w >> 1), b.y + (b.h >> 1)); run(1000000);
  check('Done closes the help', !palm.helpDlg);
  check('back on the details dialog', palm.activeForm.id === 1200, palm.activeForm && palm.activeForm.id);
}
check('errorLog empty', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));
check('trapLog empty', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));

// SJIS route regression: PiledCard's Japanese help string (tSTR
// 1000) must stay byte-identical Shift_JIS (ToDo 335: the old
// Unicode decode was drawn as missing-glyph boxes by the
// byte-string renderer; the bytes ARE the string).
{
  const data = fs.readFileSync(__dirname + '/../testapp/PiledCard.prc');
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const n = dv.getUint16(76);
  let bytes = null;
  for (let i = 0; i < n; i++) {
    const o = 78 + i * 10;
    const type = String.fromCharCode(data[o], data[o + 1], data[o + 2], data[o + 3]);
    const id = dv.getUint16(o + 4), off = dv.getUint32(o + 6);
    if (type === 'tSTR' && id === 1000) {
      let end = off; while (end < data.length && data[end] !== 0) end++;
      bytes = data.subarray(off, end);
    }
  }
  check('PiledCard tSTR 1000 found', !!bytes);
  if (bytes) {
    const s = palm._decodeResString(bytes);
    check('Japanese help stays byte-identical SJIS (ToDo 335)',
      s.length === bytes.length &&
      [...s].every((ch, i) => ch.charCodeAt(0) === bytes[i]),
      JSON.stringify(s.slice(0, 12)));
  }
}

console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
process.exit(failures ? 1 : 0);
