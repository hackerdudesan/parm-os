'use strict';
/* ToDos 515-517: Parm-side fixes from the 2026-12-23
 * rotation-40 monkey run (120,000 inputs completed).
 * 515 SysInfo: an 8-byte 'code' 0 (above/below only, no
 *     jump table) was ignored by _sysAppStartup, leaving
 *     the globals unallocated; heap allocations overwrote
 *     the app's function pointers (group4/illegal-opcode
 *     callback faults + abnormal exits).
 * 516 KMoveColor: the app reads/writes the color-hardware
 *     framebuffer at 0x1F000000 directly; the 24-bit mask
 *     folded that onto low RAM, overwriting OS sentinels
 *     with bitmap data (bad-EA callback faults, $ABAB
 *     library-trap hits from the data). The hardware
 *     window now aliases Parm's framebuffer.
 * 517 ChordPad/McFile: McFile's LstHandleEvent patch body
 *     is its own 'code' resource materialized via
 *     DmGetResource, classified kind 'resource', so the
 *     outgoing-self-patch drop missed it and it ran under
 *     the next app's A5. A 'code'-typed resource body
 *     owned+installed by the outgoing app is temporary;
 *     non-'code' Hack bodies stay resident. */
const fs = require('fs');
const path = require('path');
const { CPU68K, FB_ADDR } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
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
  return { cpu, palm };
}
{ // 516 framebuffer alias
  const cpu = new CPU68K();
  cpu.w8(0x1F002040, 0xAB);
  check('hw FB byte write lands in framebuffer',
    cpu.mem[FB_ADDR + 0x2040] === 0xAB);
  check('hw FB byte write does not touch low RAM',
    cpu.mem[0x2040] === 0);
  cpu.w16(0x1F000100, 0x1234);
  check('hw FB word round-trips', cpu.r16(0x1F000100) === 0x1234 &&
    cpu.r16(FB_ADDR + 0x100) === 0x1234);
  cpu.w32(0x1F000200, 0xDEADBEEF);
  check('hw FB long round-trips',
    (cpu.r32(0x1F000200) >>> 0) === 0xDEADBEEF &&
    (cpu.r32(FB_ADDR + 0x200) >>> 0) === 0xDEADBEEF);
  cpu.w8(FB_ADDR + 0x300, 0x5A);
  check('framebuffer visible through hw window',
    cpu.r8(0x1F000300) === 0x5A);
  cpu.w8(0x2040, 0x77);
  check('low RAM still plain RAM', cpu.r8(0x2040) === 0x77 &&
    cpu.r8(0x1F002040) === 0xAB);
}
{ // 517 outgoing self-patch classification
  const { palm } = makeOs();
  const id = { name: 'McFile', type: 'appl', creator: 'McFl' };
  palm.appDb = { name: 'McFile', type: 'appl', creator: 'McFl' };
  const owner = (source, ownerDb, installerDb) =>
    ({ source, ownerDb: ownerDb || id, installerDb: installerDb || id });
  check('own code-resource patch is outgoing-temporary',
    palm._isOutgoingSelfPatch(
      owner({ kind: 'resource', resType: 'code', resId: 2 })) === true);
  check('own code-segment patch still temporary',
    palm._isOutgoingSelfPatch(
      owner({ kind: 'code', segment: 1 })) === true);
  check('own non-code resource (Hack shape) stays resident',
    palm._isOutgoingSelfPatch(
      owner({ kind: 'resource', resType: 'HACK', resId: 1000 })) === false);
  check('manager-installed code patch stays resident',
    palm._isOutgoingSelfPatch(owner(
      { kind: 'resource', resType: 'code', resId: 2 },
      { name: 'HackApp', type: 'appl', creator: 'HACK' })) === false);
}
{ // 515 SysInfo 8-byte code 0: globals fully allocated
  const sysinfo = path.join(__dirname, '../testapp/SysInfo.prc');
  if (!fs.existsSync(sysinfo)) {
    console.log('SKIP SysInfo fixture absent');
  } else {
    const { cpu, palm } = makeOs();
    const system = new Uint8Array(fs.readFileSync(
      path.join(__dirname, '../bundleApp/System.prc')));
    launchApp(cpu, palm, new Uint8Array(fs.readFileSync(sysinfo)),
      { systemBytes: system });
    for (let i = 0; i < 20000000 && !cpu.error && !palm.appExited; i++)
      cpu.step();
    check('SysInfo launches without CPU error', !cpu.error, cpu.error);
    check('SysInfo does not exit abnormally', !palm.appExited);
    // activeForm is null in this headless drive even when
    // healthy (apptry shows the same); the globals checks
    // below are the regression pin.
    const chunk = palm.globalsBase;
    const block = chunk && palm.heap._find(chunk);
    check('globals chunk covers above+below (0x1cf5+4)',
      !!block && palm.heap.logicalSize(block) >= 0x1CF9,
      block && palm.heap.logicalSize(block));
    check('A5 sits below-sized into the chunk',
      cpu.a[5] === chunk + 4, cpu.a[5].toString(16));
  }
}
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
