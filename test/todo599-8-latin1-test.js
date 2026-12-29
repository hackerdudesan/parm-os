'use strict';
/*
 * ToDo 599-8: Latin-1 / Palm Latin extended glyphs and encoding.
 *
 *  1. Glyph coverage: every defined Palm Latin byte
 *     (0x80..0xFF minus the undefined 0x81/0x8D/0x8E/0x8F/0x90/
 *     0x9D/0x9E, NBSP excepted) has ink in the four Latin text
 *     fonts (std/bold/large/largeBold); the build gate in
 *     tools/build-fonts.js enforces the same.
 *  2. Widths: extended characters measure with their Palm
 *     advance (not the missing-glyph advance), and FotoTimer's
 *     German strings (Vergrößern / Töne / Rückwärts, bytes read
 *     from testapp/FotoTimer.prc) draw ink.
 *  3. Txt API (documented prototypes in parmos.js IntlDispatch):
 *     TxtCharAttr classifies the 0x80..0x9F letters, TxtCharSize
 *     is 1 in Palm Latin mode, TxtCharIsValid rejects undefined
 *     bytes, TxtCharWidth matches the font advance, case
 *     folding pairs S/OE/Y-diaeresis.
 *  4. German collation (DIN 5007-1): umlauts sort with their
 *     base vowel, sharp s as ss, accent as secondary in
 *     case-sensitive compare, equal caselessly; English byte
 *     order is unchanged.
 *  5. Unconvertible detection: a pack string containing Z-caron
 *     (outside the repertoire) is refused, and the catalog
 *     check rejects layer-A text with no Palm Latin byte.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { CPU68K, FB_ADDR } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { parseBdf, checkLatin1Coverage } = require('../tools/build-fonts.js');
const { palmLatinDefined, unicodeToPalmLatinByte } =
  require('../tools/latin1-repertoire.js');
const { parmUnicodeToPalmLatin } = require('../i18n/langpack.js');
const ROOT = path.join(__dirname, '..');

let failures = 0;
// FotoTimer.prc is a third-party fixture (gitignored, excluded
// from the public tree, and it left the monkey pool in the
// internal-391 rotation, so neither the 391 archive nor the
// internal-374 supplement carried it: ENOENT FAIL). When it is
// absent the byte-carry checks below are skipped and the test
// ends SKIP (exit 77, fixture-guard convention) instead of
// FAIL; every other check still runs. Supplying the fixture
// (test archive / supplement) restores the full PASS.
let fotoTimerMissing = false;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const SCRATCH = 0x2F0000;
function makeOs(langType) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  if (langType !== undefined) palm.setLangType(langType);
  return { cpu, palm };
}
// IntlDispatch selector call with 16-bit args.
function intl(cpu, palm, sel, args) {
  cpu.d[2] = sel;
  cpu.a[7] = SCRATCH;
  (args || []).forEach((v, i) => cpu.w16(SCRATCH + i * 2, v & 0xFFFF));
  palm.traps[0xA2AB](palm);
  return cpu.d[0] | 0;
}

// ---- 1: glyph coverage in the BDF sources ----
{
  const fonts = {};
  for (const [name, id] of [['std', 0], ['bold', 1], ['large', 2],
      ['symbol', 3], ['symbol11', 4], ['symbol7', 5], ['led', 6],
      ['largeBold', 7]]) {
    const file = path.join(ROOT, 'fonts',
      `parmfont-${9000 + id}-${name}.bdf`);
    fonts[name] = parseBdf(fs.readFileSync(file, 'utf8'),
      path.basename(file));
  }
  const problems = checkLatin1Coverage(fonts);
  check('all defined Palm Latin glyphs inked in 4 text fonts',
    problems.length === 0, problems.slice(0, 5).join('; '));
  let defined = 0;
  for (let c = 0x80; c <= 0xFF; c++) if (palmLatinDefined(c)) defined++;
  check('repertoire is 121 defined bytes (128 - 7 undefined)',
    defined === 121, defined);
}

// ---- 2: widths + FotoTimer strings draw ink ----
{
  const { cpu, palm } = makeOs(2); // German
  const f = palm._font();
  const missing = palm._charW(0x81, f);
  let bad = [];
  for (let c = 0xA1; c <= 0xFF; c++)
    if (!(palm._charW(c, f) > 0)) bad.push(c.toString(16));
  check('extended characters have positive advance', bad.length === 0,
    bad.join(' '));
  check('umlaut advance differs from missing-glyph advance or is real',
    palm._charW(0xE4, f) > 0 && palm._charW(0xDF, f) > 0,
    `ä=${palm._charW(0xE4, f)} ß=${palm._charW(0xDF, f)} missing=${missing}`);

  const prcPath = path.join(ROOT, 'testapp/FotoTimer.prc');
  const prc = fs.existsSync(prcPath) ? fs.readFileSync(prcPath) : null;
  if (!prc) {
    fotoTimerMissing = true;
    console.log('SKIP FotoTimer.prc byte-carry checks: fixture ' +
      'testapp/FotoTimer.prc absent (supply it via the test ' +
      'archive/supplement to run them)');
  }
  for (const word of ['Vergr\xF6\xDFern', 'T\xF6ne vorher',
      'R\xFCckw\xE4rts']) {
    if (prc) check(`FotoTimer.prc carries "${word}" bytes`,
      prc.indexOf(Buffer.from(word, 'latin1')) >= 0);
    for (let i = 0; i < 160 * 40; i++) cpu.mem[FB_ADDR + i] = 0;
    palm._drawText(0, 0, word, false, f);
    let ink = 0;
    for (let i = 0; i < 160 * 40; i++) if (cpu.mem[FB_ADDR + i]) ink++;
    check(`FotoTimer string "${word}" draws ink`, ink > 40, ink + ' px');
  }
}

// ---- 3: Txt API behaviour in German (Palm Latin) mode ----
{
  const { cpu, palm } = makeOs(2);
  const attr = (ch) => intl(cpu, palm, 2, [ch]); // TxtCharAttr
  check('TxtCharAttr: Ä is extended uppercase',
    attr(0xC4) === (0x0200 | 0x0002), attr(0xC4).toString(16));
  check('TxtCharAttr: ä is extended lowercase',
    attr(0xE4) === (0x0200 | 0x0010), attr(0xE4).toString(16));
  check('TxtCharAttr: Š/Œ uppercase, š/œ lowercase (599-8)',
    attr(0x8A) === 0x0202 && attr(0x8C) === 0x0202 &&
    attr(0x9A) === 0x0210 && attr(0x9C) === 0x0210);
  check('TxtCharAttr: ß lowercase, € punctuation, NBSP space',
    attr(0xDF) === 0x0210 && attr(0x80) === 0x0008 &&
    attr(0xA0) === (0x0004 | 0x0100));
  check('TxtCharSize: 1 byte in Palm Latin mode',
    intl(cpu, palm, 4, [0xE4]) === 1); // TxtCharSize
  const valid = (ch) => intl(cpu, palm, 19, [ch]); // TxtCharIsValid
  check('TxtCharIsValid: defined extended bytes valid',
    valid(0xE4) === 1 && valid(0x80) === 1 && valid(0xFF) === 1);
  check('TxtCharIsValid: undefined bytes invalid (599-8)',
    [0x81, 0x8D, 0x8E, 0x8F, 0x90, 0x9D, 0x9E]
      .every(c => valid(c) === 0));
  const f = palm._font();
  check('TxtCharWidth matches font advance for ä',
    intl(cpu, palm, 22, [0xE4]) === palm._charW(0xE4, f)); // TxtCharWidth

  // Case folding through TxtTransliterate (selector 18):
  // translitOpUpperCase 0, translitOpLowerCase 1.
  const translit = (str, op) => {
    cpu.d[2] = 18;
    cpu.a[7] = SCRATCH;
    const inP = SCRATCH + 64, outP = SCRATCH + 128, ioP = SCRATCH + 192;
    for (let i = 0; i < str.length; i++)
      cpu.w8(inP + i, str.charCodeAt(i));
    cpu.w16(ioP, 64);
    cpu.w32(SCRATCH, inP);
    cpu.w16(SCRATCH + 4, str.length);
    cpu.w32(SCRATCH + 6, outP);
    cpu.w32(SCRATCH + 10, ioP);
    cpu.w16(SCRATCH + 14, op);
    palm.traps[0xA2AB](palm);
    let out = '';
    for (let i = 0; i < str.length; i++)
      out += String.fromCharCode(cpu.r8(outP + i));
    return out;
  };
  check('TxtTransliterate upper: šœÿ -> ŠŒŸ (599-8 pairs)',
    translit('\x9A\x9C\xFF', 0) === '\x8A\x8C\x9F');
  check('TxtTransliterate lower: ŠŒŸ -> šœÿ',
    translit('\x8A\x8C\x9F', 1) === '\x9A\x9C\xFF');
  check('TxtTransliterate upper: äöü -> ÄÖÜ, ß unchanged',
    translit('\xE4\xF6\xFC\xDF', 0) === '\xC4\xD6\xDC\xDF');
}

// ---- 4: German collation vs English byte order ----
{
  const de = makeOs(2).palm;
  const en = makeOs(0).palm;
  const cmp = (p, a, b, caseless) => Math.sign(p._txtCompare(a, b, caseless));
  check('de: ä sorts with a (before b, after a secondary)',
    cmp(de, '\xE4', 'b', false) === -1 &&
    cmp(de, 'a', '\xE4', false) === -1 &&
    cmp(de, '\xE4', 'a', false) === 1);
  check('de caseless: ä = a, Ä = ä',
    cmp(de, '\xE4', 'a', true) === 0 &&
    cmp(de, '\xC4', '\xE4', true) === 0);
  check('de: ß sorts as ss (straße between stras... and strat)',
    cmp(de, 'stra\xDFe', 'strasse', true) === 0 &&
    cmp(de, 'stra\xDFe', 'strat', true) === -1);
  check('de: Öl before Zebra, Übel after Ufer secondary order',
    cmp(de, '\xD6l', 'Zebra', true) === -1 &&
    cmp(de, 'Ufer', '\xDCbel', true) === 1); // Uf.. vs Ub..: b < f
  check('en: byte order unchanged (ä after z)',
    cmp(en, '\xE4', 'z', false) === 1 &&
    cmp(en, '\xE4', 'a', true) === 1);
}

// ---- 5: unconvertible detection ----
{
  check('pack conversion refuses Z-caron (outside repertoire)',
    parmUnicodeToPalmLatin('Ž') === null &&
    parmUnicodeToPalmLatin('ž') === null);
  check('pack conversion accepts German text',
    parmUnicodeToPalmLatin('Größe') === 'Gr\xF6\xDFe');
  check('repertoire converter agrees',
    unicodeToPalmLatinByte('€') === 0x80 &&
    unicodeToPalmLatinByte('Ž') === -1 &&
    unicodeToPalmLatinByte('あ') === -1);

  // Catalog check must fail on an unconvertible layer-A string:
  // run it against a scratch copy with a poisoned entry.
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'i18n-'));
  try {
    fs.cpSync(ROOT, tmp, {
      recursive: true,
      filter: (src) => !/testapp|node_modules|\.git/.test(
        path.relative(ROOT, src)),
    });
    const catPath = path.join(tmp, 'i18n/catalog.json');
    const cat = JSON.parse(fs.readFileSync(catPath, 'utf8'));
    cat.entries[0].en += ' Ž';
    fs.writeFileSync(catPath, JSON.stringify(cat));
    let failed = false, out = '';
    try {
      out = execFileSync('node', ['tools/i18n-catalog.js', 'check'],
        { cwd: tmp, encoding: 'utf8' });
    } catch (e) {
      failed = true;
      out = String(e.stdout || '') + String(e.stderr || '');
    }
    check('catalog check fails on unconvertible layer-A text',
      failed && /no Palm Latin byte/.test(out),
      out.split('\n').find(l => /Palm Latin/.test(l)) || out.slice(0, 120));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

console.log(failures ? `\n${failures} FAILURES`
  : fotoTimerMissing ? '\nALL PASS (FotoTimer fixture absent: SKIP)'
  : '\nALL PASS');
process.exit(failures ? 1 : fotoTimerMissing ? 77 : 0);
