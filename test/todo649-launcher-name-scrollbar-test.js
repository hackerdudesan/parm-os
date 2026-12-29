'use strict';
require('./fixture-guard').need('testapp/animalp.prc', 'testapp/Benchmark.prc', 'testapp/Climb2002.prc');
/*
 * ToDo 649: Launcher right-column app names overlapped the
 * scrollbar track (x=153..158). The right cell spans x=106..158
 * and names were truncated to 50px centered in 53px, reaching
 * x=156. drawName now truncates to 44px centered in the 47px
 * clear of the track when the scrollbar is shown (totalRows>4);
 * other columns and the no-scrollbar case keep 50px/53px.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');
const R = path.join(__dirname, '..');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(R, 'bundleApp/System.prc')));
const files = ['bundleApp/Launcher.prc', 'bundleApp/Preferences.prc',
  'bundleApp/DALauncher.prc', 'bundleApp/AcWordCount.prc',
  'bundleApp/AddressBook.prc', 'bundleApp/Datebook.prc',
  'bundleApp/MemoPad.prc', 'bundleApp/ToDo.prc', 'bundleApp/Snakey.prc',
  'bundleApp/AmidaDeGoColor.prc', 'bundleApp/JDocReaderJ.prc',
  'bundleApp/ClockHack.prc', 'testapp/animalp.prc',
  'testapp/Benchmark.prc', 'testapp/Climb2002.prc'];
const apps = files.map(f => new Uint8Array(fs.readFileSync(path.join(R, f))));
const cpu = new CPU68K(), palm = new PalmOS(cpu), vrun = virtualRun(cpu, palm);
launchApp(cpu, palm, apps[0], { systemBytes, installedApps: apps });
vrun(2000000);
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
function readStr(a) {
  let s = '';
  for (let i = 0; i < 32; i++) { const c = cpu.r8(a + i); if (!c) break; s += String.fromCharCode(c); }
  return s;
}
const n = cpu.r16(0x530A0), names = [];
for (let i = 0; i < n; i++) names.push(readStr(0x54000 + i * 44 + 12));
check('13 apps, scrollbar shown, AnimalPunch in right column',
  n === 13 && cpu.r16(0x530A2) > 4 && names[2] === 'AnimalPunch',
  names.join(','));
check('right-column name limit is 44px in 47px cell',
  cpu.r16(0x53AB0) === 44 && cpu.r16(0x53AB2) === 47,
  cpu.r16(0x53AB0) + '/' + cpu.r16(0x53AB2));
// Ink extent of the first-row right name (band y=44..52, x<152
// excludes the scrollbar frame itself (drawn at x=152)).
const FB = 0xF00000, d = palm.screenDepth, rb = 160 * d / 8, ppb = 8 / d;
let minX = 999, maxX = -1;
for (let y = 44; y <= 52; y++) for (let x = 106; x < 152; x++) {
  const byte = cpu.mem[FB + y * rb + ((x * d) >> 3)];
  const v = (byte >> (8 - d - (x % ppb) * d)) & ((1 << d) - 1);
  if (v !== 0) { if (x < minX) minX = x; if (x > maxX) maxX = x; }
}
check('right name ink stays clear of scrollbar (maxX<=150)',
  maxX >= 140 && maxX <= 150 && minX >= 106, 'ink x=' + minX + '..' + maxX);
console.log(failures ? 'FAILURES: ' + failures : 'ALL PASS');
process.exit(failures ? 1 : 0);
