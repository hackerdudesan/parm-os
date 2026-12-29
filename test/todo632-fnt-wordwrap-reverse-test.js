'use strict';
/*
 * ToDo 632: FntWordWrapReverseNLines ($A2E3), called by MiniWrite
 * (397 monkey chunk11 shard0, input 7,536).
 *
 * Official spec (Palm OS SDK Reference, Fonts chapter; SDK 3.5
 * Font.h / CoreTraps.h sysTrapFntWordWrapReverseNLines 0xA2E3):
 *   void FntWordWrapReverseNLines(Char const *const chars,
 *     UInt16 maxWidth, UInt16 *linesToScrollP, UInt16 *scrollPosP)
 *   "Word wrap a text string backwards by the number of lines
 *    specified. The character position of the start of the first
 *    line and the number of lines that are actually word wrapped
 *    are returned."
 *   linesToScrollP: number of lines to scroll; on return, the
 *     number of lines that were scrolled.
 *   scrollPosP: byte offset of the first character; on return,
 *     the first character after wrapping.
 *
 * So: given the byte offset of the current first visible
 * character, move it back N wrapped lines (at maxWidth in the
 * current font), clamped at the start of the string, and report
 * how many lines were actually moved.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { EXPECTED_TRAP_COUNT, implementedTrapCount } =
  require('./trap-count.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  return { cpu, palm };
}
const SP = 0x2F0000, BUF = 0x2D0000;
function writeStr(cpu, p, s) {
  for (let i = 0; i < s.length; i++) cpu.w8(p + i, s.charCodeAt(i));
  cpu.w8(p + s.length, 0);
}
// Call $A2E3 with (chars, maxWidth, &lines, &pos); return [lines, pos].
function reverse(cpu, palm, text, maxWidth, lines, pos) {
  writeStr(cpu, BUF, text);
  cpu.w16(BUF + 0x100, lines);
  cpu.w16(BUF + 0x102, pos);
  cpu.a[7] = SP;
  for (let i = 0; i < 32; i++) cpu.w8(SP + i, 0);
  cpu.w32(SP, BUF);
  cpu.w16(SP + 4, maxWidth);
  cpu.w32(SP + 6, BUF + 0x100);
  cpu.w32(SP + 10, BUF + 0x102);
  palm._dispatchHle(0xA2E3);
  return [cpu.r16(BUF + 0x100), cpu.r16(BUF + 0x102)];
}

{ const { palm } = makeOs();
  check('trap implemented', typeof palm.traps[0xA2E3] === 'function');
  check('trap name', trapName(0xA2E3) === 'FntWordWrapReverseNLines',
    trapName(0xA2E3));
  check('trap count derived', EXPECTED_TRAP_COUNT === implementedTrapCount(palm) &&
    EXPECTED_TRAP_COUNT >= 765, EXPECTED_TRAP_COUNT);
}

{ const { cpu, palm } = makeOs();
  const text = 'one two three four five six seven eight nine ten';
  const width = 40;
  // Forward-wrap line starts, the reference the reverse walk must
  // land on (same core as FntWordWrap / FldWordWrap).
  const starts = palm._wrapFieldText(text, width, palm._font())
    .map(l => l.start);
  check('setup wraps to >3 lines', starts.length > 3, starts.join(','));

  // From the start of line 3, back 1 line -> start of line 2.
  let [lines, pos] = reverse(cpu, palm, text, width, 1, starts[3]);
  check('back 1 from line3', lines === 1 && pos === starts[2],
    `${lines},${pos} want 1,${starts[2]}`);

  // Back 2 lines -> start of line 1.
  [lines, pos] = reverse(cpu, palm, text, width, 2, starts[3]);
  check('back 2 from line3', lines === 2 && pos === starts[1],
    `${lines},${pos} want 2,${starts[1]}`);

  // Asking for more lines than exist clamps at 0 and reports the
  // number actually scrolled.
  [lines, pos] = reverse(cpu, palm, text, width, 99, starts[3]);
  check('back 99 clamps at start', lines === 3 && pos === 0,
    `${lines},${pos} want 3,0`);

  // Already at the top: nothing scrolls.
  [lines, pos] = reverse(cpu, palm, text, width, 1, 0);
  check('at top no scroll', lines === 0 && pos === 0, `${lines},${pos}`);

  // Zero lines requested: position unchanged.
  [lines, pos] = reverse(cpu, palm, text, width, 0, starts[2]);
  check('zero lines unchanged', lines === 0 && pos === starts[2],
    `${lines},${pos}`);

  // Newlines are line boundaries too.
  const nl = 'aa\nbb\ncc\ndd';
  [lines, pos] = reverse(cpu, palm, nl, 160, 2, 9); // start of "dd"
  check('newline lines back 2', lines === 2 && pos === 3,
    `${lines},${pos} want 2,3`);

  // Empty string / single line: no scroll.
  [lines, pos] = reverse(cpu, palm, '', 40, 1, 0);
  check('empty no scroll', lines === 0 && pos === 0, `${lines},${pos}`);
  [lines, pos] = reverse(cpu, palm, 'short', 160, 1, 0);
  check('single line no scroll', lines === 0 && pos === 0,
    `${lines},${pos}`);
}

console.log(fails ? `FAILURES ${fails}` : 'ALL PASS');
process.exit(fails ? 1 : 0);
