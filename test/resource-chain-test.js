'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/Galax.prc', 'testapp/PalmMJC.prc');
/*
 * ToDo 73: DmGetResource searched EVERY registered database, so an
 * app probing a resource ID it does not carry received a same-ID
 * resource from another installed (but closed) application instead
 * of missing. Bejeweled probes 'Tbmp' 2000.. as an override check
 * before falling back to its own 'aPPP' graphics; with PalmMJC /
 * Galax / Datebook installed it was handed THEIR bitmaps and the
 * fallback never ran -- the user's "other apps' bitmaps" display.
 *
 * Documented semantics (Palm OS Programmer's Companion, Files and
 * Databases, "Using the Resource Manager"): DmGetResource "searches
 * all open resource databases ... The search starts with the most
 * recently opened database"; DmGet1Resource searches only the most
 * recently opened resource database. Installed-but-closed apps are
 * not in the chain.
 *
 * Probe (testapp/reschainprobe.asm): its own PRC carries 'Tbmp' 2000
 * starting with the marker 'OWNB'. Galax (Tbmp 2000/2001/2002, first
 * bytes 000e0010 for 2000) and PalmMJC (Tbmp 2000, first bytes
 * 00a0003c) sit next to it as CLOSED installed apps. Results block
 * at $52000:
 *   $52000 DmGetResource(2000) handle   $52004 its first 4 bytes
 *   $52008 DmGetResource(2001) handle   (expect 0)
 *   $5200C DmGet1Resource(2000) handle  $52010 its first 4 bytes
 *   $52014 DmGet1Resource(2001) handle  (expect 0)
 *   $52018 DmOpenDatabaseByTypeCreator(Galax) ref
 *   $5201C DmGetResource(2002) handle   $52020 its first 4 bytes
 *   $52024 DmGet1Resource(2002) handle  (expect == $5201C)
 *   $52028 DmGet1Resource(2000) handle  $52034 its first 4 bytes
 *          (expect Galax's: after the open, Galax heads the chain and
 *          DmGet1Resource searches only it -- not the probe's 'OWNB')
 *   $5202C DmGetResource(2000) handle   $52030 its first 4 bytes
 *          (expect Galax's again: the chain starts with Galax)
 *   $52040 completed-call counter (9)   $52100 magic 'RCOK'
 * On the pre-fix code the 2001 check fails (foreign handle leaks out
 * of a closed app) and the post-open 2000 checks fail (the old code
 * ignored open order and returned the probe's own copy).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp, parsePrc, APP_BASE } = require('../prcloader.js');
const { assembleWithSymbols } = require('../asm68k.js');
const { wrapPrc } = require('../testapp/make-prc.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
const hex = (v) => '0x' + (v >>> 0).toString(16).padStart(8, '0');

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const run = (n) => {
  let i = 0;
  while (i < n && !cpu.halted && !palm.appExited && !cpu.error) {
    try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
    i++;
  }
  return i;
};

const src = fs.readFileSync(path.join(__dirname, '../testapp/reschainprobe.asm'), 'utf8');
const { bytes, symbols } = assembleWithSymbols(src);
check('probe PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const ownTbmp = new Uint8Array(16);
ownTbmp.set([0x4F, 0x57, 0x4E, 0x42], 0); // 'OWNB'
const probe = wrapPrc('ResChainProbe', 'RCPr', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
  { type: 'Tbmp', id: 2000, data: ownTbmp },
]);
const galaxBytes = fs.readFileSync(path.join(__dirname, '../testapp/Galax.prc'));
const galaxPrc = parsePrc(galaxBytes);
const first4Of = (type, id) => { const d = galaxPrc.data(galaxPrc.find(type, id)); return (d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]; };
const galaxFirst4 = first4Of('Tbmp', 2002);
const galax2000First4 = first4Of('Tbmp', 2000);

launchApp(cpu, palm, probe, {
  systemBytes: fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc')),
  installedApps: [galaxBytes, fs.readFileSync(path.join(__dirname, '../testapp/PalmMJC.prc'))],
});
run(3000000);

check('probe completed (RCOK magic)', cpu.r32(0x52100) === 0x52434F4B, 'magic=' + hex(cpu.r32(0x52100)));
check('all 9 probe calls returned', cpu.r16(0x52040) === 9, 'counter=' + cpu.r16(0x52040));
check('no CPU error', !cpu.error, cpu.error || '');
check('probe logged no errors', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));

check('DmGetResource(2000) returns a handle', cpu.r32(0x52000) !== 0, hex(cpu.r32(0x52000)));
check('DmGetResource(2000) returns the probe\'s OWN bytes (not PalmMJC\'s)', cpu.r32(0x52004) === 0x4F574E42, hex(cpu.r32(0x52004)));
check('DmGetResource(2001) misses: closed Galax is not in the chain', cpu.r32(0x52008) === 0, hex(cpu.r32(0x52008)));
check('DmGet1Resource(2000) returns the probe\'s own bytes', cpu.r32(0x5200C) !== 0 && cpu.r32(0x52010) === 0x4F574E42, hex(cpu.r32(0x5200C)) + ' / ' + hex(cpu.r32(0x52010)));
check('DmGet1Resource(2001) misses', cpu.r32(0x52014) === 0, hex(cpu.r32(0x52014)));
check('Galax opened by type/creator', cpu.r32(0x52018) !== 0, hex(cpu.r32(0x52018)));
check('DmGetResource(2002) finds Galax\'s once Galax is open', cpu.r32(0x5201C) !== 0 && (cpu.r32(0x52020) >>> 0) === (galaxFirst4 >>> 0), hex(cpu.r32(0x5201C)) + ' / ' + hex(cpu.r32(0x52020)));
check('DmGet1Resource(2002) returns the same Galax handle', cpu.r32(0x52024) !== 0 && cpu.r32(0x52024) === cpu.r32(0x5201C), hex(cpu.r32(0x52024)));
check('DmGet1Resource(2000) is scoped to the chain head (Galax\'s bytes, not the probe\'s)', cpu.r32(0x52028) !== 0 && (cpu.r32(0x52034) >>> 0) === (galax2000First4 >>> 0), hex(cpu.r32(0x52028)) + ' / ' + hex(cpu.r32(0x52034)));
check('DmGetResource(2000) also starts at the chain head (same Galax handle)', cpu.r32(0x5202C) !== 0 && cpu.r32(0x5202C) === cpu.r32(0x52028) && (cpu.r32(0x52030) >>> 0) === (galax2000First4 >>> 0), hex(cpu.r32(0x5202C)) + ' / ' + hex(cpu.r32(0x52030)));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
