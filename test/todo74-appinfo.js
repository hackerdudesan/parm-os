'use strict';
/*
 * ToDo 74 investigation, part 3: where does the appInfo chunk's
 * +8 tail come from? Instrument Heap.alloc / resizeInPlace / free
 * from OUTSIDE (monkey-patching the instance in the harness only;
 * no source changes) during a fresh ToDoList launch that creates
 * ToDoDB, then follow every size event for the chunk that ends up
 * as the appInfo. A second run pre-fills the heap with 0xAA to tell
 * written bytes apart from unwritten slack.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp } = require(path.join(BASE, 'prcloader.js'));
const REPL = require('./local-specimen').needLocal(
  'replacement-PIM working copies',
  require('./local-specimen').replacementPimDir(), 'PARMOS_REPLACEMENT_PIM');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/System.prc')));
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/Launcher.prc')));
const todoBytes = new Uint8Array(fs.readFileSync(REPL + 'replacement/ToDoList2.prc'));
const installed = [launcherBytes, todoBytes];

function freshRun(fillHeap) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  const heap = palm.heap;
  const events = [];
  const origAlloc = heap.alloc.bind(heap);
  const origResize = heap.resizeInPlace.bind(heap);
  const origFree = heap.free.bind(heap);
  heap.alloc = (size) => { const a = origAlloc(size); events.push({ op: 'alloc', req: size, addr: a, got: a ? heap.sizeOf(a) : 0 }); return a; };
  heap.resizeInPlace = (b, ns) => { const before = b.size; const r = origResize(b, ns); events.push({ op: 'resize', addr: b.addr, from: before, req: ns, got: r }); return r; };
  heap.free = (addr) => { events.push({ op: 'free', addr }); return origFree(addr); };
  if (fillHeap) cpu.mem.fill(0xAA, 0x200000, 0x200000 + 0x100000); // HEAP_BASE..+HEAP_SIZE
  launchApp(cpu, palm, todoBytes, { systemBytes, installedApps: installed });
  let i = 0;
  while (i < 8000000 && !cpu.halted && !palm.appExited && !cpu.error) { cpu.step(); i++; }
  const db = palm.databases.find(d => d.name === 'ToDoDB');
  const aiAddr = db && db.appInfoCell ? cpu.r32(db.appInfoCell) : 0;
  const aiSize = aiAddr ? heap.sizeOf(aiAddr) : 0;
  const aiBytes = aiAddr ? Buffer.from(cpu.mem.subarray(aiAddr, aiAddr + aiSize)) : Buffer.alloc(0);
  console.log('fillHeap=' + !!fillHeap + ': appInfo addr=0x' + aiAddr.toString(16) + ' size=' + aiSize);
  console.log('  tail[276..]: ' + aiBytes.subarray(276).toString('hex'));
  console.log('  size events for the appInfo chunk:');
  for (const e of events) {
    if (e.addr === aiAddr) console.log('    ' + JSON.stringify(e));
  }
  // Also: every resize whose requested size was 270..290, anywhere.
  console.log('  all resizes requesting 270..290 bytes:');
  for (const e of events) if (e.op === 'resize' && e.req >= 270 && e.req <= 290) console.log('    ' + JSON.stringify(e));
  console.log('  all allocs requesting 270..290 bytes:');
  for (const e of events) if (e.op === 'alloc' && e.req >= 270 && e.req <= 290) console.log('    ' + JSON.stringify(e));
  return { palm, cpu };
}

freshRun(false);
freshRun(true);
console.log('done');
