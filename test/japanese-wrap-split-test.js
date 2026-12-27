// ToDo 83 pin test — Japanese line wrapping must never split a
// double-byte character, and every line-end decision must follow
// FntCharsInWidth semantics. Documented prototype (SDK 5r4 Font.h):
//   void FntCharsInWidth(Char const *string, Int16 *stringWidthP,
//                        Int16 *stringLengthP, Boolean *fitWithinWidth)
// stringWidthP / stringLengthP are in/out: on entry the maximum width
// and the maximum length (in BYTES); on return the width and byte
// length of the prefix that fits. Palm OS API Reference: "Find the
// number of characters in a string that fit within a passed width.
// Spaces at the end of a string are ignored and removed." (The
// returned width & length never include trailing spaces/tabs, and
// the string counts as fitting when only trailing whitespace
// overflows.)
//
// Defects pinned here (all reproduced on the v127 build):
//  A. FntCharsInWidth consumes a lone SJIS lead byte when the byte
//     length cap cuts a character in half (returns a split char).
//  B. FntCharsInWidth returns trailing spaces in length/width.
//  C. FntWordWrap / FldWordWrap measure in stdFont (Misaki 8 px) even
//     when the current font is Large (Shinonome 12 px) — lines are
//     laid out ~1.5x too wide and glyphs are cut at the field edge
//     (the user's phone screenshot: J-DOC reader, Large font).
//  D. FntWidthToOffset walks byte-wise with Latin widths in Japanese
//     mode: offsets land mid-character and truncWidth is wrong.
//  E. WinDrawTruncChars drops BYTES while truncating, stranding an
//     SJIS lead byte that then draws as a wrong Latin glyph.
'use strict';
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');

let pass = 0, fail = 0; const fails = [];
function chk(name, cond, extra) { if (cond) { pass++; } else { fail++; fails.push(name + (extra !== undefined ? ' got=' + JSON.stringify(extra) : '')); } }

function makeOs(langType) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  if (langType) {
    const img = palm.sysPrefsBytes();
    img[10] = langType; // 0 = English, 6 = Japanese
    palm.setSysPrefsBytes(img);
  }
  return { cpu, palm };
}
const SP = 0x3000;
function strAddr(palm, cpu, bytes) {
  const addr = palm.heap.alloc(bytes.length + 1);
  bytes.forEach((b, i) => cpu.w8(addr + i, b));
  cpu.w8(addr + bytes.length, 0);
  return addr;
}
function charsInWidth(palm, cpu, bytes, maxW, maxLen) {
  const addr = strAddr(palm, cpu, bytes);
  const cell = palm.heap.alloc(16);
  cpu.a[7] = SP;
  cpu.w32(SP, addr); cpu.w32(SP + 4, cell); cpu.w32(SP + 8, cell + 4); cpu.w32(SP + 12, cell + 8);
  cpu.w16(cell, maxW); cpu.w16(cell + 4, maxLen); cpu.w8(cell + 8, 0xEE);
  palm.traps[0xA16D](palm);
  return { len: cpu.r16(cell + 4), w: cpu.r16(cell), fits: cpu.r8(cell + 8) };
}
function wrapTrap(palm, cpu, trap, bytes, maxW) {
  const addr = strAddr(palm, cpu, bytes);
  cpu.a[7] = SP; cpu.w32(SP, addr); cpu.w16(SP + 4, maxW);
  palm.traps[trap](palm);
  return cpu.d[0];
}
function txtTrap(palm, cpu, sel, bytes, maxW) {
  const addr = strAddr(palm, cpu, bytes);
  cpu.a[7] = SP; cpu.d[2] = sel; cpu.w32(SP, addr); cpu.w32(SP + 4, maxW);
  palm.traps[0xA2AB](palm);
  return cpu.d[0];
}
function widthToOffset(palm, cpu, bytes, len, px) {
  const addr = strAddr(palm, cpu, bytes);
  const cell = palm.heap.alloc(16);
  cpu.a[7] = SP;
  cpu.w32(SP, addr); cpu.w16(SP + 4, len); cpu.w16(SP + 6, px);
  cpu.w32(SP + 8, cell); cpu.w32(SP + 12, cell + 4);
  cpu.w8(cell, 0xEE); cpu.w16(cell + 4, 0xEEEE);
  palm.traps[0xA34E](palm);
  return { off: cpu.d[0], tw: cpu.r16(cell + 4), lead: cpu.r8(cell) };
}

const NIHONGO = [0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA]; // 日本語 (3 chars, 6 bytes)
const SENT = [ // 日本語のテキストです。これはテストです。 (20 chars, 40 bytes)
  0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA, 0x82, 0xCC, 0x83, 0x65, 0x83, 0x4C,
  0x83, 0x58, 0x83, 0x67, 0x82, 0xC5, 0x82, 0xB7, 0x81, 0x42, 0x82, 0xB1,
  0x82, 0xEA, 0x82, 0xCD, 0x83, 0x65, 0x83, 0x58, 0x83, 0x67, 0x82, 0xC5,
  0x82, 0xB7, 0x81, 0x42];
const SENTSTR = String.fromCharCode(...SENT);

// ---------- A/B: FntCharsInWidth atomicity + trailing spaces (std font) ----------
{
  const { cpu, palm } = makeOs(6);
  palm.fontID = 0;
  let r = charsInWidth(palm, cpu, NIHONGO, 100, 5); // length cap cuts 語 in half
  chk('A1 cap mid-char: len backs off to 4', r.len === 4, r);
  chk('A1 cap mid-char: width excludes split char (16)', r.w === 16, r);
  chk('A1 cap mid-char: fits=0', r.fits === 0, r);
  r = charsInWidth(palm, cpu, NIHONGO, 100, 4); // cap exactly on a boundary
  chk('A2 cap on boundary: len 4', r.len === 4, r);
  chk('A2 cap on boundary: fits=1 (all chars within the stated length fit)', r.fits === 1, r);
  r = charsInWidth(palm, cpu, NIHONGO, 20, 6); // width cap between chars
  chk('A3 width cap: len 4 / w 16 / fits 0', r.len === 4 && r.w === 16 && r.fits === 0, r);
  r = charsInWidth(palm, cpu, NIHONGO, 24, 6); // exact fit
  chk('A4 exact fit: len 6 / w 24 / fits 1', r.len === 6 && r.w === 24 && r.fits === 1, r);
  r = charsInWidth(palm, cpu, [0xB6], 100, 1); // halfwidth kana is a 1-byte char
  chk('A5 halfwidth kana: len 1 / w 4 / fits 1', r.len === 1 && r.w === 4 && r.fits === 1, r);
  r = charsInWidth(palm, cpu, [0x41, 0x93], 100, 2); // 'A' + lone lead byte at the cap
  chk('A6 trailing lone lead: len 1 / w 5 / fits 0', r.len === 1 && r.w === 5 && r.fits === 0, r);
  r = charsInWidth(palm, cpu, NIHONGO.concat([0x20]), 100, 7); // trailing space removed (documented)
  chk('B1 trailing space: len 6 / w 24 / fits 1', r.len === 6 && r.w === 24 && r.fits === 1, r);
  r = charsInWidth(palm, cpu, NIHONGO.concat([0x20, 0x20, 0x20]), 24, 9); // only spaces overflow
  chk('B2 spaces-only overflow still fits: len 6 / w 24 / fits 1', r.len === 6 && r.w === 24 && r.fits === 1, r);
  const abSp = palm._textWidth('ab ', palm._font()); // mid-string space is NOT stripped
  r = charsInWidth(palm, cpu, [0x61, 0x62, 0x20, 0x63, 0x64], abSp, 5);
  chk('B3 mid-string space kept: len 3 / fits 0', r.len === 3 && r.fits === 0, r);
}

// ---------- control: FntCharsInWidth already honors the current font ----------
{
  const { cpu, palm } = makeOs(6);
  palm.fontID = 2; // largeFont: 12 px per JP char
  const r = charsInWidth(palm, cpu, NIHONGO, 24, 6);
  chk('B4 FntCharsInWidth at large font: len 4 / w 24 / fits 0', r.len === 4 && r.w === 24 && r.fits === 0, r);
}

// ---------- C: wrap traps must measure in the CURRENT font ----------
{
  const { cpu, palm } = makeOs(6);
  palm.fontID = 2; // large: 日本語 = 36 px; maxW 24 fits 2 chars = 4 bytes
  chk('C1 FntWordWrap large maxW=24 -> 4', wrapTrap(palm, cpu, 0xA2D9, NIHONGO, 24) === 4, wrapTrap(palm, cpu, 0xA2D9, NIHONGO, 24));
  chk('C2 FldWordWrap large maxW=24 -> 4', wrapTrap(palm, cpu, 0xA156, NIHONGO, 24) === 4, wrapTrap(palm, cpu, 0xA156, NIHONGO, 24));
  // ToDo 409: TxtGetWordWrapOffset / TxtGetTruncationOffset take a
  // BYTE offset (SDK TextMgr.h), not a pixel width; the old checks
  // here pinned the pixel misreading. Byte budget 5 in 日本語
  // (6 bytes) breaks/truncates at the character boundary 4,
  // whatever the current font is.
  chk('C3 TxtGetWordWrapOffset byte offset 5 -> 4', txtTrap(palm, cpu, 30, NIHONGO, 5) === 4, txtTrap(palm, cpu, 30, NIHONGO, 5));
  chk('C4 TxtGetTruncationOffset byte budget 5 -> 4', txtTrap(palm, cpu, 23, NIHONGO, 5) === 4, txtTrap(palm, cpu, 23, NIHONGO, 5));
  palm.fontID = 0; // std control: 8 px/char, maxW 24 fits 3 chars = 6 bytes
  chk('C5 FntWordWrap std maxW=24 -> 6', wrapTrap(palm, cpu, 0xA2D9, NIHONGO, 24) === 6, wrapTrap(palm, cpu, 0xA2D9, NIHONGO, 24));
  chk('C6 FldWordWrap std maxW=24 -> 6', wrapTrap(palm, cpu, 0xA156, NIHONGO, 24) === 6, wrapTrap(palm, cpu, 0xA156, NIHONGO, 24));
  palm.fontID = 1; // boldFont: Misaki smear, still 8 px advance
  chk('C7 FntWordWrap bold maxW=24 -> 6', wrapTrap(palm, cpu, 0xA2D9, NIHONGO, 24) === 6, wrapTrap(palm, cpu, 0xA2D9, NIHONGO, 24));
}

// ---------- D: FntWidthToOffset is token-atomic in Japanese mode ----------
{
  const { cpu, palm } = makeOs(6);
  palm.fontID = 0;
  let r = widthToOffset(palm, cpu, NIHONGO, 6, 7);
  chk('D1 px=7 -> off 0 / tw 0', r.off === 0 && r.tw === 0, r);
  r = widthToOffset(palm, cpu, NIHONGO, 6, 8);
  chk('D2 px=8 -> off 2 / tw 8', r.off === 2 && r.tw === 8, r);
  r = widthToOffset(palm, cpu, NIHONGO, 6, 16);
  chk('D3 px=16 -> off 4 / tw 16', r.off === 4 && r.tw === 16, r);
  r = widthToOffset(palm, cpu, NIHONGO, 6, 24);
  chk('D4 px=24 -> off 6 / tw 24', r.off === 6 && r.tw === 24, r);
  r = widthToOffset(palm, cpu, NIHONGO, 6, 100);
  chk('D5 px=100 -> off 6 / tw 24', r.off === 6 && r.tw === 24, r);
  r = widthToOffset(palm, cpu, NIHONGO, 5, 100); // length cap cuts 語 in half
  chk('D6 len cap mid-char -> off 4 / tw 16', r.off === 4 && r.tw === 16, r);
  palm.fontID = 2;
  r = widthToOffset(palm, cpu, NIHONGO, 6, 36);
  chk('D7 large px=36 -> off 6 / tw 36', r.off === 6 && r.tw === 36, r);
  // App-style wrap loop (how DOC readers wrap with FntWidthToOffset):
  // every cut must be on a character boundary, no line may exceed
  // maxW, and the pieces must reassemble into the original string.
  const wrapLoop = (fontId, maxW) => {
    palm.fontID = fontId;
    let rest = SENT.slice(), lines = [];
    let guard = 0;
    while (rest.length && guard++ < 50) {
      const rr = widthToOffset(palm, cpu, rest, rest.length, maxW);
      if (rr.off <= 0) return { ok: false, why: 'zero offset with ' + rest.length + ' bytes left' };
      if (rr.off % 2 !== 0) return { ok: false, why: 'mid-char offset ' + rr.off };
      const lineStr = String.fromCharCode(...rest.slice(0, rr.off));
      if (palm._textWidth(lineStr, palm._font()) > maxW) return { ok: false, why: 'line too wide' };
      lines.push(rr.off); rest = rest.slice(rr.off);
    }
    return { ok: rest.length === 0, lines };
  };
  const w1 = wrapLoop(0, 52);
  chk('D8 wrap loop std maxW=52: token-boundary cuts, fits, reassembles', w1.ok === true, w1);
  const w2 = wrapLoop(2, 100);
  chk('D9 wrap loop large maxW=100: token-boundary cuts, fits, reassembles', w2.ok === true, w2);
}

// ---------- E: field-level wrap stays consistent (regression guard) ----------
{
  const { palm } = makeOs(6);
  const check = (fontObj, maxW, label) => {
    const segs = palm._wrapFieldText(SENTSTR, maxW, fontObj);
    const joined = segs.map(sg => sg.text).join('');
    chk(label + ': reassembles', joined === SENTSTR, segs.map(sg => sg.text.length));
    chk(label + ': every line within maxW', segs.every(sg => palm._textWidth(sg.text, fontObj) <= maxW), segs.map(sg => palm._textWidth(sg.text, fontObj)));
    chk(label + ': boundaries on chars (even byte counts)', segs.every(sg => sg.text.length % 2 === 0), segs.map(sg => sg.text.length));
  };
  palm.fontID = 0; check(palm._font(), 52, 'E1 field wrap std');
  palm.fontID = 2; check(palm._font(), 100, 'E2 field wrap large');
}

// ---------- F: WinDrawTruncChars never strands a lead byte ----------
{
  const drawVia = (trap, bytes, len, x, y, maxW) => {
    const { cpu, palm } = makeOs(6);
    palm.fontID = 0;
    const addr = strAddr(palm, cpu, bytes);
    cpu.a[7] = SP;
    cpu.w32(SP, addr); cpu.w16(SP + 4, len); cpu.w16(SP + 6, x); cpu.w16(SP + 8, y);
    if (trap === 0xA351) cpu.w16(SP + 10, maxW);
    palm.traps[trap](palm);
    const t = palm._screenTarget(), px = [];
    for (let yy = y; yy < y + 12; yy++) for (let xx = 0; xx < 48; xx++) px.push(palm._getVal(t, xx, yy));
    return px;
  };
  const got = drawVia(0xA351, NIHONGO.concat(NIHONGO), 12, 0, 100, 20); // 日本語日本語 in 20 px -> 日…
  const ref = drawVia(0xA220, [0x93, 0xFA, 0x85], 3, 0, 100, 0); // 日 + ellipsis via WinDrawChars
  chk('F1 WinDrawTruncChars renders 日+ellipsis (no stranded lead byte)', JSON.stringify(got) === JSON.stringify(ref));
}

console.log(`japanese-wrap-split: ${pass} pass, ${fail} fail`);
if (fails.length) { console.log('FAILURES:'); fails.forEach(f => console.log('  - ' + f)); process.exit(1); }
