// ToDo 332 pin test — OS-drawn text wrapping (_wrapText, used by
// alerts/help/fatal stop) must use the same fit rule as the
// FntWordWrap/FldWordWrap queries. User report 2026-12-20 with
// screenshot: J-DOC Reader's welcome alert wrapped as
// "…押した後、画 / 面に現れる「J-DOC / Readerについて」をタップすると説明 /
// （字下げ）読むことができます。" — the old space-split + byte-slice
// chunking made the space inside "J-DOC Reader" the only break
// opportunity (a 74/144 px line) and cut を (CP932 0x82 0xF0) in
// half across lines, so the trail byte rendered as a blank indent
// and を vanished. In Japanese mode every Japanese character is a
// break opportunity and a double-byte character is never split
// (ToDo 84 rule, _fitLineBytesJp).
'use strict';
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');

let pass = 0, fail = 0; const fails = [];
function chk(name, cond, extra) { if (cond) { pass++; } else { fail++; fails.push(name + (extra !== undefined ? ' got=' + JSON.stringify(extra) : '')); } }

function makeOs(langType) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const img = palm.sysPrefsBytes();
  img[10] = langType; // 0 = English, 6 = Japanese
  palm.setSysPrefsBytes(img);
  return palm;
}

// J-DOC Reader welcome alert message, CP932 bytes exactly as stored
// in the talt resource of JDocReaderJ.prc.
const MSG = String.fromCharCode(...[137, 230, 150, 202, 137, 186, 130, 201, 130, 160, 130, 233, 79, 75, 131, 123, 131, 94, 131, 147, 130, 240, 137, 159, 130, 181, 130, 189, 140, 227, 129, 65, 137, 230, 150, 202, 130, 201, 140, 187, 130, 234, 130, 233, 129, 117, 74, 45, 68, 79, 67, 32, 82, 101, 97, 100, 101, 114, 130, 201, 130, 194, 130, 162, 130, 196, 129, 118, 130, 240, 131, 94, 131, 98, 131, 118, 130, 183, 130, 233, 130, 198, 144, 224, 150, 190, 130, 240, 147, 199, 130, 222, 130, 177, 130, 198, 130, 170, 130, 197, 130, 171, 130, 220, 130, 183, 129, 66, 10, 10, 74, 45, 68, 79, 67, 32, 82, 101, 97, 100, 101, 114, 130, 240, 130, 168, 138, 121, 130, 181, 130, 221, 130, 173, 130, 190, 130, 179, 130, 162, 129, 66, 10, 142, 82, 147, 99, 129, 64, 146, 66, 142, 105, 10, 72, 97, 99, 107, 101, 114, 32, 68, 117, 100, 101, 45, 115, 97, 110]);

{
  const palm = makeOs(6);
  const lines = palm._wrapText(MSG, 144);
  chk('welcome alert: every line fits 144px',
    lines.every(l => palm._textWidth(l) <= 144), lines.map(l => palm._textWidth(l)));
  // Tokenize each line the way the renderer does: a split
  // double-byte character shows up as a kind-1 token of len 1
  // (lone lead byte at a line end) or a stray trail byte token.
  const jp = palm._jpSet(palm._font());
  const clean = lines.every(l => {
    for (let i = 0; i < l.length;) {
      const t = palm._tokAt(l, i, palm._font(), jp);
      if (t.kind === 1 && t.len !== 2) return false;
      i += t.len;
    }
    return true;
  });
  chk('welcome alert: no double-byte character split across lines', clean);
  chk('welcome alert: text round-trips (only break spaces/newlines dropped)',
    lines.join('').replace(/ /g, '') === MSG.replace(/\n/g, '').replace(/ /g, ''));
  chk('welcome alert: first paragraph fills its lines (no 74px line)',
    lines.slice(0, 3).every(l => palm._textWidth(l) >= 120),
    lines.slice(0, 4).map(l => palm._textWidth(l)));
  chk('welcome alert: paragraph/blank-line structure kept (8 lines)',
    lines.length === 8 && lines[4] === '', lines.length);
}

{
  // English mode keeps the old word-boundary shape.
  const palm = makeOs(0);
  const lines = palm._wrapText('The quick brown fox jumps over the lazy dog', 100);
  chk('EN wrap: breaks at spaces, lines fit',
    lines.every(l => palm._textWidth(l) <= 100) && lines.join(' ') === 'The quick brown fox jumps over the lazy dog',
    lines);
  const long = palm._wrapText('abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz', 60);
  chk('EN wrap: over-long word hard-breaks and round-trips',
    long.every(l => palm._textWidth(l) <= 60) && long.join('') === 'abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz',
    long.map(l => palm._textWidth(l)));
}

console.log('todo332-alert-wrap: ' + pass + ' pass, ' + fail + ' fail');
for (const f of fails) console.log('  FAIL ' + f);
if (!fail) console.log('ALL PASS');
process.exit(fail ? 1 : 0);
