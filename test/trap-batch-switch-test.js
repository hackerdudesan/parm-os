'use strict';
/*
 * ToDos 26/69: SysUIAppSwitch ($A0A7) must perform a real switch.
 *
 * Documented prototype (SystemMgr.h):
 *   Err SysUIAppSwitch(UInt16 cardNo, LocalID dbID, UInt16 cmd,
 *                      MemPtr cmdPBP)
 * The API Reference (SysAppLaunch entry) states the semantics: it
 * sends the current application an appStopEvent and then starts the
 * specified application. Parm models a switch as a launch request
 * recorded on the PalmOS object; the host environment (the page, and
 * here the harness) performs the relaunch.
 *
 * The probe (testapp/switchprobe.asm) reads the target's LocalID from
 * $53F00 -- written by this harness after the target was registered
 * as an installed app -- and calls SysUIAppSwitch with
 * cmd = sysAppLaunchCmdNormalLaunch (0). The harness then asserts:
 *   1. the call returned errNone and recorded a launch request for
 *      the target's creator;
 *   2. following the request the way the host page does (launching
 *      the named app) makes the target actually run: its PilotMain
 *      writes the 'TGT!' magic (testapp/switchtarget.asm).
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp, APP_BASE } = require('../prcloader.js');
const { assembleWithSymbols } = require('../asm68k.js');
const { wrapPrc } = require('../testapp/make-prc.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
const hex = (v) => '0x' + (v >>> 0).toString(16).padStart(8, '0');
const fourcc = (s) => (s.charCodeAt(0) << 24 | s.charCodeAt(1) << 16 | s.charCodeAt(2) << 8 | s.charCodeAt(3)) >>> 0;

function boot() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  let vnow = 0;
  palm.nowFn = () => vnow;
  const run = (n) => {
    let i = 0;
    while (i < n && !cpu.halted && !palm.appExited && !cpu.error) {
      try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
      i++;
      if ((i & 8191) === 0) vnow += 5;
    }
    return i;
  };
  return { cpu, palm, run };
}

function probePrc(asmFile, name, creator) {
  const src = fs.readFileSync(path.join(__dirname, '../testapp', asmFile), 'utf8');
  const { bytes, symbols } = assembleWithSymbols(src);
  check(name + ' PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
  return wrapPrc(name, creator, [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
  ]);
}

const systemBytes = fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'));
const targetPrc = probePrc('switchtarget.asm', 'TrapTarget', 'TGT1');
const switchPrc = probePrc('switchprobe.asm', 'TrapSwitch', 'SWP1');

// ---------- 1. The switch request ----------
const { cpu, palm, run } = boot();
launchApp(cpu, palm, switchPrc, { systemBytes, installedApps: [targetPrc] });
const targetDb = palm.databases.find(d => d.creator === fourcc('TGT1'));
check('target app is registered as an installed database', !!targetDb,
  targetDb ? targetDb.name + ' localId=' + hex(targetDb.localId) : 'not found');
cpu.w32(0x53F00, targetDb.localId);
run(3000000);
check('switch probe completed (SWOK magic)', cpu.r32(0x52100) === 0x53574F4B, 'magic=' + hex(cpu.r32(0x52100)));
check('SysUIAppSwitch returned errNone', cpu.r16(0x52000) === 0, hex(cpu.r16(0x52000)));
check('no CPU error', !cpu.error, cpu.error || '');
check('a launch request was recorded', !!palm.launchRequest, JSON.stringify(palm.launchRequest));
check('the launch request names the target app',
  !!palm.launchRequest && palm.launchRequest.creator === fourcc('TGT1') && palm.launchRequest.dbID === targetDb.localId,
  JSON.stringify(palm.launchRequest));
check('the launch request carries the requested cmd (0 = normal launch)',
  !!palm.launchRequest && palm.launchRequest.cmd === 0, palm.launchRequest && palm.launchRequest.cmd);

// ---------- 2. Following the request runs the target ----------
{
  const b2 = boot();
  launchApp(b2.cpu, b2.palm, targetPrc, { systemBytes });
  b2.run(3000000);
  check('the target app actually runs when launched (TGT! magic)',
    b2.cpu.r32(0x54000) === 0x54475421, 'magic=' + hex(b2.cpu.r32(0x54000)));
  check('target run had no CPU error', !b2.cpu.error, b2.cpu.error || '');
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
