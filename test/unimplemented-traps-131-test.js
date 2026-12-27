'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * §4-198 (ToDo 131): the four recorded unimplemented traps, called
 * by Filez / McFile on the user's phone:
 *   $A024 MemLocalIDKind     Filez x69, McFile x65
 *   $A018 MemPtrHeapID       Filez x2
 *   $A04B DmNextOpenDatabase McFile x2
 *   $A092 SysSetTrapAddress  McFile x3
 *
 * Documented prototypes (Palm OS SDK Reference, Document Number
 * 3003-002; SDK 3.5 headers):
 *   LocalIDKind MemLocalIDKind(LocalID local)        (p.631)
 *     enum { memIDPtr, memIDHandle } -- nonmovable vs movable chunk
 *   UInt16 MemPtrHeapID(MemPtr p)                    (p.635)
 *   DmOpenRef DmNextOpenDatabase(DmOpenRef currentP) (p.515)
 *     NULL first, then successive refs, NULL at the end
 *   Err SysSetTrapAddress(UInt16 trapNum, void *procP) (pp.763-764)
 *     0, or sysErrParamErr (0x0502) past the trap table
 *
 * SysSetTrapAddress: the record is kept and SysGetTrapAddress
 * reports the dispatch procP -- for a code-area patch that is
 * the resident storage copy made at install time (ToDo 218);
 * restoring the saved synthetic original clears it. Patch
 * execution and chaining to the saved
 * original were added in §4-201 (ToDo 133) and are pinned by
 * test/systrap-patch-test.js; this file pins the record semantics.
 */
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS, trapName } = require(path.join(BASE, 'parmos.js'));
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

for (const [n, name] of [[0xA024, 'MemLocalIDKind'], [0xA018, 'MemPtrHeapID'],
                         [0xA04B, 'DmNextOpenDatabase'], [0xA092, 'SysSetTrapAddress']])
  check('trap $' + n.toString(16).toUpperCase() + ' is named ' + name, trapName(n) === name, trapName(n));

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install();
for (const n of [0xA024, 0xA018, 0xA04B, 0xA092])
  check('trap $' + n.toString(16).toUpperCase() + ' is registered', typeof palm.traps[n] === 'function');
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
  'count=' + Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);

const SP = 0x30000;
function call(trap, slots) { // 32-bit stack slots; returns D0 unsigned
  cpu.a[7] = SP;
  slots.forEach((v, i) => cpu.w32(SP + i * 4, v >>> 0));
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}
function call16(trap, words) { // 16-bit-first-arg traps (Sys*TrapAddress)
  cpu.a[7] = SP;
  cpu.w16(SP, words[0]);
  if (words.length > 1) cpu.w32(SP + 2, words[1] >>> 0);
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}

// ---------- MemPtrHeapID / MemLocalIDKind ----------
const dynP = call(0xA013, [64]);            // MemPtrNew -> dynamic chunk
const dynH = call(0xA01E, [64]);            // MemHandleNew -> dynamic handle (cell)
const dynLocked = call(0xA021, [dynH]);     // MemHandleLock
const dmH = call(0xA059, [0, 64]);          // DmNewHandle -> storage handle
const dmLocked = call(0xA021, [dmH]);
check('dynamic chunk is in heap 0', call(0xA018, [dynP]) === 0, call(0xA018, [dynP]));
check('locked dynamic chunk is in heap 0', call(0xA018, [dynLocked]) === 0);
check('storage chunk is in heap 1', call(0xA018, [dmLocked]) === 1, call(0xA018, [dmLocked]));
check('unknown pointer reports heap 0', call(0xA018, [0x12345]) === 0);
check('NULL reports heap 0', call(0xA018, [0]) === 0);

check('handle cell LocalID is memIDHandle (1)', call(0xA024, [dynH]) === 1, call(0xA024, [dynH]));
check('storage handle cell LocalID is memIDHandle (1)', call(0xA024, [dmH]) === 1);
check('direct chunk address is memIDPtr (0)', call(0xA024, [dynP]) === 0, call(0xA024, [dynP]));
check('NULL is memIDPtr (0)', call(0xA024, [0]) === 0);
check('unknown value is memIDPtr (0)', call(0xA024, [0x12345]) === 0);

// Database / record / resource LocalIDs.
const db = palm._createDb('Trap131TestDB', 0x74657374, 0x44415441, false);
const ref1 = palm._openDb(db);
const IDXP = 0x31000;
cpu.w16(IDXP, 0xFFFF);
const recH = call(0xA055, [ref1, IDXP, 32]); // DmNewRecord
const recLocked = call(0xA021, [recH]);
check('record chunk is in heap 1 (storage)', call(0xA018, [recLocked]) === 1);
check('database LocalID is memIDHandle (1)', call(0xA024, [db.localId]) === 1, db.localId.toString(16));
check('record chunkID (cell) is memIDHandle (1)', call(0xA024, [db.records[0].cell]) === 1);
const resDb = palm._createDb('Trap131ResDB', 0x74657374, 0x6170706C, true);
resDb.resources = [{ type: 0x636F6465, id: 1, size: 4 }, { type: 0x636F6465, id: 2, size: 4 }];
check('resource LocalID is memIDHandle (1)', call(0xA024, [resDb.localId + 4]) === 1);
check('past-the-end resource LocalID is memIDPtr (0)', call(0xA024, [resDb.localId + 8]) === 0);

// ---------- DmNextOpenDatabase ----------
const ref2 = palm._openDb(db);              // duplicate open: separate ref
const ref3 = palm._openDb(resDb);
resDb.enumRef = 0x2F0000;                   // enumeration token sits in openDbs...
palm.openDbs.set(resDb.enumRef, resDb);     // ...but is not an open
const seen = [];
let cur = call(0xA04B, [0]);
while (cur) { seen.push(cur); cur = call(0xA04B, [cur]); }
check('enumeration yields each open ref once, in open order',
  JSON.stringify(seen) === JSON.stringify([ref1, ref2, ref3]), JSON.stringify(seen));
check('enumeration token is not enumerated', !seen.includes(resDb.enumRef));
check('past the last open ref is NULL', call(0xA04B, [ref3]) === 0);
check('unknown currentP is NULL', call(0xA04B, [0x12345]) === 0);
call(0xA04A, [ref2]);                       // DmCloseDatabase(ref2)
const seen2 = [];
cur = call(0xA04B, [0]);
while (cur) { seen2.push(cur); cur = call(0xA04B, [cur]); }
check('closed ref drops out of the enumeration',
  JSON.stringify(seen2) === JSON.stringify([ref1, ref3]), JSON.stringify(seen2));

// ---------- SysSetTrapAddress / SysGetTrapAddress ----------
const SYNTH = (n) => 0x10000000 + (n - 0xA000) * 4;
const orig = call16(0xA093, [0xA0C5]);     // StrCopy original
check('original is the synthetic address', orig === SYNTH(0xA0C5), '0x' + orig.toString(16));
check('installing a patch returns errNone', call16(0xA092, [0xA0C5, 0x100500]) === 0);
check('SysGetTrapAddress reports the resident-copy dispatch procP (ToDo 218)',
  call16(0xA093, [0xA0C5]) === palm._trapOverrides.get(0xA0C5) &&
  call16(0xA093, [0xA0C5]) !== 0x100500 &&
  palm._trapPatchOwners.get(0xA0C5).originalProc === 0x100500 &&
  palm._trapPatchOwners.get(0xA0C5).source.kind === 'code',
  '0x' + call16(0xA093, [0xA0C5]).toString(16));
check('other traps are unaffected', call16(0xA093, [0xA0CF]) === SYNTH(0xA0CF));
// The HLE handler itself is untouched by installing a patch (patch
// execution through dispatch is pinned in systrap-patch-test.js).
cpu.w32(SP, 0x32000); cpu.w32(SP + 4, 0x32100);
palm.writeStr(0x32100, 'patched?');
cpu.a[7] = SP; palm.traps[0xA0C5](palm);
check('HLE StrCopy handler still copies when called directly', palm.readStr(0x32000, 32) === 'patched?',
  palm.readStr(0x32000, 32));
check('restoring the saved original returns errNone', call16(0xA092, [0xA0C5, orig]) === 0);
check('restore clears the record', call16(0xA093, [0xA0C5]) === SYNTH(0xA0C5));
check('NULL procP also clears', call16(0xA092, [0xA0C5, 0x100500]) === 0 &&
  call16(0xA092, [0xA0C5, 0]) === 0 && call16(0xA093, [0xA0C5]) === SYNTH(0xA0C5));
check('trap number below the table is sysErrParamErr', call16(0xA092, [0x1234, 0x100500]) === 0x0502,
  '0x' + call16(0xA092, [0x1234, 0x100500]).toString(16));
check('trap number above the table is sysErrParamErr', call16(0xA092, [0xB000, 0x100500]) === 0x0502);
check('SysSetTrapAddress itself now counts as implemented',
  call16(0xA093, [0xA092]) === SYNTH(0xA092) && call16(0xA093, [0xA092]) !== SYNTH(0xA08A));

check('no unimplemented traps logged', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
check('no errors logged', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
