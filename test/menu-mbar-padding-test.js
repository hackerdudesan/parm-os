'use strict';
/*
 * §4-45 (2026-11-27): on the initial screens of Address Book, To Do and
 * Memo Pad, the page's MENU button showed no menu, while Date Book
 * worked. Root cause: PRC resources are aligned in the file, so an
 * MBAR's recorded size can include NUL pad bytes after the final
 * string of its string blob. parseMbarData's blob scan required the
 * blob to tile EXACTLY to the end of the resource, so a single pad
 * byte made the whole menu bar unparseable and _currentMenu()
 * returned null. Date Book's main MBAR (1000) happens to have no pad
 * byte; the other three apps' MBAR 1000 all have one (as does Date
 * Book's own MBAR 1002). The parser now tolerates a tail of zeros
 * after the last string (the real Menu Manager walks the pull-down
 * structures and never reads past the last string), while an empty
 * string followed by nonzero bytes still rejects the blob.
 *
 * Pins: (1) the padded MBARs of the three reported apps parse with
 * the right pull-down titles; (2) MENU opens on all four PIM apps'
 * initial screens; (3) previously parseable bars are unchanged;
 * (4) synthetic padding is accepted, mid-blob corruption is not.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, parseMbarData } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const REAL = path.join(__dirname, '..', 'bundleApp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));

function boot(app) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(REAL, app + '.prc'))), { systemBytes });
  const run = virtualRun(cpu, palm);
  run(20000000);
  return { cpu, palm, run };
}

const EXPECTED = {
  AddressBook: ['Record', 'Edit', 'Options'],
  ToDo: ['Record', 'Edit', 'Options'],
  MemoPad: ['Options'], // internal 292 bundled Memo2: Options only
  Datebook: ['Record', 'Edit', 'Options'],
};

for (const app of Object.keys(EXPECTED)) {
  const { cpu, palm, run } = boot(app);
  const data = palm.resBytes('MBAR', 1000);
  const bar = data && parseMbarData(data);
  check(app + ': MBAR 1000 parses', !!bar);
  check(app + ': pull-down titles', !!bar && JSON.stringify(bar.pulldowns.map(p => p.title)) === JSON.stringify(EXPECTED[app]),
    bar && bar.pulldowns.map(p => p.title).join('/'));
  palm.pressMenuButton(); run(500000);
  check(app + ': MENU button opens the menu bar', !!palm.menuUI && palm.menuUI.id === 1000,
    palm.menuUI ? 'open=' + palm.menuUI.open : 'menuUI=null');
  check(app + ': no cpu error', !cpu.error, cpu.error || '');
  palm.pressMenuButton(); run(200000);
  check(app + ': MENU button again closes it', palm.menuUI === null);
}

// Previously parseable bars keep parsing identically (no-pad resources).
{
  const { palm } = boot('AddressBook');
  const d1200 = palm.resBytes('MBAR', 1200);
  const bar = d1200 && parseMbarData(d1200);
  check('AddressBook MBAR 1200 (no pad) still parses', !!bar && bar.pulldowns.length >= 2,
    bar && bar.pulldowns.map(p => p.title).join('/'));
}

// Synthetic: appending zero pad bytes to a good bar keeps it valid and
// identical; a zero gap followed by nonzero data still rejects.
{
  const { palm } = boot('Datebook');
  const d = palm.resBytes('MBAR', 1000);
  const base = parseMbarData(d);
  const padded = new Uint8Array(d.length + 3);
  padded.set(d, 0);
  const barP = parseMbarData(padded);
  check('synthetic +3 NUL pad bytes still parse identically',
    !!barP && JSON.stringify(barP) === JSON.stringify(base));
  const corrupted = new Uint8Array(d.length + 2);
  corrupted.set(d, 0); corrupted[d.length + 1] = 0x41;
  check('zero gap followed by nonzero byte still rejects', parseMbarData(corrupted) === null);
}

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
