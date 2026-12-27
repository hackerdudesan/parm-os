'use strict';
/*
 * ToDo 88 (user order 2026-12-04 17:35): Japanese glyph vertical
 * placement is the v130 form plus a plain constant up-shift.
 *
 * The rule: glyphs sit on the font cell's own uniform grid, BDF
 * baselines aligned — topOff = f.ascent - jp.ascent, exactly as
 * v130 (git 61be335) placed them — and the WHOLE grid then shifts
 * UP by one constant per font set: Misaki (std/bold) 1 dot,
 * Shinonome (large/largeBold) 1 dot. Same shift for every glyph
 * class (full-width kanji/kana and halfwidth kana alike). The
 * shift is a plain constant: NOT derived from ink measurements,
 * NOT relative to the Latin baseline, NOT per glyph class.
 *
 *   set       v130 offset (ascent diff)   shift   pinned topOff
 *   std       9 - 6 = 3                   1       2
 *   bold      9 - 6 = 3                   1       2
 *   large     11 - 10 = 1                 1       0
 *   largeBold 12 - 10 = 2                 1       1
 *
 * (ToDo 89, user order 2026-12-04 18:30, lowered the Large
 * family 1 dot from the original ToDo 88 constants — Shinonome
 * shift 2 -> 1, topOff -1/0 -> 0/+1. Misaki sets unchanged.)
 *
 * History: ToDo 85 (§4-140, v131) had instead aligned the full
 * set's measured bottom ink row (Misaki 6, Shinonome 11) to the
 * Latin letters' bottom row (f.ascent - 1). With the shipped font
 * data that formula lands on the same constants (Misaki's design
 * bottom 6 equals its ascent 6; Shinonome's 11 is ascent 10 + 1),
 * so the ToDo 88 rendering was unchanged from v131/v132 (the
 * Large sets then moved 1 dot down in ToDo 89) — what this
 * test pins is the RULE: the rendered glyph equals the raw jpfont
 * bitmap at (v130 offset - constant shift), so the placement
 * stays put even if the font data's ink bottoms ever change.
 * (An early v131 build also normalized kana by their own ink
 * bottom — a separate kanaTopOff — which scattered the kana
 * baselines on the user's phone; per-class offsets stay out, and
 * the uniformity checks below guard that.)
 *
 * Pins (both drawing paths — WinDrawChars' _drawTextColor and the
 * transparent _drawText/_drawStrip — and all four font sets):
 *  - each glyph (kanji, full-width kana, halfwidth kana) renders
 *    pixel-identical to its raw jpfont bitmap at the set's single
 *    offset (v130 offset - shift);
 *  - the kanji's rendered bottom ink row is its RAW data bottom
 *    row plus that offset (derived from the glyph data, not from
 *    the Latin 'A');
 *  - the Latin 'A' still renders at its own unchanged rows;
 *  - in the Large font the glyph now starts at the cell top
 *    (offset 0; ToDo 89 removed the above-the-cell row the
 *    ToDo 88 offset of -1 produced).
 * On the v130 code the glyph-offset checks fail by exactly the
 * shift (1 row for every set) — verified for the ToDo 88 form of
 * this test by running it against git 61be335.
 * (File name kept from the ToDo 85 era; the baseline-alignment
 * rule it originally pinned was replaced by ToDo 88.)
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { JP_FONT_DATA } = require('../jpfont.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const B = (arr) => String.fromCharCode(...arr);
const HI = B([0x93, 0xFA]);   // 日 (SJIS 93FA)
const KA = B([0x83, 0x43]);   // カ full-width katakana (SJIS 8343)
const KANA = B([0xB6]);      // ｶ halfwidth
const KANA_IDX = 0xB6 - 0xA1;
const HI_IDX = (() => { // sjisJisIndex(0x93, 0xFA), identical to parmos.js
  const lead = 0x93, trail = 0xFA;
  const a = lead - (lead <= 0x9F ? 0x81 : 0xC1);
  let ku, ten;
  if (trail >= 0x9F) { ku = 2 * a + 2; ten = trail - 0x9E; }
  else { ku = 2 * a + 1; ten = trail - (trail <= 0x7E ? 0x3F : 0x40); }
  return (ku - 1) * 94 + (ten - 1);
})();
const JP_SETS = {};
for (const [name, s] of Object.entries(JP_FONT_DATA)) {
  JP_SETS[name] = { ...s, data: Buffer.from(s.glyphsB64, 'base64') };
}
function sjisJisIndex(lead, trail) { // identical to parmos.js
  const a = lead - (lead <= 0x9F ? 0x81 : 0xC1);
  let ku, ten;
  if (trail >= 0x9F) { ku = 2 * a + 2; ten = trail - 0x9E; }
  else { ku = 2 * a + 1; ten = trail - (trail <= 0x7E ? 0x3F : 0x40); }
  return (ku - 1) * 94 + (ten - 1);
}
function jpBit(setName, jisIdx, row, col) {
  const s = JP_SETS[setName];
  const base = jisIdx * s.h * s.rowBytes + row * s.rowBytes;
  return ((s.data[base + (col >> 3)] >> (7 - (col & 7))) & 1) !== 0;
}
// The glyph's own bottom ink row in the raw jpfont data.
function rawBottomInk(setName, jisIdx) {
  const s = JP_SETS[setName];
  let bot = -1;
  for (let row = 0; row < s.h; row++) for (let col = 0; col < s.w; col++) {
    if (jpBit(setName, jisIdx, row, col)) bot = row;
  }
  return bot;
}
function makeOs(langType) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const img = palm.sysPrefsBytes();
  img[10] = langType;
  img[2] = langType === 6 ? 13 : 23;
  palm.setSysPrefsBytes(img);
  return { cpu, palm };
}
const ink = (palm, x, y) => palm._getVal(palm._screenTarget(), x, y) !== 0;
function bottomInk(palm, x0, x1, y0, y1) {
  let bot = -1;
  for (let y = y0; y <= y1; y++) for (let x = x0; x < x1; x++) if (ink(palm, x, y)) bot = y;
  return bot;
}
function glyphMatches(palm, setName, jisIdx, x0, y0, w, h) {
  for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
    if (ink(palm, x0 + col, y0 + row) !== jpBit(setName, jisIdx, row, col)) return false;
  }
  return true;
}
// Misaki bold smears each glyph 1 px right inside its box, but
// counter-preserving (ToDo 155, §4-226): the smear lands only
// where a 2 px gap follows and never in the cell's last column,
// so 1 px counters stay open. Compare accordingly.
function glyphMatchesSmear(palm, setName, idx, x0, y0, w, h) {
  const bit = (r, c) => (c >= 0 && c < w) ? jpBit(setName, idx, r, c) : false;
  for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
    const want = bit(row, col) ||
      (col > 0 && col + 1 < w && bit(row, col - 1) && !bit(row, col + 1));
    if (ink(palm, x0 + col, y0 + row) !== want) return false;
  }
  return true;
}

// ---------- std (Misaki): v130 offset 3, shift 1 -> topOff 2 ----------
{
  const OFF = 3 - 1;
  const { palm } = makeOs(6);
  palm.fontID = 0;
  const Y = 4;
  palm._drawTextColor(0, Y, 'A' + HI + KANA);
  const advA = palm._textWidth('A', palm._font());
  const aBot = bottomInk(palm, 0, advA, Y, Y + 13);
  const hiBot = bottomInk(palm, advA, advA + 8, Y, Y + 13);
  check('std: Latin A renders at its own unchanged rows (bottom y+8)', aBot === Y + 8, 'aBot=' + aBot);
  check('std: kanji bottom = raw glyph bottom at the set offset (v130 3 - shift 1)',
    hiBot === Y + OFF + rawBottomInk('misaki', HI_IDX), 'kanji=' + hiBot);
  check('std: kanji glyph intact at offset y+2', glyphMatches(palm, 'misaki', HI_IDX, advA, Y + OFF, 8, 8));
  check('std: halfwidth kana on the same grid as kanji (offset y+2)',
    glyphMatches(palm, 'misakiKana', KANA_IDX, advA + 8, Y + OFF, 4, 8));
  const { palm: palm2 } = makeOs(6);
  palm2.fontID = 0;
  palm2._drawTextColor(0, Y, 'A' + KA);
  check('std: full-width kana on the same grid as kanji (offset y+2)',
    glyphMatches(palm2, 'misaki', sjisJisIndex(0x83, 0x43), advA, Y + OFF, 8, 8));
}
// ---------- std (Misaki): transparent _drawText path ----------
{
  const OFF = 3 - 1;
  const { palm } = makeOs(6);
  palm.fontID = 0;
  const Y = 30;
  palm._drawText(0, Y, 'A' + HI + KANA, false);
  const advA = palm._textWidth('A', palm._font());
  const hiBot = bottomInk(palm, advA, advA + 8, Y, Y + 13);
  check('_drawText std: kanji bottom = raw glyph bottom at the set offset',
    hiBot === Y + OFF + rawBottomInk('misaki', HI_IDX), 'kanji=' + hiBot);
  check('_drawText std: kanji glyph intact at y+2', glyphMatches(palm, 'misaki', HI_IDX, advA, Y + OFF, 8, 8));
  check('_drawText std: halfwidth kana on the same grid as kanji (offset y+2)',
    glyphMatches(palm, 'misakiKana', KANA_IDX, advA + 8, Y + OFF, 4, 8));
}
// ---------- large (Shinonome): v130 offset 1, shift 1 -> topOff 0 ----------
{
  const OFF = 1 - 1;
  const { palm } = makeOs(6);
  palm.fontID = 2;
  const Y = 6;
  palm._drawTextColor(0, Y, 'A' + HI + KANA);
  const advA = palm._textWidth('A', palm._font());
  const aBot = bottomInk(palm, 0, advA, Y, Y + 16);
  const hiBot = bottomInk(palm, advA, advA + 12, Y, Y + 16);
  check('large: Latin A renders at its own unchanged rows (bottom y+10)', aBot === Y + 10, 'aBot=' + aBot);
  check('large: kanji bottom = raw glyph bottom at the set offset (v130 1 - shift 1)',
    hiBot === Y + OFF + rawBottomInk('shinonome', HI_IDX), 'kanji=' + hiBot);
  check('large: kanji glyph intact at offset y+0',
    glyphMatches(palm, 'shinonome', HI_IDX, advA, Y + OFF, 12, 12));
  check('large: halfwidth kana on the same grid as kanji (offset y+0)',
    glyphMatches(palm, 'shinonomeKana', KANA_IDX, advA + 12, Y + OFF, 6, 12));
  const { palm: palm2 } = makeOs(6);
  palm2.fontID = 2;
  palm2._drawTextColor(0, Y, 'A' + KA);
  check('large: full-width kana on the same grid as kanji (offset y+0)',
    glyphMatches(palm2, 'shinonome', sjisJisIndex(0x83, 0x43), advA, Y + OFF, 12, 12));
}
// ---------- largeBold (Shinonome bold): v130 offset 2, shift 1 -> topOff 1 ----------
{
  const OFF = 2 - 1;
  const { palm } = makeOs(6);
  palm.fontID = 7;
  const Y = 4;
  palm._drawTextColor(0, Y, 'A' + HI + KANA);
  const advA = palm._textWidth('A', palm._font());
  const hiBot = bottomInk(palm, advA, advA + 12, Y, Y + 17);
  check('largeBold: kanji bottom = raw glyph bottom at the set offset (v130 2 - shift 1)',
    hiBot === Y + OFF + rawBottomInk('shinonomeBold', HI_IDX), 'kanji=' + hiBot);
  check('largeBold: kanji glyph intact at offset y+1',
    glyphMatches(palm, 'shinonomeBold', HI_IDX, advA, Y + OFF, 12, 12));
  check('largeBold: halfwidth kana on the same grid as kanji (offset y+1)',
    glyphMatches(palm, 'shinonomeKana', KANA_IDX, advA + 12, Y + OFF, 6, 12));
}
// ---------- bold std (Misaki smear): v130 offset 3, shift 1 -> topOff 2 ----------
{
  const OFF = 3 - 1;
  const { palm } = makeOs(6);
  palm.fontID = 1;
  const Y = 4;
  palm._drawTextColor(0, Y, 'A' + HI);
  const advA = palm._textWidth('A', palm._font());
  const hiBot = bottomInk(palm, advA, advA + 9, Y, Y + 13); // smear widens by 1
  check('bold: kanji bottom = raw glyph bottom at the set offset',
    hiBot === Y + OFF + rawBottomInk('misaki', HI_IDX), 'kanji=' + hiBot);
  const { palm: palm2 } = makeOs(6);
  palm2.fontID = 1;
  palm2._drawTextColor(0, Y, KANA);
  check('bold: halfwidth kana on the same grid as kanji (offset y+2, smear-aware)',
    glyphMatchesSmear(palm2, 'misakiKana', KANA_IDX, 0, Y + OFF, 4, 8));
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
