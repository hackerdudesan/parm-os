'use strict';
/*
 * §4-193 (ToDo 127): trap $A030 = MemHandleDataStorage, called by
 * Address2 on its Send/vCard path (PIM monkey test 10000 inputs,
 * 2 calls, first at input #4008, seed 0xc17baa).
 *
 * Documented prototype (Palm OS SDK Reference, Memory Manager,
 * p.621):
 *   Boolean MemHandleDataStorage(MemHandle h)
 * True if the handle is part of a data storage heap; if not, it is
 * a handle in the dynamic heap. Parm keeps every chunk in one
 * emulated heap, so the answer is the chunk's provenance: Data
 * Manager chunks (records, resources, DmNewHandle) are storage,
 * MemHandleNew chunks are dynamic.
 */
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS, trapName } = require(path.join(BASE, 'parmos.js'));
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

check('trap $A030 is named MemHandleDataStorage',
  trapName(0xA030) === 'MemHandleDataStorage', trapName(0xA030));

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install();
check('MemHandleDataStorage is registered', typeof palm.traps[0xA030] === 'function');

const SP = 0x30000;
// Call a trap handler with 32-bit stack slots; returns D0 unsigned.
function call(trap, slots) {
  cpu.a[7] = SP;
  slots.forEach((v, i) => cpu.w32(SP + i * 4, v >>> 0));
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}
const dataStorage = (h) => call(0xA030, [h]);

// Dynamic heap: MemHandleNew.
const dynH = call(0xA01E, [64]); // MemHandleNew(64)
check('MemHandleNew returns a handle', dynH !== 0);
check('dynamic-heap handle reports false', dataStorage(dynH) === 0, dataStorage(dynH));

// Storage heap, unattached: DmNewHandle(ref, size).
const dmH = call(0xA059, [0, 64]);
check('DmNewHandle returns a handle', dmH !== 0);
check('DmNewHandle chunk reports true', dataStorage(dmH) === 1, dataStorage(dmH));

// Storage heap, attached: a database record via DmNewRecord.
const db = palm._createDb('DataStorageTestDB', 0x74657374, 0x44415441, false);
const ref = palm._openDb(db);
const IDXP = 0x31000;
cpu.w16(IDXP, 0xFFFF); // append
const recH = call(0xA055, [ref, IDXP, 32]); // DmNewRecord(ref, indexP, size)
check('DmNewRecord returns a handle', recH !== 0);
check('record handle reports true', dataStorage(recH) === 1, dataStorage(recH));

// Provenance survives a resize that moves the chunk: grow the
// record well past its neighbours, then re-ask.
cpu.a[7] = SP;
cpu.w32(SP, ref); cpu.w16(SP + 4, 0); cpu.w32(SP + 6, 4000);
palm.traps[0xA05D](palm); // DmResizeRecord(ref, 0, 4000)
check('resized record still reports true', dataStorage(recH) === 1, dataStorage(recH));

// Attaching a dynamic chunk as a record makes it storage.
const dyn2 = call(0xA01E, [48]);
check('second dynamic handle reports false', dataStorage(dyn2) === 0);
const ATP = 0x31004, OLDHP = 0x31008;
cpu.w16(ATP, 0xFFFF); cpu.w32(OLDHP, 0xDEADBEEF);
call(0xA052, [ref, ATP, dyn2, OLDHP]); // DmAttachRecord(ref, atP, newH, oldHP)
check('attached record reports true', dataStorage(dyn2) === 1, dataStorage(dyn2));

// A freed dynamic chunk reused by DmNewHandle must not keep the
// old provenance, and vice versa.
call(0xA02B, [dynH]); // MemHandleFree(dynH)
const reused = call(0xA059, [0, 64]);
check('reused chunk follows its new owner (storage)', dataStorage(reused) === 1, dataStorage(reused));
call(0xA02B, [reused]); // MemHandleFree(reused)
const reused2 = call(0xA01E, [64]);
check('reused chunk follows its new owner (dynamic)', dataStorage(reused2) === 0, dataStorage(reused2));

// Invalid handles report false rather than faulting.
check('NULL handle reports false', dataStorage(0) === 0);
check('no unimplemented traps logged', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
check('no CPU error', !cpu.error, cpu.error || '');

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
