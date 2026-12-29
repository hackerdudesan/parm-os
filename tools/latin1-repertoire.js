'use strict';
/*
 * latin1-repertoire.js — the Palm Latin (charEncodingPalmLatin,
 * the Palm OS variant of CP1252) printable repertoire, shared by
 * the glyph generator (tools/add-latin1-glyphs.js), the build-time
 * glyph-coverage check (tools/build-fonts.js) and the i18n catalog
 * check (tools/i18n-catalog.js). ToDo 599-8.
 *
 * Defined bytes in 0x80..0xFF are the CP1252 printable set minus
 * the bytes the Parm OS text-font metrics mark as absent:
 * 0x81 / 0x9D / 0x9E carry advance -1 (missing) in all four text
 * fonts, and 0x8D / 0x8E / 0x8F / 0x90 carry a uniform 10 px
 * blank slot in all four (the undefined-slot advance; every
 * defined neighbour has a font-specific advance). 0x8E/0x9E are
 * Z-caron, which CP1252 itself only gained in 1997 (Unicode
 * Consortium CP1252 table history: "Added EURO CURRENCY SYMBOL,
 * LATIN CAPITAL/SMALL LETTER Z WITH CARON"); the euro slot 0x80
 * does have font-specific advances, so the repertoire includes
 * the euro sign but not Z-caron. This is inferred from the font
 * metrics and the CP1252 history; it has not been measured on a
 * German ROM (unconfirmed).
 *
 * 0xA0 (no-break space) is defined and intentionally blank.
 */
const PALM_LATIN_UNDEFINED = [0x81, 0x8D, 0x8E, 0x8F, 0x90, 0x9D, 0x9E];
const PALM_LATIN_BLANK_OK = [0xA0]; // NBSP: defined, no ink
function palmLatinDefined(code) {
  return code >= 0x80 && code <= 0xFF &&
    !PALM_LATIN_UNDEFINED.includes(code);
}
// Unicode -> Palm Latin byte, or -1 when the character has no
// byte in the repertoire above. Mirrors parmUnicodeToPalmLatin
// in i18n/langpack.js (the page-side converter); keep in sync.
const PALM_LATIN_SPECIALS = {
  '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85,
  '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8A,
  '‹': 0x8B, 'Œ': 0x8C, '‘': 0x91, '’': 0x92,
  '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97,
  '˜': 0x98, '™': 0x99, 'š': 0x9A, '›': 0x9B, 'œ': 0x9C,
  'Ÿ': 0x9F,
};
function unicodeToPalmLatinByte(ch) {
  const code = ch.codePointAt(0);
  if (code < 0x80 || (code >= 0xA0 && code <= 0xFF)) return code;
  const b = PALM_LATIN_SPECIALS[ch];
  return b === undefined ? -1 : b;
}
module.exports = {
  PALM_LATIN_UNDEFINED, PALM_LATIN_BLANK_OK, PALM_LATIN_SPECIALS,
  palmLatinDefined, unicodeToPalmLatinByte,
};
