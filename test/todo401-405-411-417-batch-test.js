'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* Audit 401-405 + re-audit 411-417 (internal 326).
 * 401 onlyLatestVers, 402 category predicate, 403 guest queue
 * cap, 404 Pref V10 persistence, 405 backup sysprefs scope +
 * key constants, 411 conversion/registration honesty, 412 NULL
 * safety, 413 GetCharSortValue/CaselessValue, 414 fullwidth
 * ASCII Find/Compare equivalence, 415 trail-byte 0x5E, 416
 * CP932 extension, 417 trailing incomplete lead byte. */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SP = 0x2F0000, OUT = 0x2E0000;
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install();
check('trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);
const strAt = (addr, s) => { for (let i = 0; i < s.length; i++) cpu.w8(addr + i, s.charCodeAt(i)); cpu.w8(addr + s.length, 0); };

// 401 onlyLatestVers: two DBs same type+creator, versions 1 and 2
palm.databases.push(
  { name: 'OldV', type: 0x44415441, creator: 0x74657374, version: 1, localId: 9001, records: [], resources: [] },
  { name: 'NewV', type: 0x44415441, creator: 0x74657374, version: 2, localId: 9002, records: [], resources: [] });
const nextDb = (onlyLatest) => {
  cpu.a[7] = SP;
  cpu.w16(SP, 0x0100); // newSearch true (high byte)
  cpu.w32(SP + 2, OUT); // stateP
  cpu.w32(SP + 6, 0x44415441); cpu.w32(SP + 10, 0x74657374);
  cpu.w16(SP + 14, onlyLatest ? 0x0100 : 0);
  cpu.w32(SP + 16, OUT + 4); cpu.w32(SP + 20, OUT + 8);
  palm.traps[0xA078](palm);
  return cpu.d[0] & 0xFFFF;
};
check('401 without onlyLatestVers first match is OldV', nextDb(false) === 0 &&
  cpu.r32(OUT + 8) === 9001, cpu.r32(OUT + 8));
check('401 onlyLatestVers skips OldV for NewV', nextDb(true) === 0 &&
  cpu.r32(OUT + 8) === 9002, cpu.r32(OUT + 8));

// 402 category predicate
check('402 predicate: in category', palm._recInCategory({ attr: 3 }, 3));
check('402 predicate: deleted excluded', !palm._recInCategory({ attr: 0x83 }, 0xFF));
check('402 predicate: all categories', palm._recInCategory({ attr: 5 }, 0xFF));

// 403 guest queue cap
palm.eventQueue.length = 0;
for (let i = 0; i < 200; i++) {
  cpu.a[7] = SP; cpu.w16(SP, 0x41); cpu.w16(SP + 2, 0); cpu.w16(SP + 4, 0);
  palm.traps[0xA12D](palm); // EvtEnqueueKey
}
check('403 queue capped at 128', palm.eventQueue.length === 128, palm.eventQueue.length);
check('403 full queue returns evtErrQueueFull 0x0702', (cpu.d[0] & 0xFFFF) === 0x0702,
  (cpu.d[0] & 0xFFFF).toString(16));
palm.eventQueue.length = 0;

// 404 Pref V10 round-trip
strAt(OUT, 'v10data!');
cpu.a[7] = SP; cpu.w32(SP, 0x76313074); cpu.w16(SP + 4, 3);
cpu.w32(SP + 6, OUT); cpu.w16(SP + 10, 8);
palm.traps[0xA22F](palm); // PrefSetAppPreferencesV10
for (let i = 0; i < 8; i++) cpu.w8(OUT + 0x100 + i, 0);
cpu.a[7] = SP; cpu.w32(SP, 0x76313074); cpu.w16(SP + 4, 3);
cpu.w32(SP + 6, OUT + 0x100); cpu.w16(SP + 10, 8);
palm.traps[0xA22E](palm); // PrefGetAppPreferencesV10
check('404 V10 get true at stored version', (cpu.d[0] & 0xFF) === 1);
check('404 V10 bytes round-trip', palm.readStr(OUT + 0x100) === 'v10data!');
cpu.a[7] = SP; cpu.w32(SP, 0x76313074); cpu.w16(SP + 4, 4);
cpu.w32(SP + 6, OUT + 0x100); cpu.w16(SP + 10, 8);
palm.traps[0xA22E](palm);
check('404 V10 version mismatch returns false', (cpu.d[0] & 0xFF) === 0);

// 405 backup scope includes sysprefs (template pin)
const tpl = fs.readFileSync(__dirname + '/../template.html', 'utf8');
check('405 backup slot carries sysprefs', /sysprefs: bkRaw\(LS_SYSPREFS_KEY\)/.test(tpl));

// 411 honesty
cpu.a[7] = SP; cpu.d[2] = 24; cpu.w16(SP, 1);
palm.traps[0xA2AB](palm);
check('411 GetRoutineAddress returns NULL', (cpu.d[0] >>> 0) === 0);
cpu.a[7] = SP; cpu.d[2] = 29; cpu.w16(SP, 1); cpu.w32(SP + 2, 0x100000);
palm.traps[0xA2AB](palm);
check('411 SetRoutineAddress reports error', (cpu.d[0] & 0xFFFF) === 0x2C01,
  (cpu.d[0] & 0xFFFF).toString(16));
strAt(OUT, 'abc');
cpu.a[7] = SP; cpu.d[2] = 28;
cpu.w16(SP, 0x0100); cpu.w32(SP + 2, 0); cpu.w32(SP + 6, OUT);
cpu.w32(SP + 10, OUT + 0x100); cpu.w16(OUT + 0x100, 3);
cpu.w16(SP + 14, 8 << 8); cpu.w32(SP + 16, OUT + 0x200);
cpu.w32(SP + 20, OUT + 0x104); cpu.w16(OUT + 0x104, 16);
cpu.w16(SP + 24, 8 << 8); cpu.w32(SP + 26, 0); cpu.w16(SP + 30, 0);
palm.traps[0xA2AB](palm);
check('411 same-encoding convert copies', (cpu.d[0] & 0xFFFF) === 0 &&
  palm.readStr(OUT + 0x200) === 'abc' && cpu.r16(OUT + 0x100) === 3);
cpu.a[7] = SP; cpu.d[2] = 28;
cpu.w16(SP, 0x0100); cpu.w32(SP + 2, 0); cpu.w32(SP + 6, OUT);
cpu.w32(SP + 10, OUT + 0x100); cpu.w16(OUT + 0x100, 3);
cpu.w16(SP + 14, 8 << 8); cpu.w32(SP + 16, OUT + 0x200);
cpu.w32(SP + 20, OUT + 0x104); cpu.w16(OUT + 0x104, 16);
cpu.w16(SP + 24, 11 << 8); cpu.w32(SP + 26, 0); cpu.w16(SP + 30, 0);
palm.traps[0xA2AB](palm);
check('411 unsupported convert reports error, not fake success',
  (cpu.d[0] & 0xFFFF) !== 0);

// 412 NULL safety
check('412 readStr(NULL) empty', palm.readStr(0) === '');
cpu.w8(0, 0x41); palm.writeStr(0, 'zz');
check('412 writeStr(NULL) no low-RAM write', cpu.r8(0) === 0x41 && cpu.r8(1) !== 0x7A);
cpu.w8(0, 0);

// 413 sort/caseless tables
cpu.a[7] = SP; palm.traps[0xA294](palm);
const sortP = cpu.d[0] >>> 0;
cpu.a[7] = SP; palm.traps[0xA296](palm);
const caseP = cpu.d[0] >>> 0;
check('413 tables non-NULL and distinct', sortP !== 0 && caseP !== 0 && sortP !== caseP);
check('413 caseless A folds to a', cpu.r8(caseP + 0x41) === 0x61);
check('413 sort A equals sort a', cpu.r8(sortP + 0x41) === cpu.r8(sortP + 0x61));

// 414 fullwidth ASCII equivalence (Ａ = 82 60, １ = 82 50)
check('414 TxtCompare fullwidth A > A (secondary, ToDo 394 measured)', palm._txtCompare('\x82\x60', 'A', false) === 1);
check('414 TxtCaselessCompare fullwidth A == a', palm._txtCompare('\x82\x60', 'a', true) === 0);
check('414 Find fullwidth digit', !!palm._txtFind('x\x82\x50y', '1', false));

// 415 trail byte 0x5E: ソ = 83 5E, then ^0 substitution
check('415 trail ^ not substitution',
  palm._paramString('\x83\x5E^0', ['X'], 0) === '\x83\x5EX',
  JSON.stringify(palm._paramString('\x83\x5E^0', ['X'], 0)));

// 416 CP932 extension (FA 40) collation + missing box
check('416 extension keys after JIS range, ordered by code',
  palm._txtCompare('\xFA\x40', '\xFA\x41', false) < 0 &&
  palm._txtCompare('\xFA\x40', '\x82\xA0', false) > 0);
const jp = palm._jpSet(palm._fontById(0));
if (jp) {
  const tok = palm._tokAt('\xFA\x40', 0, palm._fontById(0), jp);
  let ink = 0;
  for (let r = 0; r < jp.h; r++) for (let c = 0; c < jp.w; c++)
    if (palm._jpBit(jp, tok, r, c)) ink++;
  check('416 extension draws missing box, not blank', ink > 0, ink);
} else check('416 extension draws missing box, not blank', false, 'no jp set');

// 417 trailing incomplete lead byte
check('417 incomplete lead is word class', palm._txtCharAt('a\x82', 1).cls === 'word');
check('417 incomplete lead token len 1 kind 1',
  (() => { const t = palm._tokAt('\x82', 0, palm._fontById(0), jp || { advance: 8, kanaAdvance: 4 });
    return t.len === 1 && t.kind === 1; })());
check('417 compare incomplete vs complete differs',
  palm._txtCompare('\x82', '\x82\xA0', false) !== 0);

console.log(fails ? ('FAILURES ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
