'use strict';
/* Audit batch 1 (2026-12-20): ToDo 334, 335, 336, 338, 339.
 *
 * 334: CategorySetName's real implementation was overwritten by a
 *   later empty stub; six more dead duplicate trap definitions
 *   (FldCopy/Cut/Paste/Undo, LstHandleEvent, LstMakeItemVisible)
 *   are removed. Pins: CategorySetName actually renames, and no
 *   trap word is defined twice in parmos.js.
 * 335: FrmHelp help text stays bytes. SJIS help used to be decoded
 *   to Unicode and then drawn as missing-glyph boxes by the
 *   byte-string renderer; Palm Latin (bullet 0x95) stays correct.
 * 336: DmSearchResource/DmNextOpenResDatabase share the one
 *   _openResChain with DmGetResource: closed databases are not
 *   searched or enumerated, System is in the chain.
 * 338: field segmentation (_wrapFieldText) is decided by the
 *   shared FntWordWrap core, so drawn lines match FldWordWrap.
 * 339: FntWordWrap returns the full length when everything fits
 *   ("ab cd" at ample width is 5, not 3), in both language modes.
 *   Documented contract (SDK Reference, quoted in
 *   japanese-wordwrap-test.js): "determine how many bytes of text
 *   can be displayed within the specified width"; prototype
 *   UInt16 FntWordWrap(Char const *chars, UInt16 maxWidth)
 *   (SDK 3.5 Font.h, trap $A2D9 in CoreTraps.h).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const REAL = path.join(__dirname, '../bundleApp');
const SYS = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function makeOs(langType) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  if (langType !== undefined) {
    const img = palm.sysPrefsBytes();
    img[10] = langType; // 0 = English, 6 = Japanese
    palm.setSysPrefsBytes(img);
  }
  return { cpu, palm };
}

// ---- 334: no duplicate trap definitions in the source ----
{
  const src = fs.readFileSync(path.join(__dirname, '../parmos.js'), 'utf8');
  const counts = {};
  for (const m of src.matchAll(/T\[(0xA[0-9A-Fa-f]{3})\]\s*=/g)) counts[m[1]] = (counts[m[1]] || 0) + 1;
  const dups = Object.keys(counts).filter(k => counts[k] > 1);
  check('334: no trap word defined twice', dups.length === 0, dups.join(','));
}

// ---- 334: CategorySetName renames through the trap ----
{
  const { cpu, palm } = makeOs();
  let vnow = 0;
  palm.nowFn = () => vnow;
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(REAL, 'MemoPad.prc'))),
    { systemBytes: SYS });
  const run = (n) => {
    for (let i = 0; i < n && !cpu.error && !palm.appExited; i++) {
      cpu.step();
      if ((i & 16383) === 0) vnow += 10;
    }
  };
  run(3000000);
  const db = palm.databases.find(d => d.name === 'MemoDB');
  const dbRef = [...palm.openDbs.entries()].find(([, d]) => d === db)[0];
  function callTrap(word, words) {
    if (palm.timedWait && !palm.timedWait.done) vnow = Math.max(vnow, palm.timedWait.deadline + 1);
    for (let g = 0; cpu.suspended && g < 100; g++) cpu.step();
    const scratch = palm.heap.alloc(64);
    cpu.w16(scratch, word); cpu.w16(scratch + 2, 0x60FE);
    words.forEach((w, i) => cpu.w16(scratch + 16 + i * 2, w & 0xFFFF));
    cpu.a[7] = scratch + 16; cpu.pc = scratch; cpu.d[0] = 0x5A5A;
    run(100000);
    return cpu.d[0] >>> 0;
  }
  const hi = (v) => (v >>> 16) & 0xFFFF, lo = (v) => v & 0xFFFF;
  const nameP = palm.heap.alloc(32);
  palm.writeStr(nameP, 'RenamedCat');
  callTrap(0xA301, [hi(dbRef), lo(dbRef), 1, hi(nameP), lo(nameP)]); // CategorySetName(db,1,nameP)
  const outP = palm.heap.alloc(32);
  callTrap(0xA104, [hi(dbRef), lo(dbRef), 1, hi(outP), lo(outP)]); // CategoryGetName(db,1,outP)
  check('334: CategorySetName renames category 1', palm.readStr(outP) === 'RenamedCat',
    palm.readStr(outP));

  // ---- 336: one resource chain ----
  const chain = palm._openResChain().filter(d => d.resourceDb);
  check('336: chain includes System (numeric psys match)',
    chain.some(d => d.creator === palm._fourcc('psys')));
  check('336: chain has no closed database',
    chain.every(d => d === palm.appDb || d.openCount > 0 ||
      d.creator === palm._fourcc('psys')));
  // DmNextOpenResDatabase(NULL) starts at the chain head, and
  // walking it visits exactly the chain, then NULL.
  const seen = [];
  let ref = callTrap(0xA063, [0, 0]);
  for (let g = 0; ref && g < 64; g++) {
    seen.push(palm._dbFromRef(ref));
    ref = callTrap(0xA063, [hi(ref), lo(ref)]);
  }
  check('336: DmNextOpenResDatabase walks exactly the open chain',
    seen.length === chain.length && seen.every((d, i) => d === chain[i]),
    seen.map(d => d && d.name).join(',') + ' vs ' + chain.map(d => d.name).join(','));
  // A resource that exists only in a closed database is not found.
  const closed = palm.databases.find(d => d.resourceDb && !chain.includes(d) && d.prc);
  if (closed) {
    const r0 = closed.prc.resources[0];
    const typeWords = [((r0.type.charCodeAt(0) << 8) | r0.type.charCodeAt(1)) & 0xFFFF,
      ((r0.type.charCodeAt(2) << 8) | r0.type.charCodeAt(3)) & 0xFFFF];
    const dbPP = palm.heap.alloc(4);
    const idx = callTrap(0xA066, [...typeWords, r0.id, 0, 0, hi(dbPP), lo(dbPP)]) & 0xFFFF;
    const foundDb = idx === 0xFFFF ? null : palm._dbFromRef(cpu.r32(dbPP));
    check('336: DmSearchResource does not find closed-db-only resource',
      idx === 0xFFFF || foundDb !== closed,
      closed.name + ' ' + r0.type + '/' + r0.id + ' idx=' + idx);
  } else {
    check('336: (no closed resource db in fixture, chain checks above cover it)', true);
  }
}

// ---- 335: help text stays bytes ----
{
  const { palm } = makeOs(6);
  const sjis = new Uint8Array([0x82, 0xa0, 0x82, 0xa2, 0x00]); // あい
  const s = palm._decodeResString(sjis);
  check('335: SJIS help stays byte-identical',
    s.length === 4 && s.charCodeAt(0) === 0x82 && s.charCodeAt(1) === 0xa0 &&
    s.charCodeAt(2) === 0x82 && s.charCodeAt(3) === 0xa2,
    [...s].map(c => c.charCodeAt(0).toString(16)).join(' '));
  const latin = new Uint8Array([0x95, 0x20, 0x48, 0x69, 0x00]); // bullet + " Hi"
  const s2 = palm._decodeResString(latin);
  check('335: Palm Latin bullet byte preserved',
    s2.charCodeAt(0) === 0x95 && s2.slice(1) === ' Hi');
  const lines = palm._wrapText(s, 140);
  check('335: SJIS help wraps as Japanese text (one line, fits)',
    lines.length === 1 && lines[0] === s && palm._textWidth(lines[0]) <= 140,
    lines.length);
}

// ---- 339 + 338: wrap core ----
for (const lang of [0, 6]) {
  const { palm } = makeOs(lang);
  const f = palm._font();
  check('339: FntWordWrap full length when all fits (lang ' + lang + ')',
    palm._fntWordWrap('ab cd', 160, f) === 5, palm._fntWordWrap('ab cd', 160, f));
  check('339: trailing break char, all fits (lang ' + lang + ')',
    palm._fntWordWrap('ab ', 160, f) === 3, palm._fntWordWrap('ab ', 160, f));
  const jpText = String.fromCharCode(0x82, 0xa0, 0x20, 0x82, 0xa2); // あ い
  if (lang === 6) {
    check('339: JP full length when all fits',
      palm._fntWordWrap(jpText, 160, f) === 5, palm._fntWordWrap(jpText, 160, f));
  }
  // 338: field segmentation equals repeated FntWordWrap.
  const samples = [
    'The quick brown fox jumps over the lazy dog',
    'hello-world this-is-a-test of hyphen breaks',
    'tabs\tseparate\twords here and there',
    'one\ntwo three four five six seven',
    'abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz',
    '',
    'trailing newline\n',
  ];
  if (lang === 6) samples.push(
    String.fromCharCode(...[0x82, 0xa0, 0x82, 0xa2, 0x82, 0xa4, 0x82, 0xa6, 0x82, 0xa8, 0x82, 0xa9, 0x82, 0xab, 0x82, 0xad, 0x82, 0xaf, 0x82, 0xb1]),
    'J-DOC Reader' + String.fromCharCode(0x82, 0xc5, 0x82, 0xcd) + ' test test test');
  let ok = true, detail = '';
  for (const text of samples) {
    for (const w of [40, 80, 120]) {
      const lines = palm._wrapFieldText(text, w, f);
      // Recompute expected breaks from the query alone.
      const expect = [];
      let start = 0;
      for (;;) {
        const rest = text.slice(start);
        if (!rest) { expect.push({ start, text: '' }); break; }
        let n = palm._fntWordWrap(rest, w, f);
        if (n <= 0) n = 1;
        const seg = rest.slice(0, n);
        if (seg.endsWith('\n')) { expect.push({ start, text: seg.slice(0, -1) }); start += n; continue; }
        if (n >= rest.length) { expect.push({ start, text: seg }); break; }
        expect.push({ start, text: seg.replace(/[ \t]+$/, '') });
        start += n;
      }
      if (JSON.stringify(lines) !== JSON.stringify(expect)) {
        ok = false; detail = JSON.stringify({ text, w, lines, expect }); break;
      }
      if (!lines.every(l => palm._textWidth(l.text, f) <= w || l.text.length <= 2)) {
        ok = false; detail = 'overwide ' + JSON.stringify({ text, w, lines }); break;
      }
    }
    if (!ok) break;
  }
  check('338: field lines match FntWordWrap segmentation (lang ' + lang + ')', ok, detail);
}

console.log(fails ? fails + ' FAILURES' : 'ALL PASS');
process.exit(fails ? 1 : 0);
