'use strict';
/*
 * ToDo 467: AsciiChart real-app check. The character table was
 * invisible: the app sets custom draw procs and item ints but
 * never calls TblSetRowUsable, relying on rows starting usable.
 * Parm defaulted rows to unusable, so _tblDrawRow skipped every
 * row (only the selected cell's fill showed). Rows now start
 * usable; built-in apps clear record-less rows explicitly.
 */
require('./fixture-guard').need('testapp/AsciiChart.prc');
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const BASE = path.join(__dirname, '..');
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.evtRateLimit = false;
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(BASE, 'testapp/AsciiChart.prc'))),
  { systemBytes: new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/System.prc'))) });
virtualRun(cpu, palm)(25000000);
check('467: AsciiChart form 1000 up', palm.activeForm && palm.activeForm.id === 1000,
  palm.activeForm && palm.activeForm.id);
check('467: no cpu error / exit', !cpu.error && !palm.appExited, cpu.error || '');
const FB = 0xF00000;
let ink = 0;
for (let y = 18; y < 115; y++) for (let x = 28; x < 156; x++)
  if (cpu.r8(FB + y * 160 + x) === 255) ink++;
check('467: character table glyphs visible (ink in table area)', ink > 1500, 'ink=' + ink);
check('467: no errors / unimplemented traps',
  palm.errorLog.length === 0 && palm.trapLog.length === 0,
  JSON.stringify(palm.errorLog) + JSON.stringify(palm.trapLog));
console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
