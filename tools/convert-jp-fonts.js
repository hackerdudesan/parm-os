'use strict';
/* convert-jp-fonts.js — build jpfont.js (the embedded Japanese glyph
 * data for Parm OS's Japanese display mode, ToDo 8 phase 1) from the
 * BDF font sources kept in fonts/.
 *
 * Sources (see fonts/README.md for provenance and licenses):
 *   fonts/misaki_gothic.bdf      美咲ゴシック (Misaki Gothic) 8x8,
 *                                JIS X 0208 level 1 + symbols + kana
 *   fonts/misaki_gothic_2nd.bdf  美咲ゴシック, JIS X 0208 level 2
 *   fonts/shnmk12.bdf            東雲ゴシック12 (Shinonome Gothic 12),
 *                                JIS X 0208, regular
 *   fonts/shnmk12b.bdf           東雲ゴシック12, bold
 *   fonts/shnm6x12r.bdf          東雲 6x12, JIS X 0201 (halfwidth kana)
 *
 * The Misaki BDFs are Unicode-encoded, so their codepoints are mapped
 * to JIS X 0208 positions through tools/jisx0208-unicode.json (the
 * standard JIS X 0208 <-> Unicode mapping, committed as data). The
 * Shinonome BDFs are already JIS-encoded (shnmk12 ENCODING is the JIS
 * code itself, e.g. 8481 = 0x2121).
 *
 * Output layout per set: glyphs packed densely in JIS X 0208 order,
 * index (ku-1)*94 + (ten-1), each glyph normalized into its cell
 * (w x h pixels, row-major, MSB first, rowBytes per row, baseline
 * placed by the BDF ascent). Halfwidth-kana sets are indexed by
 * (SJIS byte - 0xA1). Undefined positions are all-zero (blank).
 *
 * Run: node tools/convert-jp-fonts.js   (writes jpfont.js)
 */
const fs = require('fs');
const path = require('path');

const FONT_DIR = path.join(__dirname, '..', 'fonts');
const OUT = path.join(__dirname, '..', 'jpfont.js');
const JIS_SLOTS = 94 * 94; // ku 1..94 x ten 1..94

function parseBdf(file) {
  const text = fs.readFileSync(file, 'latin1');
  const glyphs = new Map(); // encoding -> {w,h,xoff,yoff,rows:[hexstring]}
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('ENCODING ')) { if (cur) cur.enc = parseInt(line.slice(9), 10); }
    else if (line.startsWith('BBX ')) {
      if (cur) { const p = line.slice(4).trim().split(/\s+/).map(Number); cur.w = p[0]; cur.h = p[1]; cur.xoff = p[2]; cur.yoff = p[3]; }
    }
    else if (line === 'BITMAP') { if (cur) cur.inBitmap = true; }
    else if (line === 'STARTCHAR') { /* name follows; glyph object starts at ENCODING */ }
    else if (line.startsWith('STARTCHAR ')) { cur = { rows: [] }; }
    else if (line === 'ENDCHAR') {
      if (cur && cur.enc !== undefined) glyphs.set(cur.enc, cur);
      cur = null;
    }
    else if (cur && cur.inBitmap) {
      if (/^[0-9A-Fa-f]+$/.test(line.trim())) cur.rows.push(line.trim());
    }
  }
  return glyphs;
}

// Place one BDF glyph into a normalized cell (Uint8Array cellH*rowBytes).
function placeGlyph(cell, cellW, cellH, rowBytes, ascent, g) {
  const srcRowBytes = Math.max(1, Math.ceil(g.w / 8));
  for (let r = 0; r < g.h; r++) {
    const cellRow = ascent - g.yoff - g.h + r;
    if (cellRow < 0 || cellRow >= cellH) continue;
    const hex = g.rows[r] || '';
    for (let c = 0; c < g.w; c++) {
      const cellCol = g.xoff + c;
      if (cellCol < 0 || cellCol >= cellW) continue;
      const byte = parseInt(hex.substr((c >> 3) * 2, 2) || '0', 16);
      if ((byte >> (7 - (c & 7))) & 1) {
        cell[cellRow * rowBytes + (cellCol >> 3)] |= 0x80 >> (cellCol & 7);
      }
    }
  }
  void srcRowBytes;
}

function buildDense(sets, cellW, cellH, rowBytes, ascent) {
  // sets: [{glyphs: Map, toIndex: (enc) -> dense index or -1}] in
  // priority order (earlier sets win).
  const data = new Uint8Array(JIS_SLOTS * cellH * rowBytes);
  const filled = new Uint8Array(JIS_SLOTS);
  for (const { glyphs, toIndex } of sets) {
    for (const [enc, g] of glyphs) {
      const idx = toIndex(enc);
      if (idx < 0 || idx >= JIS_SLOTS || filled[idx]) continue;
      filled[idx] = 1;
      placeGlyph(data.subarray(idx * cellH * rowBytes, (idx + 1) * cellH * rowBytes), cellW, cellH, rowBytes, ascent, g);
    }
  }
  return data;
}

function buildKana(glyphs, toIndex, cellH, rowBytes, ascent, cellW) {
  const COUNT = 0xDF - 0xA1 + 1; // 63 halfwidth kana slots
  const data = new Uint8Array(COUNT * cellH * rowBytes);
  for (const [enc, g] of glyphs) {
    const idx = toIndex(enc);
    if (idx < 0 || idx >= COUNT) continue;
    placeGlyph(data.subarray(idx * cellH * rowBytes, (idx + 1) * cellH * rowBytes), cellW, cellH, rowBytes, ascent, g);
  }
  return data;
}

const uni2jis = JSON.parse(fs.readFileSync(path.join(__dirname, 'jisx0208-unicode.json'), 'utf8'));
// uni2jis: "<unicode codepoint>" -> (ku << 8) | ten
const misakiToJisIndex = (cp) => {
  const v = uni2jis[String(cp)];
  if (v === undefined) return -1;
  const ku = v >> 8, ten = v & 0xFF;
  return (ku - 1) * 94 + (ten - 1);
};
const jisCodeToIndex = (enc) => { // shnmk12 ENCODING: the JIS code (0x2121 = 8481)
  const ku = (enc >> 8) - 0x20, ten = (enc & 0xFF) - 0x20;
  if (ku < 1 || ku > 94 || ten < 1 || ten > 94) return -1;
  return (ku - 1) * 94 + (ten - 1);
};

const misaki1 = parseBdf(path.join(FONT_DIR, 'misaki_gothic.bdf'));
const misaki2 = parseBdf(path.join(FONT_DIR, 'misaki_gothic_2nd.bdf'));
const shnmK = parseBdf(path.join(FONT_DIR, 'shnmk12.bdf'));
const shnmKB = parseBdf(path.join(FONT_DIR, 'shnmk12b.bdf'));
const shnmH = parseBdf(path.join(FONT_DIR, 'shnm6x12r.bdf'));

const out = {
  misaki: {
    w: 8, h: 8, ascent: 6, rowBytes: 1,
    data: buildDense([
      { glyphs: misaki1, toIndex: misakiToJisIndex },
      { glyphs: misaki2, toIndex: misakiToJisIndex },
    ], 8, 8, 1, 6),
  },
  misakiKana: {
    w: 4, h: 8, ascent: 6, rowBytes: 1,
    data: buildKana(misaki1, (cp) => (cp >= 0xFF61 && cp <= 0xFF9F) ? cp - 0xFF61 : -1, 8, 1, 6, 8),
  },
  shinonome: {
    w: 12, h: 12, ascent: 10, rowBytes: 2,
    data: buildDense([{ glyphs: shnmK, toIndex: jisCodeToIndex }], 12, 12, 2, 10),
  },
  shinonomeBold: {
    w: 12, h: 12, ascent: 10, rowBytes: 2,
    data: buildDense([{ glyphs: shnmKB, toIndex: jisCodeToIndex }], 12, 12, 2, 10),
  },
  shinonomeKana: {
    w: 6, h: 12, ascent: 10, rowBytes: 1,
    data: buildKana(shnmH, (enc) => (enc >= 0xA1 && enc <= 0xDF) ? enc - 0xA1 : -1, 12, 1, 10, 6),
  },
};

let js = `'use strict';
/* GENERATED by tools/convert-jp-fonts.js from the BDF sources in
 * fonts/ — do not edit by hand; re-run the converter instead.
 * Glyph data: 美咲ゴシック (Misaki Gothic, M+ FONTS-style license —
 * free use, modification and redistribution, no attribution required)
 * and 東雲ゴシック (Shinonome Gothic, Public Domain). See
 * fonts/README.md for provenance and the license texts. */
const JP_FONT_DATA = {
`;
let total = 0;
for (const [name, set] of Object.entries(out)) {
  const b64 = Buffer.from(set.data).toString('base64');
  total += set.data.length;
  js += `  ${name}: { w: ${set.w}, h: ${set.h}, ascent: ${set.ascent}, rowBytes: ${set.rowBytes}, glyphsB64: '${b64}' },\n`;
  console.log(`${name}: ${set.data.length} bytes raw, ${b64.length} base64`);
}
js += `};
if (typeof module !== 'undefined') module.exports = { JP_FONT_DATA };
`;
fs.writeFileSync(OUT, js);
console.log(`total raw glyph data: ${total} bytes; wrote ${OUT} (${js.length} bytes)`);
