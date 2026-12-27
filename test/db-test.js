'use strict';
/* Phase 2-5 end-to-end test: the DB app creates a database, writes and
 * reads back records, fetches a resource from its own PRC, removes a
 * record and closes the database, leaving results at 0x50000. */
const assert = require('assert');
const { CPU68K } = require('../cpu68k');
const { PalmOS } = require('../parmos');
const { launchApp } = require('../prcloader');
const { buildDbPrc } = require('../testapp/make-prc');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok -', name); }
  catch (e) { console.error('FAIL -', name); console.error(e); process.exitCode = 1; }
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, buildDbPrc());
const entrySp = cpu.a[7];
let steps = 0;
while (!palm.appExited && steps < 500000 && !cpu.error) { cpu.step(); steps++; }

const s16 = (a) => { const v = cpu.r16(a); return v > 0x7FFF ? v - 0x10000 : v; };

test('db app runs to completion with exit code 0', () => {
  assert.strictEqual(cpu.error, null);
  assert.strictEqual(palm.appExited, true);
  assert.strictEqual(palm.exitCode, 0);
  assert.strictEqual(cpu.r32(0x50000), 0x44424F4B); // 'DBOK'
  // ToDo 213: the exit must land exactly on the loader's exit
  // sentinel (0x2000, PC just past its A-line word) with SP back
  // at entry+4 (return address popped). The old lea 20(sp),sp
  // after DmRecordInfo over-cleaned by 2 bytes, so RTS popped a
  // misaligned return address and the PC ran away (surfacing in
  // the monkey test as a phantom unimplemented trap $A500).
  assert.strictEqual(cpu.pc, 0x2002);
  assert.strictEqual(cpu.a[7], entrySp + 4);
  assert.deepStrictEqual(palm.trapLog, []);
});

test('DmCreateDatabase succeeded once and failed on the duplicate', () => {
  assert.strictEqual(s16(0x50014), 0);
  assert.notStrictEqual(s16(0x50016), 0);
});

test('record counts: 2 after creates, 1 after remove', () => {
  assert.strictEqual(cpu.r16(0x50004), 2);
  assert.strictEqual(cpu.r16(0x50006), 1);
});

test('record 0 reads back identical (StrCompare == 0)', () => {
  assert.strictEqual(s16(0x50008), 0);
});

test("DmGetResource returned the PRC's tSTR resource intact", () => {
  assert.strictEqual(s16(0x5000A), 0);
});

test('record 0 has a nonzero uniqueID', () => {
  assert.notStrictEqual(cpu.r32(0x50010), 0);
});

test('the Dm traps were really used', () => {
  assert.strictEqual(palm.callCounts.get(0xA055), 2); // DmNewRecord x2
  assert.strictEqual(palm.callCounts.get(0xA076), 2); // DmWrite x2
  assert.strictEqual(palm.callCounts.get(0xA05F), 1); // DmGetResource
  assert.strictEqual(palm.callCounts.get(0xA056), 1); // DmRemoveRecord
});

test('database state is consistent after the app exits', () => {
  const db = palm.databases.find(d => d.name === 'NeiroDB');
  assert.ok(db, 'NeiroDB not registered');
  assert.strictEqual(db.records.length, 1);
  assert.strictEqual(db.openCount, 0); // closed by the app
  const prcDb = palm.databases.find(d => d.name === 'NeiroDb');
  assert.ok(prcDb && prcDb.resourceDb, 'the app PRC itself is a resource database');
});

console.log(`\n${passed} tests passed`);
