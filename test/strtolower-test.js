'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * §4-94 (ToDo 16): trap $A0CF was unimplemented (user's error log,
 * 2026-11-28 18:53: Insider, creator 'SBIN', x56). Identified from
 * the public trap tables as StrToLower:
 *   Char *StrToLower(Char *dst, const Char *src)
 * It copies src into dst folding upper-case letters to lower case
 * and returns dst. Insider's .prc exists only on the user's phone,
 * so verification is synthetic: testapp/strlowertest.asm runs four
 * cases (separate buffers, in place, empty string, nothing to fold)
 * and records the returned pointers.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp, APP_BASE } = require('../prcloader.js');
const { assembleWithSymbols } = require('../asm68k.js');
const { wrapPrc } = require('../testapp/make-prc.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

check('trap $A0CF is named StrToLower', trapName(0xA0CF) === 'StrToLower', trapName(0xA0CF));

const src = fs.readFileSync(path.join(__dirname, '../testapp/strlowertest.asm'), 'utf8');
const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('StrLowerTest', 'SLWT', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
check('StrToLower is registered', typeof palm.traps[0xA0CF] === 'function');
check('implemented trap count matches source definitions', Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
  'count=' + Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);

launchApp(cpu, palm, prcBytes);
let steps = 0;
while (!cpu.halted && steps < 2000000) { cpu.step(); steps++; }
check('app exits cleanly', palm.appExited === true && !cpu.error, cpu.error || '');
check('app completed (SLOK magic)', cpu.r32(0x52000) === 0x534C4F4B,
  'magic=0x' + cpu.r32(0x52000).toString(16));
check('StrToLower called 4 times', (palm.callCounts.get(0xA0CF) || 0) === 4,
  'calls=' + (palm.callCounts.get(0xA0CF) || 0));
check('no unimplemented traps logged', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
check('no errors logged', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));

function memStr(addr) {
  let s = '';
  for (let i = 0; i < 256; i++) { const b = cpu.r8(addr + i); if (b === 0) break; s += String.fromCharCode(b); }
  return s;
}
// case 1: separate buffers
check('case 1 folds to lower case', memStr(0x51100) === 'hello world! 123 xyz', JSON.stringify(memStr(0x51100)));
check('case 1 leaves the source untouched', memStr(0x51000) === 'HeLLo WORLD! 123 XyZ', JSON.stringify(memStr(0x51000)));
check('case 1 returns dst', cpu.r32(0x52004) === 0x51100, 'ret=0x' + cpu.r32(0x52004).toString(16));
// case 2: in place
check('case 2 folds in place', memStr(0x51200) === 'abc def', JSON.stringify(memStr(0x51200)));
check('case 2 returns dst', cpu.r32(0x52008) === 0x51200, 'ret=0x' + cpu.r32(0x52008).toString(16));
// case 3: empty string
check('case 3 empty string stays empty', memStr(0x51300) === '' && cpu.r8(0x51300) === 0);
check('case 3 returns dst', cpu.r32(0x5200C) === 0x51300, 'ret=0x' + cpu.r32(0x5200C).toString(16));
// case 4: nothing to fold
check('case 4 copies unchanged', memStr(0x51500) === 'abc 123 !', JSON.stringify(memStr(0x51500)));
check('case 4 returns dst', cpu.r32(0x52010) === 0x51500, 'ret=0x' + cpu.r32(0x52010).toString(16));

console.log(fails === 0 ? 'STRTOLOWER ALL PASS' : ('STRTOLOWER FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
