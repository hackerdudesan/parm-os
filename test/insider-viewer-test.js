'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/Insider.prc');
/*
 * ToDo 37: Insider's record viewer — the ASCII column overran the
 * size column (form 1100) and the Hex view (form 1200) was broken.
 * Three general-path OS bugs, all pinned end-to-end here with the
 * user's own binary and the same phone-like install set as
 * insider-test.js (row 0 of the database list is Amida De Go, a
 * 35-resource database).
 *
 * Bug A — DmReleaseResource destroyed handles obtained by index.
 * resHandleFor (the DmGetResourceIndex materializer) never
 * registered its heap copies in os._resCells, unlike _getResource
 * (the type/id path). DmReleaseResource therefore treated an
 * index-obtained handle as app-owned: it zeroed the master pointer
 * and freed the chunk, while db.resCache kept handing out the dead
 * cell. Insider's ASCII view fetches every resource by index and
 * releases it after reading its size, so by the time the Hex view
 * asked for the selected resource again, MemHandleSize read 0 and
 * the app drew "Invalid Record" for every database. The API
 * Reference (DmReleaseResource: "Err DmReleaseResource(VoidHand
 * resourceH)") says release only "marks a resource as being no
 * longer needed by the application" — disposing of the chunk is
 * DmRemoveResource's documented job. Fix: resHandleFor registers
 * its cell in _resCells, exactly like _getResource.
 *
 * Bug B — StrIToH ($A0CB) was implemented backwards. The API
 * Reference (String Manager) documents "CharPtr StrIToH(CharPtr s,
 * ULong i)" — "Convert an integer to hexadecimal ASCII", s is the
 * string pointer to store results, result is s itself; it is the
 * hex sibling of StrIToA. Parm instead PARSED the destination
 * buffer as hex text and returned the value, so the buffer was
 * never written. Insider formats each hex-view line offset with
 * StrIToH and draws a substring of the buffer, so every line showed
 * the same stale bytes ("460") instead of 00000000, 00000008, ...
 * Fix: write the value as 8 uppercase hex digits, zero-padded, and
 * return s.
 *
 * Bug C — FntCharsWidth / FntLineWidth measured with the
 * NUL-stopping readStr. Both traps take an explicit character
 * count (the WinDrawChars family already reads with readStrLen for
 * the same reason, §4-48: char 0 is a drawable missing glyph with a
 * real advance). Insider measures each viewer line — a buffer that
 * starts with the resource's raw bytes, usually 0x00 — and trims it
 * until FntLineWidth fits the space before the size column. With
 * the NUL-stopped read the width came back 0 for every line, the
 * trim loop never ran, and the full 55-byte ASCII text was drawn
 * from x=15 straight through the size column at x=115 (ink reached
 * x~152). Fix: both traps read with readStrLen. After the fix the
 * lines trim to ~21 chars, ink ends at x~105-109, and the size
 * digits sit clean at x=115 — the reference emulator's layout.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS, trapName } = require(path.join(BASE, 'parmos.js'));
const { virtualRun } = require('./vclock.js');
const { launchApp, parsePrc } = require(path.join(BASE, 'prcloader.js'));
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const T = path.join(BASE, 'testapp');
const D = path.join(T, '../bundleApp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(D, 'System.prc')));
// Pin the install set: row 0 of Insider's database list must be
// Amida De Go (35 resources). Scanning all of testapp/ broke when
// the 2026-12-18 monkey rotations added dozens of .prc files that
// sort ahead of it, so install Amida De Go alone.
const installed = [new Uint8Array(fs.readFileSync(path.join(T, '../bundleApp/AmidaDeGoColor.prc')))];

const cpu = new CPU68K();
const palm = new PalmOS(cpu);

// Capture the app's WinDrawChars traffic (the viewer paints its
// lines itself; OS object drawing goes through other paths).
let capturing = false;
const draws = [];
const origDraw = palm._drawTextColor.bind(palm);
palm._drawTextColor = function (x, y, s, ...rest) {
  if (capturing) draws.push({ x, y, s: String(s) });
  return origDraw(x, y, s, ...rest);
};

launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(T, 'Insider.prc'))),
  { systemBytes, installedApps: installed });

const PEN = 0xFF0000;
const run = virtualRun(cpu, palm, { base: 0 });
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(x, y, true); run(s || 800000); setPen(x, y, false); run(s || 800000); }
function bandInk(x0, x1, y0, y1) { const t = palm._screenTarget(); let px = 0; for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (palm._getVal(t, x, y) !== 0) px++; return px; }

// ---- navigate: dismiss dialog, select row 0 (Amida De Go), Open ----
run(30000000);
tap(142, 6);
run(10000000);
tap(60, 31, 1200000);
run(3000000);
draws.length = 0;
capturing = true;
tap(143, 6, 1500000);
run(10000000);
capturing = false;
check('record viewer (form 1100) is active', palm.activeForm && palm.activeForm.id === 1100,
  palm.activeForm ? 'form ' + palm.activeForm.id : 'none');

// ---- Bug C: ASCII lines are trimmed to fit before the size column --
const lineYs = [26, 36, 46, 56, 66, 76, 86, 96, 106, 116, 126, 136];
const asciiDraws = draws.filter(d => d.x === 15 && lineYs.includes(d.y));
const sizeDraws = draws.filter(d => d.x === 115 && lineYs.includes(d.y));
check('ASCII view drew one text line per resource row', asciiDraws.length === 12, asciiDraws.length + ' lines');
check('ASCII view drew one size per resource row at x=115', sizeDraws.length === 12, sizeDraws.length + ' sizes');
const widest = asciiDraws.reduce((m, d) => Math.max(m, palm._textWidth(d.s, palm._font())), 0);
check('BUG C: every ASCII line fits the space before x=115 (trimmed by FntLineWidth)',
  asciiDraws.length > 0 && widest <= 100, 'widest line ' + widest + ' px (was ~137+ untrimmed)');
// Framebuffer: lines 1..11 (line 0 is the inverted selection) must
// leave the gap x 110..114 empty and carry size digits at x>=115.
let gapClean = true, sizesPresent = true;
for (let k = 1; k < 12; k++) {
  const y0 = 27 + k * 10, y1 = y0 + 8;
  if (bandInk(110, 114, y0, y1) !== 0) gapClean = false;
  if (bandInk(115, 140, y0, y1) === 0) sizesPresent = false;
}
check('BUG C: no ASCII ink reaches the size column (gap x110-114 empty on lines 1-11)', gapClean);
check('size digits are present at x>=115 on lines 1-11', sizesPresent);

// ---- Bugs A+B: Hex view renders the resource with real offsets -----
tap(60, 41, 1500000); // select line 1 (resource index 1)
run(3000000);
draws.length = 0;
capturing = true;
tap(100, 6, 1500000); // Hex button
run(10000000);
capturing = false;
check('hex viewer (form 1200) is active', palm.activeForm && palm.activeForm.id === 1200,
  palm.activeForm ? 'form ' + palm.activeForm.id : 'none');
check('BUG A: hex view does NOT draw "Invalid Record" (index-obtained handle survived DmReleaseResource)',
  !draws.some(d => d.s.includes('Invalid Record')),
  draws.filter(d => d.s.includes('Invalid')).map(d => JSON.stringify(d.s)).join(','));
const offsets = draws.filter(d => d.x === 1 && lineYs.includes(d.y)).map(d => d.s);
const expectOff = lineYs.map((_, k) => (k * 8).toString(16).toUpperCase().padStart(8, '0'));
check('BUG B: line offsets are the StrIToH-formatted addresses 00000000, 00000008, ...',
  offsets.length === expectOff.length && offsets.every((s, i) => s === expectOff[i]),
  JSON.stringify(offsets.slice(0, 4)));
const hexPairs = draws.filter(d => d.x >= 45 && lineYs.includes(d.y) && /^[0-9A-F]{2}$/.test(d.s));
check('hex byte pairs are drawn (8 per line)', hexPairs.length === 12 * 8, hexPairs.length + ' pairs');

// ---- session hygiene -------------------------------------------------
check('app did not halt or exit', !cpu.halted && !palm.appExited && !cpu.error, cpu.error || '');
check('errorLog stayed empty', !palm.errorLog || palm.errorLog.length === 0,
  palm.errorLog && palm.errorLog.length ? JSON.stringify(palm.errorLog[0]) : '');

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
