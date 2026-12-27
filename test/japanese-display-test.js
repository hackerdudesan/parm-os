'use strict';
/*
 * ToDo 8 phase 1 — Japanese display: rendering, measurement, wrap,
 * Prefs persistence mechanics and machine identity.
 *
 * Scope pinned here (display only; editing = phase 2, input = 3):
 *  - In Japanese mode (sysprefs image byte 10 = lJapanese 6, the
 *    value the Prefs Language panel stores through
 *    PrefSetPreference(prefLanguage=48)), SJIS double-byte chars
 *    render from 美咲ゴシック (Misaki, std/bold) and 東雲ゴシック12
 *    (Shinonome, large/largeBold), halfwidth kana at half advance,
 *    and single bytes render with the Latin font exactly as in
 *    English mode (framebuffer-identical for ASCII).
 *  - Width measurement (FntCharsWidth / FntLineWidth / FntWCharWidth
 *    / FntCharsInWidth) and the wrap queries (FntWordWrap /
 *    FldWordWrap / FldCalcFieldHeight segmentation) are token-aware:
 *    full-width sums, and a double-byte char is never split.
 *  - Identity follows the switch, with the documented SDK values:
 *    FtrGet('psys', sysFtrNumEncoding) = charEncodingPalmLatin 3 /
 *    charEncodingCP932 8 (the SDK Reference Compatibility Guide's
 *    Japanese-unit probe), sysFtrNumCountry = cUnitedStates 23 /
 *    cJapan 13, sysFtrNumLanguage = lEnglish 0 / lJapanese 6,
 *    sysFtrNumCharEncodingFlags = charEncodingOnlySingleByte 1 /
 *    charEncodingHasDoubleByte|charEncodingLeftToRight 0x0A,
 *    TxtCharEncoding likewise, PrefGetPreference(prefCountry /
 *    prefLanguage) likewise. English mode = exactly the old values.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { JP_FONT_DATA } = require('../jpfont.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const B = (arr) => String.fromCharCode(...arr);
// 日本語 = 93FA 967B 8CEA; テスト = 8365 8358 8367; ｶ = B6 (halfwidth)
const NIHONGO = B([0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA]);
const JP_SETS = {};
for (const [name, s] of Object.entries(JP_FONT_DATA)) {
  JP_SETS[name] = { ...s, data: Buffer.from(s.glyphsB64, 'base64') };
}
function sjisJisIndex(lead, trail) {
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
function kanaBit(setName, kanaIdx, row, col) {
  const s = JP_SETS[setName];
  const base = kanaIdx * s.h * s.rowBytes + row * s.rowBytes;
  return ((s.data[base + (col >> 3)] >> (7 - (col & 7))) & 1) !== 0;
}

function makeOs(langType) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  if (langType !== undefined) {
    // Seed a stored-preference image exactly as PrefSetPreference
    // would have written it (language byte 10 + country byte 2 in
    // step). makeOs() with no argument leaves the factory image
    // untouched — Japanese since the user's 2026-12-03 order.
    const img = palm.sysPrefsBytes();
    img[10] = langType;
    img[2] = langType === 6 ? 13 : 23;
    palm.setSysPrefsBytes(img);
  }
  return { cpu, palm };
}
const ink = (palm, x, y) => palm._getVal(palm._screenTarget(), x, y) !== 0;
// Compare a rendered glyph cell against a source bitmap, pixel by pixel.
function glyphMatches(palm, setName, jisIdx, x0, y0, w, h) {
  for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
    if (ink(palm, x0 + col, y0 + row) !== jpBit(setName, jisIdx, row, col)) return false;
  }
  return true;
}

// ---------- rendering: Misaki (std), WinDrawChars path ----------
{
  const { palm } = makeOs(6);
  palm.fontID = 0;
  palm._drawTextColor(0, 0, NIHONGO);
  const topOff = 2; // ToDo 88: v130 BDF-baseline offset (9 - 6 = 3) minus the Misaki constant up-shift 1
  check('JP std: 日 renders from Misaki', glyphMatches(palm, 'misaki', sjisJisIndex(0x93, 0xFA), 0, topOff, 8, 8));
  check('JP std: 本 renders from Misaki at +8', glyphMatches(palm, 'misaki', sjisJisIndex(0x96, 0x7B), 8, topOff, 8, 8));
  check('JP std: 語 renders from Misaki at +16', glyphMatches(palm, 'misaki', sjisJisIndex(0x8C, 0xEA), 16, topOff, 8, 8));
  check('JP std: cell above the glyph (row 0) is background', !ink(palm, 3, 0) && !ink(palm, 3, 1));
}
// ---------- rendering: _drawText (transparent OS-UI path) ----------
{
  const { palm } = makeOs(6);
  palm._drawText(0, 20, NIHONGO, false);
  check('JP _drawText: 日 renders from Misaki', glyphMatches(palm, 'misaki', sjisJisIndex(0x93, 0xFA), 0, 20 + 2, 8, 8));
}
// ---------- rendering: halfwidth kana at half advance ----------
{
  const { palm } = makeOs(6);
  palm.fontID = 0;
  palm._drawTextColor(0, 0, B([0x93, 0xFA, 0xB6, 0x41])); // 日 ｶ A
  let ok = true;
  for (let row = 0; row < 8; row++) for (let col = 0; col < 4; col++) {
    if (ink(palm, 8 + col, 2 + row) !== kanaBit('misakiKana', 0xB6 - 0xA1, row, col)) ok = false; // ToDo 88: same uniform grid offset as full-width (whole set shifted up 1 from the v130 grid at +3)
  }
  check('JP std: halfwidth ｶ renders from Misaki JIS X 0201 at x=8, 4 wide', ok);
  check('JP std: string width 日ｶA = 8+4+5', palm._textWidth(B([0x93, 0xFA, 0xB6, 0x41])) === 17,
    palm._textWidth(B([0x93, 0xFA, 0xB6, 0x41])));
}
// ---------- rendering: Shinonome (large + largeBold) ----------
{
  const { palm } = makeOs(6);
  palm.fontID = 2;
  palm._drawTextColor(0, 2, B([0x96, 0x7B])); // 本 — drawn at y=2: the ToDo 89 offset is 0 (v130's +1 minus the Shinonome up-shift 1), so the glyph top sits at y=2
  check('JP large: 本 renders from Shinonome 12', glyphMatches(palm, 'shinonome', sjisJisIndex(0x96, 0x7B), 0, 2 + 0, 12, 12));
  const { palm: palm2 } = makeOs(6);
  palm2.fontID = 7;
  palm2._drawTextColor(0, 0, B([0x96, 0x7B])); // largeBold offset is +1 (ToDo 89), so the glyph top sits at y=1
  check('JP largeBold: 本 renders from Shinonome bold data', glyphMatches(palm2, 'shinonomeBold', sjisJisIndex(0x96, 0x7B), 0, 1, 12, 12));
}
// ---------- rendering: Misaki bold = counter-preserving smear ----------
// ToDo 155 (§4-226): the 1px smear lands only where a 2px gap
// follows and never in the cell's last column, so 1px counters
// stay open (the plain smear collapsed bold Japanese titles).
{
  const { palm } = makeOs(6);
  palm.fontID = 1;
  palm._drawTextColor(0, 0, B([0x93, 0xFA])); // 日
  const idx = sjisJisIndex(0x93, 0xFA);
  let ok = true;
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const expect = jpBit('misaki', idx, row, col) ||
      (col > 0 && col + 1 < 8 && jpBit('misaki', idx, row, col - 1) &&
        !jpBit('misaki', idx, row, col + 1));
    if (ink(palm, col, 2 + row) !== expect) ok = false;
  }
  check('JP bold: 日 renders from Misaki with the counter-preserving smear', ok);
}
// ---------- ASCII renders identically in both modes ----------
{
  const a = makeOs(0), b = makeOs(6);
  a.palm.fontID = 0; b.palm.fontID = 0;
  a.palm._drawTextColor(0, 0, 'Parm OS 123');
  b.palm._drawTextColor(0, 0, 'Parm OS 123');
  let same = true;
  for (let y = 0; y < 11; y++) for (let x = 0; x < 60; x++) if (ink(a.palm, x, y) !== ink(b.palm, x, y)) same = false;
  check('ASCII via WinDrawChars is pixel-identical EN vs JP', same);
  const c = makeOs(0), d = makeOs(6);
  c.palm._drawText(0, 0, 'Parm OS 123', false);
  d.palm._drawText(0, 0, 'Parm OS 123', false);
  same = true;
  for (let y = 0; y < 11; y++) for (let x = 0; x < 60; x++) if (ink(c.palm, x, y) !== ink(d.palm, x, y)) same = false;
  check('ASCII via _drawText is pixel-identical EN vs JP', same);
}
// ---------- English mode: SJIS bytes stay Latin (no substitution) ----------
{
  const { palm } = makeOs(0);
  palm.fontID = 0;
  palm._drawTextColor(0, 0, NIHONGO);
  check('EN std: SJIS bytes do NOT render as Misaki 日',
    !glyphMatches(palm, 'misaki', sjisJisIndex(0x93, 0xFA), 0, 3, 8, 8));
}

// ---------- measurement + wrap through the traps ----------
function strAddr(palm, cpu, bytes) {
  const addr = palm.heap.alloc(bytes.length + 1);
  bytes.forEach((b, i) => cpu.w8(addr + i, b));
  cpu.w8(addr + bytes.length, 0);
  return addr;
}
function trapMeasure(langType, fontID) {
  const { cpu, palm } = makeOs(langType);
  palm.fontID = fontID;
  const SP = 0x3000;
  const call = (trap, setup) => { cpu.a[7] = SP; setup(); palm.traps[trap](palm); return cpu.d[0]; };
  const addr = strAddr(palm, cpu, [0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA]);
  const charsWidth = () => call(0xA16B, () => { cpu.w32(SP, addr); cpu.w16(SP + 4, 6); });
  const lineWidth = () => call(0xA16E, () => { cpu.w32(SP, addr); cpu.w16(SP + 4, 6); });
  const wordWrap = (maxW) => call(0xA2D9, () => { cpu.w32(SP, addr); cpu.w16(SP + 4, maxW); });
  const fldWordWrap = (maxW) => call(0xA156, () => { cpu.w32(SP, addr); cpu.w16(SP + 4, maxW); });
  return { cpu, palm, charsWidth, lineWidth, wordWrap, fldWordWrap, addr };
}
{
  const m = trapMeasure(6, 0);
  check('JP FntCharsWidth(日本語) std = 24', m.charsWidth() === 24, m.charsWidth());
  check('JP FntLineWidth(日本語) std = 24', m.lineWidth() === 24, m.lineWidth());
  check('JP FntWordWrap(日本語, 20px) = 4 bytes (2 whole chars)', m.wordWrap(20) === 4, m.wordWrap(20));
  check('JP FntWordWrap(日本語, 16px) = 4 bytes', m.wordWrap(16) === 4, m.wordWrap(16));
  check('JP FntWordWrap(日本語, 15px) = 2 bytes (never splits a char)', m.wordWrap(15) === 2, m.wordWrap(15));
  check('JP FldWordWrap(日本語, 20px) = 4 bytes', m.fldWordWrap(20) === 4, m.fldWordWrap(20));
  const l = trapMeasure(6, 2);
  check('JP FntCharsWidth(日本語) large = 36', l.charsWidth() === 36, l.charsWidth());
  const e = trapMeasure(0, 0);
  check('EN FntCharsWidth of the same bytes is the Latin byte sum (unchanged)',
    e.charsWidth() === e.palm._textWidth(NIHONGO), e.charsWidth());
}
{
  // FntCharsInWidth: 日本語 in 20 px -> 4 bytes / 16 px / not-all-fit
  const { cpu, palm } = makeOs(6);
  palm.fontID = 0;
  const SP = 0x3000;
  const addr = strAddr(palm, cpu, [0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA]);
  const cell = palm.heap.alloc(16);
  cpu.a[7] = SP;
  cpu.w32(SP, addr); cpu.w32(SP + 4, cell); cpu.w32(SP + 8, cell + 4); cpu.w32(SP + 12, cell + 8);
  cpu.w16(cell, 20); cpu.w16(cell + 4, 6);
  palm.traps[0xA16D](palm);
  check('JP FntCharsInWidth(日本語, 20px): length 4, width 16, fits 0',
    cpu.r16(cell + 4) === 4 && cpu.r16(cell) === 16 && cpu.r8(cell + 8) === 0,
    'len=' + cpu.r16(cell + 4) + ' w=' + cpu.r16(cell) + ' fits=' + cpu.r8(cell + 8));
}
{
  // FntWCharWidth: a WChar carries the SJIS pair in one word.
  const { cpu, palm } = makeOs(6);
  palm.fontID = 0;
  cpu.a[7] = 0x3000;
  cpu.w16(0x3000, 0x93FA);
  palm.traps[0xA40C](palm);
  check('JP FntWCharWidth(0x93FA 日) = 8', cpu.d[0] === 8, cpu.d[0]);
  cpu.w16(0x3000, 0x00B6);
  palm.traps[0xA40C](palm);
  check('JP FntWCharWidth(0xB6 ｶ) = 4', cpu.d[0] === 4, cpu.d[0]);
}
{
  // Field segmentation: 10 kanji at 24 px -> lines of 3,3,3,1 chars,
  // every line starting on a character boundary.
  const { palm } = makeOs(6);
  const f = palm._font();
  const ten = B([0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA, 0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA, 0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA, 0x93, 0xFA]);
  const lines = palm._wrapFieldText(ten, 24, f);
  check('JP field wrap: 10 kanji @24px -> 4 lines', lines.length === 4, lines.length);
  check('JP field wrap: line starts on char boundaries (0,6,12,18)',
    JSON.stringify(lines.map(l => l.start)) === JSON.stringify([0, 6, 12, 18]),
    JSON.stringify(lines.map(l => l.start)));
  check('JP FldCalcFieldHeight count matches', palm._calcLines(ten, 24, f) === 4);
}

// ---------- identity: same probes, both modes ----------
function ftrGet(palm, cpu, num) {
  const SP = 0x3000, out = 0x3100;
  cpu.a[7] = SP;
  cpu.w32(SP, 0x70737973); // 'psys'
  cpu.w16(SP + 4, num);
  cpu.w32(SP + 6, out);
  palm.traps[0xA27B](palm);
  return cpu.r32(out);
}
function prefGet(palm, cpu, choice) {
  cpu.a[7] = 0x3000;
  cpu.w8(0x3000, choice);
  palm.traps[0xA2D1](palm);
  return cpu.d[0];
}
function txtCharEncoding(palm, cpu, ch) {
  cpu.a[7] = 0x3000;
  cpu.w16(0x3000, ch);
  cpu.d[2] = 14;
  palm.traps[0xA2AB](palm);
  return cpu.d[0];
}
{
  const en = makeOs(0), jp = makeOs(6);
  check('EN identity: encoding 3 / country 23 / language 0 / flags 1',
    ftrGet(en.palm, en.cpu, 11) === 3 && ftrGet(en.palm, en.cpu, 5) === 23 &&
    ftrGet(en.palm, en.cpu, 6) === 0 && ftrGet(en.palm, en.cpu, 16) === 1);
  check('JP identity: encoding 8 (charEncodingCP932) / country 13 (cJapan) / language 6 (lJapanese) / flags 0x0A',
    ftrGet(jp.palm, jp.cpu, 11) === 8 && ftrGet(jp.palm, jp.cpu, 5) === 13 &&
    ftrGet(jp.palm, jp.cpu, 6) === 6 && ftrGet(jp.palm, jp.cpu, 16) === 0x0A,
    [11, 5, 6, 16].map(n => ftrGet(jp.palm, jp.cpu, n)).join(','));
  // ToDo 340: TxtCharEncoding answers the minimum encoding for
  // the character (SDK TextMgr.h), not the machine encoding:
  // ASCII is 1 in both modes, a Japanese WChar is 8 in JP mode,
  // a Palm Latin extended letter is 3 in EN mode.
  check('TxtCharEncoding: minimum encoding per character',
    txtCharEncoding(en.palm, en.cpu, 0x41) === 1 &&
    txtCharEncoding(jp.palm, jp.cpu, 0x41) === 1 &&
    txtCharEncoding(jp.palm, jp.cpu, 0x93FA) === 8 &&
    txtCharEncoding(en.palm, en.cpu, 0xE9) === 3);
  check('PrefGetPreference: prefCountry 23/13, prefLanguage 0/6',
    prefGet(en.palm, en.cpu, 1) === 23 && prefGet(jp.palm, jp.cpu, 1) === 13 &&
    prefGet(en.palm, en.cpu, 48) === 0 && prefGet(jp.palm, jp.cpu, 48) === 6);
}
// ---------- PrefSetPreference(prefLanguage) round-trip ----------
{
  const { cpu, palm } = makeOs(0);
  const SP = 0x3000;
  cpu.a[7] = SP;
  cpu.w16(SP, 48 << 8); // choice (byte enum in the high byte)
  cpu.w32(SP + 2, 6);   // value = lJapanese
  palm.traps[0xA2D2](palm);
  check('PrefSetPreference(prefLanguage, lJapanese): store byte 10 = 6, country byte = 13',
    palm.sysPrefsBytes()[10] === 6 && palm.sysPrefsBytes()[2] === 13,
    'b10=' + palm.sysPrefsBytes()[10] + ' b2=' + palm.sysPrefsBytes()[2]);
  check('... and the OS is in Japanese mode immediately (no reload)',
    palm._langEntry().sjis === true && palm._textWidth(NIHONGO) === 24);
  cpu.w32(SP + 2, 0); // back to lEnglish
  palm.traps[0xA2D2](palm);
  check('PrefSetPreference(prefLanguage, lEnglish): byte 10 = 0, country byte = 23, EN behavior',
    palm.sysPrefsBytes()[10] === 0 && palm.sysPrefsBytes()[2] === 23 && palm._langEntry().sjis === false);
  // A fresh instance seeded with the exported image (the page's
  // localStorage path) comes up in the stored mode; no seed = the
  // factory default, which is Japanese since the user's 2026-12-03
  // order (English through v129 — this pin was updated with it).
  const img = palm.sysPrefsBytes(); img[10] = 6;
  const fresh = makeOs(0);
  fresh.palm.setSysPrefsBytes(img);
  check('seeded image -> Japanese mode on a fresh instance', fresh.palm._langEntry().language === 6);
  check('default (no setting) is Japanese (user order 2026-12-03)', makeOs().palm._langEntry().language === 6);
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
