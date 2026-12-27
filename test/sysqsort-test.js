'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * §4-83: trap $A0AB was unimplemented (user's error log, 2026-11-28
 * 14:38:33, Insider, creator 'SBIN'). Identified from the public
 * trap tables as SysQSort:
 *   void SysQSort(void *baseP, UInt16 numEntries, UInt16 entrySize,
 *                 CmpFuncPtr comparF, Int32 context)
 *   CmpFuncPtr = Int16 (*)(const void *e1, const void *e2, Int32)
 * Insider's .prc exists only on the user's phone, so verification
 * is synthetic: testapp/qsorttest.asm sorts three array shapes
 * through real app-side comparators (signed words, key/tag records
 * whose payload bytes must travel with their keys, and descending
 * signed longs), checks the context argument arrives unchanged,
 * and confirms degenerate calls (0 / 1 entries) never invoke the
 * comparator.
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

check('trap $A0AB is named SysQSort', trapName(0xA0AB) === 'SysQSort', trapName(0xA0AB));

const src = fs.readFileSync(path.join(__dirname, '../testapp/qsorttest.asm'), 'utf8');
const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('QSortTest', 'QSRT', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
check('SysQSort is registered', typeof palm.traps[0xA0AB] === 'function');
check('implemented trap count matches source definitions', Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
  'count=' + Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);

launchApp(cpu, palm, prcBytes);
let steps = 0;
while (!cpu.halted && steps < 2000000) { cpu.step(); steps++; }
check('app exits cleanly', palm.appExited === true && !cpu.error, cpu.error || '');
check('app completed (QSOK magic)', cpu.r32(0x52000) === 0x51534F4B,
  'magic=0x' + cpu.r32(0x52000).toString(16));
check('SysQSort called 5 times', (palm.callCounts.get(0xA0AB) || 0) === 5,
  'calls=' + (palm.callCounts.get(0xA0AB) || 0));
check('no unimplemented traps logged', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
check('no errors logged', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));

// sort 1: 12 signed words at $51000
const words = [];
for (let i = 0; i < 12; i++) { const v = cpu.r16(0x51000 + i * 2); words.push(v > 0x7FFF ? v - 0x10000 : v); }
check('words sorted ascending', JSON.stringify(words) === JSON.stringify([-100, -3, -3, 0, 1, 5, 7, 7, 12, 42, 256, 999]),
  JSON.stringify(words));
check('word comparator received its context unchanged', cpu.r32(0x52008) === 0x12345678,
  'ctx=0x' + cpu.r32(0x52008).toString(16));
check('degenerate calls never invoked the comparator', cpu.r32(0x52010) === 0,
  'callsAfterDegenerate=' + cpu.r32(0x52010));
check('word comparator ran for the real sort', cpu.r32(0x52004) > 0, 'calls=' + cpu.r32(0x52004));

// sort 2: 9 records of 6 bytes at $51100 (Int16 key, tag byte, pad)
const recs = [];
for (let i = 0; i < 9; i++) {
  const off = 0x51100 + i * 6;
  const kv = cpu.r16(off);
  recs.push({ key: kv > 0x7FFF ? kv - 0x10000 : kv, tag: String.fromCharCode(cpu.r8(off + 2)) });
}
check('record keys sorted ascending', JSON.stringify(recs.map(r => r.key)) === JSON.stringify([-40, -5, -5, 0, 12, 30, 30, 30, 77]),
  JSON.stringify(recs.map(r => r.key)));
const tagByKey = { '-40': ['I'], '-5': ['B', 'E'], '0': ['D'], '12': ['G'], '30': ['A', 'C', 'H'], '77': ['F'] };
check('record payloads travelled with their keys',
  recs.every(r => (tagByKey[String(r.key)] || []).includes(r.tag)) &&
  JSON.stringify(recs.map(r => r.tag).sort()) === JSON.stringify(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I']),
  JSON.stringify(recs));
check('record comparator received its context unchanged', (cpu.r32(0x5200C) >>> 0) === 0xDEADBEEF,
  'ctx=0x' + (cpu.r32(0x5200C) >>> 0).toString(16));

// sort 3: 40 signed longs at $51200, filled descending (180, 173, ..., -93)
const longs = [];
for (let i = 0; i < 40; i++) { const v = cpu.r32(0x51200 + i * 4); longs.push(v | 0); }
const expectedLongs = Array.from({ length: 40 }, (_, i) => -93 + i * 7);
check('longs sorted ascending (descending input)', JSON.stringify(longs) === JSON.stringify(expectedLongs),
  'first=' + longs[0] + ' last=' + longs[39]);

console.log(fails === 0 ? 'SYSQSORT ALL PASS' : ('SYSQSORT FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
