'use strict';
/*
 * build-fonts.js — regenerate parmfont.js from the editable BDF text
 * sources under fonts/ (parmfont-9000-std.bdf … parmfont-9007-largeBold.bdf).
 *
 * The BDF files are the source of truth for the Parm OS Latin system
 * fonts (user instruction 2026-12-05: fonts are built from text,
 * not kept as binary — also for the GitHub repo). All eight fonts, symbol and led included, have been
 * revised by the author for Parm OS (ToDo 484, 2026-12-20).
 * parmfont.js is a build product: build.js calls buildFonts() at the
 * start of every build, and this script can also be run standalone:
 *
 *   node tools/build-fonts.js
 *
 * The reader honours this round-trip contract:
 *   - chars in index order: codes firstChar..lastChar, then the
 *     missing glyph (ENCODING -1);
 *   - BITMAP rows are 0/1 character strings, exactly BBX-width per row,
 *     `height` rows per glyph (empty lines for a zero-width glyph);
 *     bits are packed MSB-first with zero padding to the byte boundary;
 *   - X_PALM_WIDTH is the authoritative advance (-1 = missing);
 *     offsets are recomputed cumulatively from the BBX widths
 *     (X_PALM_BIT_OFFSET is informational only) and must land on
 *     X_PALM_SENTINEL_OFFSET; widths[] gets X_PALM_SENTINEL_WIDTH as
 *     its final entry;
 *   - X_PALM_ROW_TAIL_BITS (present only when some tail bit past the
 *     sentinel offset is set) is reproduced as-is into the strip.
 *
 * The output layout (header text, per-font line format, font order)
 * reproduces the historical generated file layout, so switching
 * the source of truth does not change the generated file.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

// Parm OS FontID order (Font.h-compatible numbering);
// NFNT resource id = 9000 + FontID.
const FILES = [
  ['std', 0], ['bold', 1], ['large', 2], ['symbol', 3],
  ['symbol11', 4], ['symbol7', 5], ['led', 6], ['largeBold', 7],
];
// Emission order of the _defParmFont lines in parmfont.js (historical
// layout of the file; kept so regeneration stays unchanged).
const EMIT_ORDER = ['symbol7', 'led', 'symbol', 'symbol11', 'std', 'bold', 'large', 'largeBold'];

const HEADER = `'use strict';
/*
 * parmfont.js — the Parm OS system fonts (std / bold / large /
 * symbol / symbol11 / symbol7 / led / largeBold), NFNT resources
 * 9000-9007. All eight fonts have been revised by the author for
 * Parm OS. Glyph strips and width tables; advances keep the
 * compatible metrics so application layout is unchanged.
 * Per font: height/ascent/descent, firstChar..lastChar, offsets[]
 * (bit offset of each glyph in the strip), widths[] (advance per char,
 * -1 = missing), stripB64 (the concatenated glyph bitmap, MSB first).
 */
const PARM_FONTS = {};
function _defParmFont(name, meta, offsets, widths, stripB64) {
  PARM_FONTS[name] = { ...meta, offsets, widths, stripB64 };
  if (typeof module !== 'undefined' && module.exports) { /* filled below */ }
}
`;
const FOOTER = `if (typeof module !== 'undefined' && module.exports) module.exports = { PARM_FONTS };\n`;

function parseBdf(text, filename) {
  const fail = (msg) => { throw new Error(filename + ': ' + msg); };
  const lines = text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  const props = {};
  const chars = [];
  let cur = null;
  let inProps = false;
  let inBitmap = false;
  for (const line of lines) {
    if (inBitmap) {
      if (line === 'ENDCHAR') { inBitmap = false; chars.push(cur); cur = null; }
      else cur.rows.push(line);
      continue;
    }
    if (inProps) {
      if (line === 'ENDPROPERTIES') { inProps = false; continue; }
      const sp = line.indexOf(' ');
      if (sp < 0) fail('malformed property line: ' + JSON.stringify(line));
      const key = line.slice(0, sp);
      const raw = line.slice(sp + 1);
      props[key] = raw.startsWith('"') ? raw.slice(1, raw.lastIndexOf('"')) : parseInt(raw, 10);
      continue;
    }
    if (line.startsWith('STARTPROPERTIES')) { inProps = true; continue; }
    if (line.startsWith('STARTCHAR')) { cur = { rows: [] }; continue; }
    if (cur) {
      if (line.startsWith('ENCODING ')) cur.encoding = parseInt(line.slice(9), 10);
      else if (line.startsWith('X_PALM_WIDTH ')) cur.advance = parseInt(line.slice(13), 10);
      else if (line.startsWith('BBX ')) cur.sliceWidth = parseInt(line.slice(4).split(' ')[0], 10);
      else if (line === 'BITMAP') inBitmap = true;
    }
  }
  if (inProps || inBitmap || cur) fail('truncated file');

  const name = props.X_PALM_FONT_NAME;
  const meta = {
    height: props.X_PALM_HEIGHT,
    ascent: props.FONT_ASCENT,
    descent: props.FONT_DESCENT,
    leading: props.X_PALM_LEADING,
    firstChar: props.X_PALM_FIRST_CHAR,
    lastChar: props.X_PALM_LAST_CHAR,
    rowWords: props.X_PALM_ROW_WORDS,
    maxWidth: props.X_PALM_MAX_WIDTH,
  };
  for (const [k, v] of Object.entries(meta)) {
    if (!Number.isInteger(v)) fail('missing/non-integer meta field ' + k);
  }
  const n = meta.lastChar - meta.firstChar + 1;
  if (chars.length !== n + 1) fail(`expected ${n + 1} chars, got ${chars.length}`);
  const widths = [];
  const offsets = [0];
  for (let i = 0; i <= n; i++) {
    const c = chars[i];
    const wantEncoding = i < n ? meta.firstChar + i : -1;
    if (c.encoding !== wantEncoding) fail(`char ${i}: ENCODING ${c.encoding}, expected ${wantEncoding}`);
    if (!Number.isInteger(c.advance)) fail(`char ${i}: missing X_PALM_WIDTH`);
    if (!Number.isInteger(c.sliceWidth)) fail(`char ${i}: missing BBX`);
    if (c.rows.length !== meta.height) fail(`char ${i}: ${c.rows.length} BITMAP rows, expected ${meta.height}`);
    for (const row of c.rows) {
      if (row.length !== c.sliceWidth || !/^[01]*$/.test(row)) {
        fail(`char ${i}: BITMAP row ${JSON.stringify(row)} is not ${c.sliceWidth} 0/1 characters`);
      }
    }
    widths.push(c.advance);
    offsets.push(offsets[i] + c.sliceWidth);
  }
  const sentinel = props.X_PALM_SENTINEL_OFFSET;
  if (offsets[n + 1] !== sentinel) fail(`cumulative offsets end at ${offsets[n + 1]}, X_PALM_SENTINEL_OFFSET is ${sentinel}`);
  widths.push(props.X_PALM_SENTINEL_WIDTH);

  // Rebuild the glyph strip: row-major, rowWords*16 bits per row.
  const rowBytes = meta.rowWords * 2;
  const strip = Buffer.alloc(meta.height * rowBytes);
  const setBit = (row, bit) => {
    strip[row * rowBytes + (bit >> 3)] |= 0x80 >> (bit & 7);
  };
  for (let i = 0; i <= n; i++) {
    const c = chars[i];
    for (let r = 0; r < meta.height; r++) {
      const rowStr = c.rows[r];
      for (let k = 0; k < c.sliceWidth; k++) {
        if (rowStr[k] === '1') setBit(r, offsets[i] + k);
      }
    }
  }
  // Tail bits past the sentinel offset (leftover ink in symbol7/led).
  const tailBits = meta.rowWords * 16 - sentinel;
  if (tailBits > 0 && props.X_PALM_ROW_TAIL_BITS !== undefined) {
    const groups = String(props.X_PALM_ROW_TAIL_BITS).split(' ');
    if (groups.length !== meta.height) fail(`X_PALM_ROW_TAIL_BITS has ${groups.length} groups, expected ${meta.height}`);
    const tailBytes = Math.ceil(tailBits / 8);
    for (let r = 0; r < meta.height; r++) {
      const hex = groups[r];
      if (hex.length !== tailBytes * 2 || !/^[0-9A-Fa-f]+$/.test(hex)) {
        fail(`X_PALM_ROW_TAIL_BITS row ${r}: bad hex group ${JSON.stringify(hex)}`);
      }
      for (let t = 0; t < tailBits; t++) {
        const byte = parseInt(hex.slice((t >> 3) * 2, (t >> 3) * 2 + 2), 16);
        if ((byte >> (7 - (t & 7))) & 1) setBit(r, sentinel + t);
      }
    }
  }
  return { name, meta, offsets, widths, strip, stripB64: strip.toString('base64') };
}

// ToDo 599-8: build-time glyph-coverage gate. Every defined
// Palm Latin byte (tools/latin1-repertoire.js) must have an inked
// glyph in each of the four Latin text fonts, so a language pack
// can never ship a character that renders blank. NBSP is the
// one defined-but-blank byte. The symbol/led fonts carry no
// Latin range and are exempt.
const { palmLatinDefined, PALM_LATIN_BLANK_OK } =
  require('./latin1-repertoire.js');
const TEXT_FONTS = ['std', 'bold', 'large', 'largeBold'];
function checkLatin1Coverage(fonts) {
  const problems = [];
  for (const name of TEXT_FONTS) {
    const f = fonts[name];
    if (!f) { problems.push('missing font ' + name); continue; }
    const rowBytes = f.meta.rowWords * 2;
    for (let code = 0x80; code <= 0xFF; code++) {
      if (!palmLatinDefined(code) || PALM_LATIN_BLANK_OK.includes(code))
        continue;
      const i = code - f.meta.firstChar;
      if (f.widths[i] < 0) {
        problems.push(`${name}: 0x${code.toString(16)} has no advance`);
        continue;
      }
      let ink = false;
      for (let r = 0; r < f.meta.height && !ink; r++)
        for (let b = f.offsets[i]; b < f.offsets[i + 1]; b++)
          if ((f.strip[r * rowBytes + (b >> 3)] >> (7 - (b & 7))) & 1) {
            ink = true; break;
          }
      if (!ink)
        problems.push(`${name}: 0x${code.toString(16)} glyph is blank`);
    }
  }
  return problems;
}

function serializeParmFonts(fonts) {
  let out = HEADER;
  for (const name of EMIT_ORDER) {
    const f = fonts[name];
    if (!f) throw new Error('missing font ' + name);
    out += `_defParmFont(${JSON.stringify(name)}, ${JSON.stringify(f.meta)}, ${JSON.stringify(f.offsets)}, ${JSON.stringify(f.widths)}, ${JSON.stringify(f.stripB64)});\n`;
  }
  return out + FOOTER;
}

function buildFonts() {
  const fonts = {};
  for (const [name, fontId] of FILES) {
    const file = path.join(ROOT, 'fonts', `parmfont-${9000 + fontId}-${name}.bdf`);
    const f = parseBdf(fs.readFileSync(file, 'utf8'), path.basename(file));
    if (f.name !== name) throw new Error(`${path.basename(file)}: X_PALM_FONT_NAME is ${JSON.stringify(f.name)}, expected ${JSON.stringify(name)}`);
    fonts[name] = f;
  }
  const coverage = checkLatin1Coverage(fonts);
  if (coverage.length)
    throw new Error('Latin-1 glyph coverage failed (ToDo 599-8):\n' +
      coverage.join('\n'));
  const out = serializeParmFonts(fonts);
  const target = path.join(ROOT, 'parmfont.js');
  fs.writeFileSync(target, out);
  console.log('parmfont.js: regenerated from fonts/parmfont-900*.bdf (' + Buffer.byteLength(out) + ' bytes)');
  return target;
}

if (require.main === module) buildFonts();
module.exports = { buildFonts, parseBdf, serializeParmFonts, checkLatin1Coverage };
