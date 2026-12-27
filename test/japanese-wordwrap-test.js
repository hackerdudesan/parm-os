// ToDo 84 pin test — word wrap around English words in Japanese
// text. The user's report (2026-12-03, with screenshot): in J-DOC
// Reader (Japanese mode, Large font) a paragraph beginning
// "　J-DOC Readerでは…" rendered its first line as just "　J-DOC"
// (46 of 160 px), because the wrap queries recorded break
// opportunities only at space/tab/hyphen bytes: the fit ran deep
// into the Japanese run after "Reader", found no opportunity
// there, and backtracked across the whole run to the space after
// "J-DOC". J-DOC Reader itself calls FldWordWrap ($A156) — 164
// calls for one document open, maxWidth 160, no FntWordWrap /
// TxtGetWordWrapOffset calls (instrumented headless run).
//
// Documented semantics (Palm OS SDK Reference, ©2000 Palm Inc.):
//   FntWordWrap (Fonts): "Given a string, determine how many bytes
//     of text can be displayed within the specified width."
//     Prototype (SDK Font.h): UInt16 FntWordWrap(Char const *chars,
//     UInt16 maxWidth). Returns "the length of the line, in bytes".
//   FldWordWrap (Fields): "Given a string and a width, return the
//     number of bytes of characters that can be displayed using
//     the current font." See Also: FntWordWrap.
//   TxtGetWordWrapOffset is NOT the same query: its documented
//     prototype (SDK TextMgr.h) is UInt32
//     TxtGetWordWrapOffset(const Char *iTextP, UInt32 iOffset) --
//     a byte-offset break query, font-independent (ToDo 409; the
//     pixel-width reading pinned here before was a misreading).
// The Reference entries state the fit contract but not the break
// rule; the break rule is the defining property of word wrap and is
// locale-dependent by design — Japanese ROMs use different
// wrapping tables than English ROMs (Ken Krugler, Palm engineer,
// palm-dev-forum: on a Japanese ROM the tables make single- and
// double-byte text wrap alike, because Japanese has no word
// spaces). The rule pinned here, in both modes: break at the break
// opportunity nearest the fit point, where in Japanese mode every
// Japanese character is an opportunity (Japanese may break between
// any two characters) and space/tab/hyphen are opportunities inside
// Latin runs; an English word that fits on the next line moves
// there whole; a word longer than the line breaks at the fit
// point; a newline ends the line outright and the count runs
// through it. FntWordWrap and FldWordWrap must return identical
// results, and the field segmentation
// (_wrapFieldText) must segment the same way.
//
// Checks marked [v128] fail on the v128 build (verified by
// stashing the fix); the rest pin behaviour that must not regress
// (ToDo 83 guarantees: no split double-byte char, no line over
// maxWidth, current-font measurement).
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
function wrapTrap(palm, cpu, trap, bytes, maxW) {
  const addr = strAddr(palm, cpu, bytes);
  cpu.a[7] = SP; cpu.w32(SP, addr); cpu.w16(SP + 4, maxW);
  palm.traps[trap](palm);
  return cpu.d[0];
}
const WRAPS = [
  ['FntWordWrap', (p, c, b, w) => wrapTrap(p, c, 0xA2D9, b, w)],
  ['FldWordWrap', (p, c, b, w) => wrapTrap(p, c, 0xA156, b, w)],
];
function wrapLines(palm, cpu, fn, bytes, maxW) { // successive line lengths + widths
  const out = [];
  let rest = bytes;
  while (rest.length && out.length < 40) {
    const n = fn(palm, cpu, rest, maxW);
    if (!(n > 0)) { out.push(n); break; }
    const s = String.fromCharCode(...rest.slice(0, n));
    out.push({ n, w: palm._textWidth(s, palm._font()) });
    rest = rest.slice(n);
  }
  return out;
}
const ascii = (s) => [...s].map(ch => ch.charCodeAt(0));
const NIHON = [0x93, 0xFA, 0x96, 0x7B]; // 日本
const NIHONGO = [0x93, 0xFA, 0x96, 0x7B, 0x8C, 0xEA]; // 日本語
const HEADLINE = [0x8D, 0xC5, 0x90, 0x56, 0x83, 0x77, 0x83, 0x62, 0x83, 0x68, 0x83, 0x89, 0x83, 0x43, 0x83, 0x93]; // 最新ヘッドライン
// The screenshot paragraph (96 bytes SJIS):
// 　J-DOC Readerではプレーンテキストのみを表示可能です。HTML文書や画像などを見ることはできません。
const PARA = [129, 64, 74, 45, 68, 79, 67, 32, 82, 101, 97, 100, 101, 114, 130, 197, 130, 205, 131, 118, 131, 140, 129, 91, 131, 147, 131, 101, 131, 76, 131, 88, 131, 103, 130, 204, 130, 221, 130, 240, 149, 92, 142, 166, 137, 194, 148, 92, 130, 197, 130, 183, 129, 66, 72, 84, 77, 76, 149, 182, 143, 145, 130, 226, 137, 230, 145, 156, 130, 200, 130, 199, 130, 240, 140, 169, 130, 233, 130, 177, 130, 198, 130, 205, 130, 197, 130, 171, 130, 220, 130, 185, 130, 241, 129, 66];

// ---------- 1. The screenshot paragraph, Large font, J-DOC's width ----------
{
  const { cpu, palm } = makeOs(6);
  palm.fontID = 2; // Large (Shinonome 12) — the user's setting
  const seqs = WRAPS.map(([nm, fn]) => wrapLines(palm, cpu, fn, PARA, 160));
  chk('[v128] para L1 is filled, not "　J-DOC" (n=8)', seqs[0][0].n === 26, seqs[0][0]);
  // §4-172 (ToDo 8 phase 2): kinsoku (JIS X 4051) now applies —
  // line 3 of the old sequence began with '。', a line-start-
  // prohibited character, so 'す' moves down to head line 3 and
  // the sequence becomes [26,24,26,20] / widths [155,144,160,120].
  // The [v128] facts are unchanged: L1 is filled exactly as
  // before, no line exceeds maxWidth, the lines cover the text.
  chk('para line lengths are [26,24,26,20] for all three traps (§4-172 kinsoku)',
    seqs.every(sq => JSON.stringify(sq.map(l => l.n)) === '[26,24,26,20]'), seqs.map(sq => sq.map(l => l.n)));
  chk('para line widths are [155,144,160,120] (none over 160)',
    seqs.every(sq => JSON.stringify(sq.map(l => l.w)) === '[155,144,160,120]'), seqs[0].map(l => l.w));
  // std font is J-DOC's own default call shape (font 0, maxW 160)
  palm.fontID = 0;
  const seqs0 = WRAPS.map(([nm, fn]) => wrapLines(palm, cpu, fn, PARA, 160));
  chk('para (std font): all three traps agree', seqs0.every(sq => JSON.stringify(sq) === JSON.stringify(seqs0[0])),
    seqs0.map(sq => sq.map(l => l.n)));
  chk('[v128] para (std font): L1 filled (w >= 140)', seqs0[0][0].w >= 140, seqs0[0][0]);
  chk('para (std font): no line over maxWidth, lines cover the paragraph',
    seqs0[0].every(l => l.w <= 160) && seqs0[0].reduce((a, l) => a + l.n, 0) === PARA.length, seqs0[0]);
}

// ---------- 2. An English word straddling the edge moves whole (JP mode) ----------
{
  const { cpu, palm } = makeOs(6);
  palm.fontID = 0; // std: JP advance 8 px, 'A' 5 px
  const text = [...NIHONGO, ...ascii('AAAAAA'), ...NIHONGO]; // 24px + 30px + 48px
  const f = palm._font();
  chk('straddle geometry: fit at maxW 40 lands inside the word',
    palm._textWidth(String.fromCharCode(...NIHONGO, ...ascii('AAA')), f) <= 40 &&
    palm._textWidth(String.fromCharCode(...NIHONGO, ...ascii('AAAAAA')), f) > 40);
  for (const [nm, fn] of WRAPS) {
    chk('[v128] straddle: ' + nm + ' breaks before the word (n=6)', fn(palm, cpu, text, 40) === 6, fn(palm, cpu, text, 40));
  }
  // ... and the word then wraps on its own line, Japanese after it fills by char
  const seq = wrapLines(palm, cpu, WRAPS[1][1], text, 40);
  chk('straddle: full sequence is [6,8,4]', JSON.stringify(seq.map(l => l.n)) === '[6,8,4]', seq.map(l => l.n));
}

// ---------- 3. A word longer than the line breaks mid-word ----------
{
  const { cpu, palm } = makeOs(6);
  palm.fontID = 0;
  const word = ascii('A'.repeat(30)); // 150 px at std font
  for (const [nm, fn] of WRAPS) {
    chk('over-long word at line start: ' + nm + ' hard-breaks at the fit (n=8)', fn(palm, cpu, word, 40) === 8, fn(palm, cpu, word, 40));
  }
  const mixed = [...NIHON, ...word]; // 日本 + the long word
  chk('[v128] over-long word after JP text: line 1 is 日本 alone (n=4)',
    WRAPS[1][1](palm, cpu, mixed, 40) === 4, WRAPS[1][1](palm, cpu, mixed, 40));
  const seq = wrapLines(palm, cpu, WRAPS[1][1], mixed, 40);
  chk('over-long mixed sequence is [4,8,8,8,6]', JSON.stringify(seq.map(l => l.n)) === '[4,8,8,8,6]', seq.map(l => l.n));
}

// ---------- 4. A newline ends the line outright; the count runs through it ----------
{
  const { cpu, palm } = makeOs(6);
  palm.fontID = 0;
  const text = [...HEADLINE, 0x0A, ...ascii('http://example')];
  for (const [nm, fn] of WRAPS) {
    chk('[v128] headline+newline: ' + nm + ' returns 17 (through the newline)', fn(palm, cpu, text, 160) === 17, fn(palm, cpu, text, 160));
  }
  const spaced = [...ascii('ab cd'), 0x0A, ...ascii('efgh')];
  for (const [nm, fn] of WRAPS) {
    chk('[v128] space before newline (JP): ' + nm + ' returns 6, not the space break (3)', fn(palm, cpu, spaced, 160) === 6, fn(palm, cpu, spaced, 160));
  }
  const en = makeOs(0); en.palm.fontID = 0;
  for (const [nm, fn] of WRAPS) {
    chk('[v128] space before newline (EN): ' + nm + ' returns 6, not the space break (3)', fn(en.palm, en.cpu, spaced, 160) === 6, fn(en.palm, en.cpu, spaced, 160));
  }
}

// ---------- 5. English mode: agreement, word integrity, tab breaks ----------
{
  const { cpu, palm } = makeOs(0);
  palm.fontID = 0;
  const text = ascii('The quick brown fox jumps over the lazy dog and runs far away');
  const seqs = WRAPS.map(([nm, fn]) => wrapLines(palm, cpu, fn, text, 100));
  chk('EN paragraph: all three traps agree', seqs.every(sq => JSON.stringify(sq) === JSON.stringify(seqs[0])), seqs.map(sq => sq.map(l => l.n)));
  chk('EN paragraph: lines cover the text, none over maxWidth',
    seqs[0].reduce((a, l) => a + l.n, 0) === text.length && seqs[0].every(l => l.w <= 100), seqs[0]);
  let off = 0, wholeWords = true;
  for (const l of seqs[0]) { off += l.n; if (off < text.length && text[off - 1] !== 0x20) wholeWords = false; }
  chk('EN paragraph: every break is at a space (no split words)', wholeWords);
  const tabbed = ascii('aaaa\tbbbb cccc');
  chk('tab geometry: fit at maxW 34 lands inside "bbbb"',
    palm._textWidth('aaaa\tbb', palm._font()) <= 34 && palm._textWidth('aaaa\tbbb', palm._font()) > 34,
    [palm._textWidth('aaaa\tbb', palm._font()), palm._textWidth('aaaa\tbbb', palm._font())]);
  for (const [nm, fn] of WRAPS) {
    chk('[v128] tab is a break opportunity: ' + nm + ' returns 5 (after the tab)', fn(palm, cpu, tabbed, 34) === 5, fn(palm, cpu, tabbed, 34));
  }
}

// ---------- 6. Field segmentation agrees with the traps (JP mode) ----------
{
  const { cpu, palm } = makeOs(6);
  palm.fontID = 2;
  const s = String.fromCharCode(...PARA);
  const lines = palm._wrapFieldText(s, 160, palm._font());
  chk('[v128] field segmentation: first line is filled (w >= 140), not "　J-DOC"',
    palm._textWidth(lines[0].text, palm._font()) >= 140, palm._textWidth(lines[0].text, palm._font()));
  chk('field segmentation: 4 lines, texts concatenate to the paragraph (no break at the space)',
    lines.length === 4 && lines.map(l => l.text).join('') === s, lines.map(l => l.text.length));
  const en = makeOs(0); en.palm.fontID = 0;
  const elines = en.palm._wrapFieldText('The quick brown fox jumps over', 100, en.palm._font());
  chk('field segmentation (EN): unchanged shape', elines.length === 2 && elines[0].text === 'The quick brown fox', elines.map(l => l.text));
}

console.log('japanese-wordwrap: ' + pass + ' pass, ' + fail + ' fail');
for (const f of fails) console.log('  FAIL ' + f);
process.exit(fail ? 1 : 0);
