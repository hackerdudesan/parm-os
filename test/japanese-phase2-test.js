'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
/*
 * ToDo 8 phase 2 (§4-172) — Japanese EDITING semantics. Phase 1
 * (display) and phase 3 (input) shipped earlier; this file pins
 * the phase-2 remainder, point by point:
 *
 *  1. Field editing: the pen hit test, the left/right arrow keys
 *     and the up/down column all move per CHARACTER in Japanese
 *     mode (a double-byte char is one step of the full-width
 *     advance, a halfwidth kana one half-width step), and
 *     app-supplied offsets (FldSetInsPtPosition / FldSetSelection)
 *     snap to inter-character boundaries. Before the fix the pen
 *     walk used Latin widths byte-wise, the arrows stepped 1 byte,
 *     and offsets landed inside double-byte characters.
 *  2. Collation: TxtCompare / TxtCaselessCompare implement the
 *     documented Text Manager semantics (SDK Reference, Text
 *     Manager): "In certain character encodings (such as Shift
 *     JIS), one character may be accurately represented as either
 *     a single-byte character or a multi-byte character.
 *     TxtCompare accurately matches a single-byte character with
 *     its multi-byte equivalent" — so ｶ (halfwidth, 1 byte) equals
 *     カ (full-width, 2 bytes) and the match lengths differ.
 *  3. Find: TxtFindString is documented as a CASE-INSENSITIVE
 *     search returning the match offset and the length of the
 *     matching text (0/0 when not found); FindStrInStr is
 *     documented as Boolean FindStrInStr(Char const*, Char const*,
 *     UInt16 *posP), a "case-blind partial word search" that
 *     "matches the beginnings of words only". Both match per
 *     character — never across a double-byte boundary.
 *  4. Lm/Om: the locale follows the active language (ja/JP in
 *     Japanese mode, en/US in English mode) instead of the
 *     hard-coded enUS stub; LmGetNumLocales counts all locales
 *     (enUS/jaJP/deDE since ToDo 599-4, +frFR/itIT since 599-21/22).
 *  5. Kinsoku (JIS X 4051): a wrapped line may not start with a
 *     closing/prohibited character (、。・）」 small kana, ー …)
 *     nor end with an opening bracket; checked through the wrap
 *     traps and the field segmentation (see also the updated
 *     japanese-wordwrap-test.js pins).
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');

let pass = 0, fail = 0; const fails = [];
function chk(name, cond, extra) { if (cond) { pass++; } else { fail++; fails.push(name + (extra !== undefined ? ' got=' + JSON.stringify(extra) : '')); } }

function makeOs(langType) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const img = palm.sysPrefsBytes();
  img[10] = langType; // 0 = English, 6 = Japanese
  img[2] = langType === 6 ? 13 : 23;
  palm.setSysPrefsBytes(img);
  return { cpu, palm };
}
const SP = 0x3000;
const B = (arr) => String.fromCharCode(...arr);
const NIHONGO = B([0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA]); // 日本語
const KA_FW = B([0x83, 0x4A]);   // カ full-width
const KA_HW = B([0xB6]);         // ｶ halfwidth
function strAddr(palm, cpu, s) {
  const addr = palm.heap.alloc(s.length + 1);
  for (let i = 0; i < s.length; i++) cpu.w8(addr + i, s.charCodeAt(i));
  cpu.w8(addr + s.length, 0);
  return addr;
}

// ---------- 1. Field editing ----------
{
  const { palm } = makeOs(6);
  const mkField = (text) => ({
    type: 0, id: 1, font: 0, attr: 0x2000, // editable, multi-line (no 0x1000)
    bounds: { x: 0, y: 0, w: 100, h: 33 }, fieldText: text, insPt: 0, selFirst: 0, selLast: 0, scrollPos: 0,
  });
  const form = { objects: [], drawn: false, focusObj: null };
  const pen = (o, x, y) => palm._fldHandleEvent(o, form, { eType: 1, x, y });
  const key = (o, chr) => palm._fldHandleEvent(o, form, { eType: 4, word8: chr });

  // Pen hit test, std font: 日本語 = 3 chars x 8 px. Tapping in the
  // second half of 語 (x=20) places the caret after it (byte 6);
  // the Latin walk placed it at byte 4 (inside 語 / after 本 at a
  // Latin-width position).
  let o = mkField(NIHONGO); form.objects = [o];
  pen(o, 20, 0); chk('pen: tap in 2nd half of 語 -> insPt 6 (end)', o.insPt === 6, o.insPt);
  o = mkField(NIHONGO); pen(o, 13, 0);
  chk('pen: tap in 2nd half of 本 -> insPt 4', o.insPt === 4, o.insPt);
  o = mkField(NIHONGO); pen(o, 9, 0);
  chk('pen: tap in 1st half of 本 -> insPt 2', o.insPt === 2, o.insPt);
  o = mkField(KA_HW + KA_HW); pen(o, 5, 0); // halfwidth: 4 px each
  chk('pen: halfwidth kana tap x=5 -> insPt 1', o.insPt === 1, o.insPt);
  o = mkField(KA_HW + KA_HW); pen(o, 7, 0);
  chk('pen: halfwidth kana tap x=7 -> insPt 2', o.insPt === 2, o.insPt);

  // Arrow keys step whole characters.
  o = mkField(NIHONGO); o.insPt = 0;
  key(o, 0x1D); chk('right arrow: 0 -> 2 (one char)', o.insPt === 2, o.insPt);
  key(o, 0x1D); key(o, 0x1D); chk('right arrow x3: -> 6 (end)', o.insPt === 6, o.insPt);
  key(o, 0x1C); chk('left arrow: 6 -> 4 (one char)', o.insPt === 4, o.insPt);

  // Backspace / forward delete already removed whole chars
  // (phase-2 helpers); pin them alongside.
  o = mkField(NIHONGO); o.insPt = 4; key(o, 0x08);
  chk('backspace removes 本 whole', palm._fldText(o) === B([0x93, 0xFA, 0x8C, 0xEA]) && o.insPt === 2, palm._fldText(o).length);
  o = mkField(NIHONGO); o.insPt = 2; key(o, 0x7F);
  chk('forward delete removes 本 whole', palm._fldText(o) === B([0x93, 0xFA, 0x8C, 0xEA]) && o.insPt === 2, palm._fldText(o).length);

  // Up/down keep the CHARACTER column across mixed lines:
  // line1 "ab日本語" (bytes 0..7), line2 "日本語ab" — caret after
  // 3 chars of line 1 (byte 4, after 日) must land after 3 chars
  // of line 2 (byte 6, after 語), not at byte 4 (inside 語).
  const mixed = 'ab' + NIHONGO + '\n' + NIHONGO + 'ab';
  o = mkField(mixed); o.bounds = { x: 0, y: 0, w: 160, h: 33 }; o.insPt = 4;
  key(o, 0x1F); chk('down arrow: char column 3 -> byte 15 (line2 start 9 + 6)', o.insPt === 15, o.insPt);
  key(o, 0x1E); chk('up arrow: back to byte 4', o.insPt === 4, o.insPt);

  // Offset snapping (helper level; the traps route through it).
  o = mkField(NIHONGO);
  chk('snap: offset 3 (inside 本) -> 2', palm._fldSnapOffset(o, 3) === 2, palm._fldSnapOffset(o, 3));
  chk('snap: offset 4 (boundary) -> 4', palm._fldSnapOffset(o, 4) === 4);
  chk('snap: offset 99 clamps to 6', palm._fldSnapOffset(o, 99) === 6);
  const en = makeOs(0).palm; const eo = mkField('abcd');
  chk('snap: English mode is identity', en._fldSnapOffset(eo, 3) === 3);
}

// ---------- 2. Collation (TxtCompare / TxtCaselessCompare) ----------
{
  const { cpu, palm } = makeOs(6);
  const cmpTrap = (sel, s1, s2) => {
    const p1 = strAddr(palm, cpu, s1), p2 = strAddr(palm, cpu, s2);
    const c1 = palm.heap.alloc(4), c2 = palm.heap.alloc(4);
    cpu.a[7] = SP; cpu.d[2] = sel;
    cpu.w32(SP, p1); cpu.w16(SP + 4, s1.length); cpu.w32(SP + 6, c1);
    cpu.w32(SP + 10, p2); cpu.w16(SP + 14, s2.length); cpu.w32(SP + 16, c2);
    palm.traps[0xA2AB](palm);
    return { r: cpu.d[0] | 0, m1: cpu.r16(c1), m2: cpu.r16(c2) };
  };
  let r = cmpTrap(20, KA_HW, KA_FW); // ｶ vs カ
  chk('TxtCompare: halfwidth ｶ < full-width カ (secondary order, ToDo 394 measured)', r.r === -1, r);
  chk('TxtCompare: secondary difference not in match lengths', r.m1 === 0 && r.m2 === 0, r);
  r = cmpTrap(20, B([0x93, 0xFA]), B([0x96, 0x7B])); // 日 vs 本
  chk('TxtCompare: 日 < 本 (JIS order)', r.r === -1 && r.m1 === 0 && r.m2 === 0, r);
  r = cmpTrap(20, 'Abc', 'abc');
  chk('TxtCompare: case-sensitive (Abc < abc)', r.r === -1, r);
  r = cmpTrap(21, 'Abc', 'aBc');
  chk('TxtCaselessCompare: ASCII case folds', r.r === 0 && r.m1 === 3 && r.m2 === 3, r);
  r = cmpTrap(21, KA_HW + 'a', KA_FW + 'A');
  chk('TxtCaselessCompare: kana equivalence + case fold together', r.r === 0 && r.m1 === 2 && r.m2 === 3, r);
  r = cmpTrap(20, NIHONGO, NIHONGO + B([0x82, 0xC5])); // 日本語 vs 日本語で
  chk('TxtCompare: prefix sorts first, match = full prefix', r.r === -1 && r.m1 === 6 && r.m2 === 6, r);
  chk('_txtCompare agrees (sort comparator)', palm._txtCompare(KA_HW, KA_FW, false) === -1 && palm._txtCompare('b', 'a', true) === 1);
  const en = makeOs(0);
  chk('EN mode: byte collation unchanged', en.palm._txtCompare('abc', 'abd', false) === -1 && en.palm._txtCompare('a', 'A', true) === 0);
}

// ---------- 3. Find (TxtFindString / FindStrInStr) ----------
{
  const { cpu, palm } = makeOs(6);
  const txtFind = (src, tgt) => {
    const p1 = strAddr(palm, cpu, src), p2 = strAddr(palm, cpu, tgt);
    const posP = palm.heap.alloc(8), lenP = palm.heap.alloc(4);
    cpu.w32(posP, 0xEEEE); cpu.w16(lenP, 0xEEEE);
    cpu.a[7] = SP; cpu.d[2] = 11;
    cpu.w32(SP, p1); cpu.w32(SP + 4, p2); cpu.w32(SP + 8, posP); cpu.w32(SP + 12, lenP);
    palm.traps[0xA2AB](palm);
    return { found: cpu.d[0], pos: cpu.r32(posP), len: cpu.r16(lenP) };
  };
  const findStr = (src, tgt) => {
    const p1 = strAddr(palm, cpu, src), p2 = strAddr(palm, cpu, tgt);
    const posP = palm.heap.alloc(4); cpu.w16(posP, 0xEEEE);
    cpu.a[7] = SP; cpu.w32(SP, p1); cpu.w32(SP + 4, p2); cpu.w32(SP + 8, posP);
    palm.traps[0xA26A](palm);
    return { found: cpu.d[0], pos: cpu.r16(posP) };
  };
  let r = txtFind(B([0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA, 0x82, 0xCC]), B([0x8C, 0xEA, 0x82, 0xCC])); // 日本語の <- 語の
  chk('TxtFindString: Japanese target found at byte 4, len 4', r.found === 1 && r.pos === 4 && r.len === 4, r);
  r = txtFind('xxAbCxx', 'aBc');
  chk('TxtFindString: case-insensitive (documented)', r.found === 1 && r.pos === 2 && r.len === 3, r);
  r = txtFind(B([0x83, 0x65, 0x83, 0x58, 0x83, 0x67]), B([0xFA, 0x96])); // テスト, target = trail bytes of 日/本 — must NOT match across boundaries
  chk('TxtFindString: no match across a character boundary', r.found === 0 && r.pos === 0 && r.len === 0, r);
  r = txtFind('hello', 'xyz');
  chk('TxtFindString: not found zeroes pos/len (documented)', r.found === 0 && r.pos === 0 && r.len === 0, r);
  r = txtFind(KA_FW + KA_FW, KA_HW); // カカ <- ｶ
  chk('TxtFindString: halfwidth target matches full-width text, len = source bytes (2)', r.found === 1 && r.pos === 0 && r.len === 2, r);
  r = findStr('the quick fox', 'QUICK');
  chk('FindStrInStr: word-beginning, case-blind -> true, pos 4', r.found === 1 && r.pos === 4, r);
  r = findStr('the quick fox', 'uick');
  chk('FindStrInStr: Japanese mode every boundary is a word beginning (ToDo 394 measured)', r.found === 1 && r.pos === 5, r);
  r = findStr(B([0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA]), B([0x96, 0x7B])); // 日本語 <- 本 (JP: any char boundary is a word beginning)
  chk('FindStrInStr: Japanese char-boundary match -> true, pos 2', r.found === 1 && r.pos === 2, r);
  r = findStr(B([0x93, 0xFA, 0x96, 0x7B]), B([0xFA, 0x96]));
  chk('FindStrInStr: cross-boundary bytes -> false', r.found === 0, r);
}

// ---------- 4. Lm/Om locale strings ----------
{
  const call = (palm, cpu, trap, sel, setup) => {
    cpu.a[7] = SP; cpu.d[2] = sel; setup();
    palm.traps[trap](palm);
    return cpu.d[0] | 0;
  };
  const readLoc = (cpu, p) => String.fromCharCode(cpu.r8(p), cpu.r8(p + 1), cpu.r8(p + 2), cpu.r8(p + 3));
  for (const [lang, want, country, tz] of [[6, 'jaJP', '\x93\xfa\x96{', 540], [0, 'enUS', 'United States', -300]]) {
    const { cpu, palm } = makeOs(lang);
    const buf = palm.heap.alloc(32);
    call(palm, cpu, 0xA3AF, 4, () => cpu.w32(SP, buf)); // OmGetCurrentLocale
    chk(`OmGetCurrentLocale (${want})`, readLoc(cpu, buf) === want, readLoc(cpu, buf));
    call(palm, cpu, 0xA3AF, 6, () => cpu.w32(SP, buf)); // OmGetSystemLocale
    chk(`OmGetSystemLocale (${want})`, readLoc(cpu, buf) === want, readLoc(cpu, buf));
    const n = call(palm, cpu, 0xA40A, 1, () => {}); // LmGetNumLocales
    chk('LmGetNumLocales = 6 (enUS + jaJP + deDE + frFR + itIT + esES, ToDo 599-32)', n === 6, n);
    // LmLocaleToIndex for both locales
    const locP = strAddr(palm, cpu, ''); const idxP = palm.heap.alloc(4);
    cpu.w8(locP, want.charCodeAt(0)); cpu.w8(locP + 1, want.charCodeAt(1)); cpu.w8(locP + 2, want.charCodeAt(2)); cpu.w8(locP + 3, want.charCodeAt(3)); cpu.w8(locP + 4, 0);
    const err = call(palm, cpu, 0xA40A, 2, () => { cpu.w32(SP, locP); cpu.w32(SP + 4, idxP); });
    chk(`LmLocaleToIndex (${want}) -> err 0, index ${lang === 6 ? 1 : 0}`, err === 0 && cpu.r16(idxP) === (lang === 6 ? 1 : 0), { err, idx: cpu.r16(idxP) });
    // LmGetLocaleSetting: locale struct + country name + time zone for the CURRENT locale index
    const curIdx = lang === 6 ? 1 : 0;
    call(palm, cpu, 0xA40A, 3, () => { cpu.w16(SP, curIdx); cpu.w16(SP + 4, 1); cpu.w32(SP + 6, buf); cpu.w16(SP + 10, 32); });
    chk(`LmGetLocaleSetting lmChoiceLocale (${want})`, readLoc(cpu, buf) === want, readLoc(cpu, buf));
    call(palm, cpu, 0xA40A, 3, () => { cpu.w16(SP, curIdx); cpu.w16(SP + 4, 5); cpu.w32(SP + 6, buf); cpu.w16(SP + 10, 32); });
    chk(`LmGetLocaleSetting country name (${country})`, palm.readStr(buf) === country, palm.readStr(buf));
    call(palm, cpu, 0xA40A, 3, () => { cpu.w16(SP, curIdx); cpu.w16(SP + 4, 10); cpu.w32(SP + 6, buf); cpu.w16(SP + 10, 32); });
    chk(`LmGetLocaleSetting time zone (${tz})`, ((cpu.r16(buf) << 16) >> 16) === tz, cpu.r16(buf));
    // OmLocaleToOverlayDBName with NULL locale uses the current locale
    const baseP = strAddr(palm, cpu, 'MemoDB'); const outP = palm.heap.alloc(32);
    call(palm, cpu, 0xA3AF, 2, () => { cpu.w32(SP, baseP); cpu.w16(SP + 4, 32); cpu.w32(SP + 6, 0); cpu.w32(SP + 10, outP); });
    chk(`OmLocaleToOverlayDBName NULL locale -> MemoDB_${want}`, palm.readStr(outP) === 'MemoDB_' + want, palm.readStr(outP));
    // OmGetIndexedLocale enumerates both
    call(palm, cpu, 0xA3AF, 5, () => { cpu.w16(SP, 1); cpu.w32(SP + 2, buf); });
    chk('OmGetIndexedLocale(1) = jaJP', readLoc(cpu, buf) === 'jaJP', readLoc(cpu, buf));
  }
}

// ---------- 5. Kinsoku ----------
{
  const { cpu, palm } = makeOs(6);
  palm.fontID = 0; // std: JP advance 8 px
  const wrapTrap = (bytes, maxW) => {
    const addr = strAddr(palm, cpu, B(bytes));
    cpu.a[7] = SP; cpu.w32(SP, addr); cpu.w16(SP + 4, maxW);
    palm.traps[0xA156](palm); // FldWordWrap
    return cpu.d[0];
  };
  // "あいうえ。" in 32 px = 4 chars fit; the 5th (。) may not start
  // a line, so line 1 is あいう (24 px, 6 bytes), not あいうえ.
  const AIUEO = [0x82, 0xA0, 0x82, 0xA2, 0x82, 0xA4, 0x82, 0xA6, 0x81, 0x42];
  chk('kinsoku: line ending before 。 pulls え down (n=6)', wrapTrap(AIUEO, 32) === 6, wrapTrap(AIUEO, 32));
  // "あ（いう" — （ may not END a line: maxW 16 fits あ（ but the
  // break must fall before （ (n=2).
  const AKAKKO = [0x82, 0xA0, 0x81, 0x69, 0x82, 0xA2, 0x82, 0xA4];
  chk('kinsoku: （ does not end a line (n=2)', wrapTrap(AKAKKO, 16) === 2, wrapTrap(AKAKKO, 16));
  // Small kana: "あいうっ" maxW 24 fits あいう but っ may not start
  // a line -> n=4 (あい).
  const AIUTSU = [0x82, 0xA0, 0x82, 0xA2, 0x82, 0xA4, 0x82, 0xC1];
  chk('kinsoku: small っ does not start a line (n=4)', wrapTrap(AIUTSU, 24) === 4, wrapTrap(AIUTSU, 24));
  // Field segmentation obeys the same rules and still reassembles.
  const s = B(AIUEO);
  const lines = palm._wrapFieldText(s, 32, palm._font());
  chk('kinsoku field: lines are [あいう, え。]',
    lines.length === 2 && lines[0].text === B(AIUEO.slice(0, 6)) && lines[1].text === B(AIUEO.slice(6)), lines.map(l => l.text.length));
  chk('kinsoku field: texts reassemble', lines.map(l => l.text).join('') === s);
  // Control: no kinsoku char involved -> unchanged fit.
  chk('kinsoku control: plain text wraps at the fit (n=8)', wrapTrap([0x82, 0xA0, 0x82, 0xA2, 0x82, 0xA4, 0x82, 0xA6, 0x82, 0xA8], 32) === 8);
}

console.log('japanese-phase2: ' + pass + ' pass, ' + fail + ' fail');
for (const f of fails) console.log('  FAIL ' + f);
process.exit(fail ? 1 : 0);
