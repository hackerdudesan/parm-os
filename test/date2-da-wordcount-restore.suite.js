'use strict';
/*
 * ToDo 179 (2026-12-09 user report, plan-C environment): in Date2,
 * launching acWord Count DA while editing an appointment and
 * closing it left the entered text invisible (data intact; moving
 * the date away and back redrew it), with a faint rectangle
 * residue. Headless reproduction with the real DA Launcher +
 * acWord Count + Datebook binaries (Japanese SJIS text, still in
 * the table edit field) does NOT reproduce it: the framebuffer
 * after OK is pixel-identical to before the DA. This test pins
 * that restore behaviour; the phone-side condition difference
 * (page glue / persistent session) remains open.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
require('./fixture-guard').need(
  path.join(os.homedir(), 'workspace/user/files/da_launcher-japanese_0_bqtq.prc'),
  path.join(os.homedir(), 'workspace/user/files/acwordc_0_og3f.prc'));
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');
const DA = fs.readFileSync(path.join(os.homedir(), 'workspace/user/files/da_launcher-japanese_0_bqtq.prc'));
const WC = fs.readFileSync(path.join(os.homedir(), 'workspace/user/files/acwordc_0_og3f.prc'));
const DATE = fs.readFileSync(__dirname + '/../bundleApp/Datebook.prc');
const SYS = fs.readFileSync(__dirname + '/../bundleApp/System.prc');
const PEN = 0xFF0000, FB = 0xF00000;
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function boot(bytes, installed, seed) {
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  const vrun = virtualRun(cpu, palm, { base: 0 });
  if (seed) palm.importDataDbs(seed);
  launchApp(cpu, palm, bytes, { systemBytes: SYS, installedApps: installed });
  const s = { cpu, palm,
    run: vrun,
    tap(x, y) {
      cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); s.run(600000);
      cpu.mem[PEN] = 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); s.run(600000);
    },
    tapObj(id) {
      const o = palm.activeForm.objects.find(q => q.id === id);
      s.tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1));
    },
  };
  s.run(12000000);
  return s;
}
function ink(s) {
  let n = 0;
  for (let y = 18; y < 140; y++) for (let x = 26; x < 160; x++)
    if (s.cpu.r8(FB + y * 160 + x) > 127) n++;
  return n;
}
const da = boot(DA, [DA, WC]);
da.tapObj(1201); // ON
const regs = da.palm.exportNotifyRegs();
const s = boot(DATE, [DATE, DA, WC], da.palm.exportDataDbs());
s.palm.importNotifyRegs(regs);
check('Date2 day view up', !!s.palm.activeForm && s.palm.activeForm.id === 1000);
s.tap(110, 40); s.run(1000000);
// あかさたな in SJIS, still editing when the DA launches.
for (const b of [0x82, 0xA0, 0x82, 0xA9, 0x82, 0xB3, 0x82, 0xBD, 0x82, 0xC8]) {
  s.palm.queueKey(b); s.run(120000);
}
s.run(2000000);
const inkBefore = ink(s);
const snap = Uint8Array.from(s.cpu.mem.slice(FB, FB + 160 * 160));
check('appointment text entered', inkBefore > 100, 'ink=' + inkBefore);
s.palm.pressCommandButton(); s.run(3000000);
s.tap(150, 152); s.run(3000000);
const list = s.palm.activeForm;
const lst = list && list.objects.find(o => o.items);
check('DA list offers acWord Count',
  !!list && list.id === 9900 && !!lst && lst.items.includes('acWord Count'),
  JSON.stringify(lst && lst.items));
const row = lst ? lst.items.indexOf('acWord Count') : -1;
if (lst && row >= 0) s.tap(lst.bounds.x + 27, lst.bounds.y + row * 11 + 5);
s.run(3000000);
check('Word Count dialog up', !!s.palm.doDialog &&
  !!s.palm.activeForm && s.palm.activeForm.id === 9000);
s.tapObj(9001); s.run(3000000);
check('back on Date2 day view', !!s.palm.activeForm && s.palm.activeForm.id === 1000);
let diff = 0;
for (let i = 0; i < 160 * 160; i++) if (s.cpu.mem[FB + i] !== snap[i]) diff++;
check('entered text still displayed after DA exit', ink(s) === inkBefore,
  'ink ' + inkBefore + ' -> ' + ink(s));
check('framebuffer pixel-identical after DA exit', diff === 0, 'diff=' + diff);
check('no errors', s.palm.errorLog.length === 0 && s.palm.trapLog.length === 0,
  JSON.stringify(s.palm.errorLog));
console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
