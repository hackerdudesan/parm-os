'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/McFile.prc');
/*
 * §4-250 (ToDo 172): McFile 2.11 (JP) "本体/メディア情報"
 * (Tools menu, item 1407, form 2100) showed capacity / used /
 * free all as "0 Kbyte".
 *
 * Root cause (measured 2026-12-10, headless, McFile alone):
 * McFile's heap census (two identical sites in code 2) is
 *   n = MemNumHeaps(0);
 *   for (i = 0; i < n - 1; i++) {
 *     id = MemHeapID(0, i);
 *     if (MemHeapFlags(id) & 1) continue;   // read-only (ROM)
 *     if (MemHeapDynamic(id)) continue;
 *     capacity += MemHeapSize(id);
 *     MemHeapFreeBytes(id, &free, &max); freeTotal += free;
 *   }
 * i.e. it assumes the last heap is the ROM heap and excludes
 * it by count. That matches the documented semantics: the
 * Palm OS SDK Reference (Document 3003-002, Memory Manager
 * p.634) says MemNumHeaps returns the number of heaps
 * "including ROM- and RAM-based heaps", MemNumRAMHeaps the
 * RAM heaps only, and MemHeapFlags (p.628) sets
 * memHeapFlagReadOnly on ROM-based heaps. Parm reported
 * MemNumHeaps == 2 (dynamic + storage, no ROM heap), so the
 * loop ran only i = 0, skipped the dynamic heap, and never
 * reached storage: capacity/used/free stayed 0 and the
 * usage-bar percentage divided by zero.
 *
 * Fix: the heap census model gains heap 2 = ROM
 * (MemNumHeaps == 3, MemNumRAMHeaps == 2,
 * MemHeapFlags(2) == memHeapFlagReadOnly,
 * MemHeapSize(2) == 0x180000 as MemCardInfo's romSizeP,
 * MemHeapFreeBytes(2) == 0). The synthetic pins live in
 * memheap-layout-test.js; this test drives the real McFile
 * through its menu and checks the displayed figures.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');

const PEN = 0xFF0000;
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(__dirname, '../testapp/McFile.prc'))), {
  systemBytes: new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'))),
});
const run = (n) => { for (let i = 0; i < n && !cpu.halted && !palm.appExited && !cpu.error; i++) cpu.step(); };
const tap = (x, y) => {
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(400000);
  cpu.mem[PEN] = 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(400000);
};

run(3000000);
check('McFile reaches its main form (1000)', !!(palm.activeForm && palm.activeForm.id === 1000),
  'form=' + (palm.activeForm && palm.activeForm.id));

// Tools menu (pull-down 1) -> 本体 メディア情報 (item 1407, index 7)
palm.pressMenuButton(); run(400000);
check('menu opens', !!palm.menuUI);
if (palm.menuUI) {
  const t = palm.menuUI.titleXs[1];
  tap(t.x + 5, 5);
  check('Tools pull-down opens', !!palm.menuUI && palm.menuUI.open === 1,
    'open=' + (palm.menuUI && palm.menuUI.open));
}
if (palm.menuUI && palm.menuUI.pull) {
  const pull = palm.menuUI.pull;
  tap(pull.x + 20, pull.y + 1 + 7 * 11 + 5);
}
run(2000000);

check('media-info form (2100) opens', !!(palm.activeForm && palm.activeForm.id === 2100),
  'form=' + (palm.activeForm && palm.activeForm.id));
check('census calls MemNumHeaps once', (palm.callCounts.get(0xA007) || 0) === 1,
  'calls=' + (palm.callCounts.get(0xA007) || 0));
check('census reaches MemHeapSize/MemHeapFreeBytes (storage heap)',
  (palm.callCounts.get(0xA00C) || 0) >= 1 && (palm.callCounts.get(0xA00B) || 0) >= 1,
  'size=' + (palm.callCounts.get(0xA00C) || 0) + ' free=' + (palm.callCounts.get(0xA00B) || 0));

const fieldText = (id) => {
  const o = palm.activeForm && palm.activeForm.objects.find(o => o.id === id);
  return o ? (o.fieldText || '') : null;
};
const capacity = fieldText(2105), used = fieldText(2106), free = fieldText(2107);
check('capacity field shows 4096 Kbyte (4 MiB LocalStorage, ToDo 474)', capacity === '4096 Kbyte', JSON.stringify(capacity));
// McFile displays used/free in whole Kbyte (bytes >> 10) of the
// storage model: free = the host LocalStorage residual (unseeded
// headless = full capacity), used = capacity - free.
const expFreeBytes = 0x400000;
const expFreeK = Math.floor(expFreeBytes / 1024);
const expUsedK = Math.floor((0x400000 - expFreeBytes) / 1024);
check('free field matches the storage model', free === expFreeK + ' Kbyte',
  JSON.stringify(free) + ' expected=' + expFreeK + ' Kbyte');
check('used field matches (capacity - free) >> 10', used === expUsedK + ' Kbyte',
  JSON.stringify(used) + ' expected=' + expUsedK + ' Kbyte');
check('no divide-by-zero / error log entries', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));
check('no unimplemented traps', palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
check('no cpu error', !cpu.error, cpu.error || '');

console.log(fails === 0 ? 'MCFILE-MEDIA-INFO ALL PASS' : ('MCFILE-MEDIA-INFO FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
