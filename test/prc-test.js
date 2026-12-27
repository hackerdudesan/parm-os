'use strict';
/* Phase 2 end-to-end test: build the test .prc, parse it, launch it on the
 * CPU with the PalmOS layer installed, and verify every result the app
 * leaves at 0x50000, the exit path, and the unimplemented-trap log. */
const assert = require('assert');
const { CPU68K } = require('../cpu68k');
const { PalmOS, HEAP_SIZE } = require('../parmos');
const { parsePrc, launchApp } = require('../prcloader');
const { buildTestPrc } = require('../testapp/make-prc');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok -', name); }
  catch (e) { console.error('FAIL -', name); console.error(e); process.exitCode = 1; }
}

const prcBytes = buildTestPrc();
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
let info = null;

test('PRC parses: header fields and resources', () => {
  const prc = parsePrc(prcBytes);
  assert.strictEqual(prc.name, 'NeiroTest');
  assert.strictEqual(prc.type, 'appl');
  assert.strictEqual(prc.creator, 'NERO');
  assert.strictEqual(prc.resources.length, 2);
  assert.strictEqual(prc.find('code', 0).size, 8);
  assert.ok(prc.find('code', 1).size > 100);
});

test('app launches and exits cleanly with code 0', () => {
  info = launchApp(cpu, palm, prcBytes);
  assert.strictEqual(info.entry, 0x100000);
  let steps = 0;
  while (!cpu.halted && steps < 1000000) { cpu.step(); steps++; }
  assert.strictEqual(cpu.error, null);
  assert.strictEqual(palm.appExited, true);
  assert.strictEqual(palm.exitCode, 0);
});

const readStrAt = (addr) => {
  let s = '';
  for (let i = 0; i < 64; i++) { const c = cpu.r8(addr + i); if (c === 0) break; s += String.fromCharCode(c); }
  return s;
};

test('app completed all work (magic NPOK)', () => {
  assert.strictEqual(cpu.r32(0x50000), 0x4E504F4B);
});

test('MemPtrNew + StrCopy + StrCat + StrLen + MemMove results', () => {
  assert.strictEqual(cpu.r32(0x50004), 9);               // StrLen("NEIRO-OS!")
  assert.strictEqual(readStrAt(0x50010), 'NEIRO-OS!');   // copied via MemMove
});

test('MemHandleNew/Lock/Size/Unlock/Free results', () => {
  assert.strictEqual(cpu.r32(0x50038), 32);              // MemHandleSize
  assert.notStrictEqual(cpu.r32(0x5003C), 0);            // locked pointer
  assert.strictEqual(readStrAt(0x50040), 'VIA-HANDLE');  // written via locked ptr
});

test('MemSet and MemPtrSize results', () => {
  assert.strictEqual(cpu.r8(0x50030), 0xAA);
  assert.strictEqual(cpu.r32(0x50034), 64);
});

test('StrCompare / StrIToA / StrAToI results', () => {
  assert.strictEqual(cpu.r32(0x50008) | 0, -1);
  assert.strictEqual(readStrAt(0x50020), '-12345');
  assert.strictEqual(cpu.r32(0x5000C) | 0, -777);
});

test('unimplemented trap was logged by name, not fatal', () => {
  assert.strictEqual(palm.trapLog.length, 1);
  assert.strictEqual(palm.trapLog[0].trap, 0xA346);
  assert.strictEqual(palm.trapLog[0].name, 'SysReserved1');
});

test('implemented trap call counts look right', () => {
  assert.strictEqual(palm.callCounts.get(0xA013), 1); // MemPtrNew
  assert.strictEqual(palm.callCounts.get(0xA0C5), 2); // StrCopy x2
  assert.strictEqual(palm.callCounts.get(0xA026), 2); // MemMove x2
  assert.strictEqual(palm.callCounts.get(0xA012), 1); // MemChunkFree
});

test('heap fully coalesces after the app frees everything', () => {
  // All free space must be back in a single block. (The OS keeps one tiny
  // used block of its own: the launched PRC's database LocalID token.)
  const free = palm.heap.blocks.filter(b => !b.used);
  assert.strictEqual(free.length, 1);
  const usedBytes = palm.heap.blocks.filter(b => b.used).reduce((s, b) => s + b.size, 0);
  assert.strictEqual(free[0].size, HEAP_SIZE - usedBytes);
});

console.log(`\n${passed} tests passed`);
