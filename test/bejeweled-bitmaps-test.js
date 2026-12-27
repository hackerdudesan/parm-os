'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/Hanoi.prc', 'testapp/Froggy.prc', 'testapp/Galax.prc', 'testapp/PalmMJC.prc', 'testapp/MiniGolf.prc', process.env.HOME + '/workspace/user/files/Bejeweled_0_gy2e.prc', process.env.HOME + '/workspace/user/files/Zap2000-colour.prc', process.env.HOME + '/workspace/goals/neiro-os-3-5-palm-emulator/files/replacement-pim-prc/replacement/Address2.prc', process.env.HOME + '/workspace/goals/neiro-os-3-5-palm-emulator/files/replacement-pim-prc/replacement/Datebook2.prc', process.env.HOME + '/workspace/goals/neiro-os-3-5-palm-emulator/files/replacement-pim-prc/replacement/ToDoList2.prc', process.env.HOME + '/workspace/goals/neiro-os-3-5-palm-emulator/files/replacement-pim-prc/replacement/MemoPad2.prc');
/*
 * ToDo 73 (user report, 2026-12-02): in Bejeweled, places that should
 * show Bejeweled's OWN bitmaps showed OTHER apps' bitmaps instead.
 *
 * Measured mechanism (v123 build): Bejeweled's engine probes
 * DmGetResource('Tbmp', 2000..2002 / 2200..2202) and
 * DmGetResource('aPln', 2800) as override checks, then falls back to
 * its own 'aPPP' picture resources. Parm's DmGetResource searched
 * every REGISTERED database, so the probes "succeeded" with foreign
 * bytes -- 'Tbmp' 2000 from PalmMJC, 2001/2002 from Galax, 2202 from
 * Datebook -- and the fallback never ran. The title screen came up
 * nearly blank (ink 1 vs 10870) and the high-score screen wore a
 * tiny foreign glyph where its own TOP SCORES banner belongs.
 *
 * Documented semantics (Palm OS Programmer's Companion, Files and
 * Databases): DmGetResource searches all OPEN resource databases,
 * starting with the most recently opened. With no other app open,
 * the probes miss on hardware and the fallback runs.
 *
 * v130 (§4-137): the supported-depths mask was corrected to 0x8B
 * (documented rule: depth d ⇔ bit (d-1); a IIIc advertises
 * {1,2,4,8}). Bejeweled now legitimately selects depth 8 and walks
 * its COLOR resource series instead: it probes 'Tbmp' 2400..2402
 * (clean misses) and falls back to its own 'aPPP' 2400..2402. On
 * the old 0x0F mask depth 8 was denied, so the app dropped to
 * depth 2 and used the 2000..2002 grayscale series this suite
 * originally pinned. The §4-130 chain semantics are identical on
 * the 2400 path (verified on the v130 build: probes miss, the
 * app's own aPPP supplies, zero foreign supply, title frame
 * pixel-identical to the solo control), so the pins below follow
 * the app to the 2400 series.
 *
 * This suite drives the genuine Bejeweled PRC twice -- alone, and
 * with the bundled set plus installed games around it -- and pins:
 *   - the multi-app title frame is pixel-identical to the solo one;
 *   - every 'Tbmp' probe is supplied by nobody (a clean miss);
 *   - the 'aPPP' pictures are supplied by Bejeweled itself;
 *   - no graphics resource (Tbmp/aPPP/aPln) is ever supplied by a
 *     foreign database during the whole drive, taps included.
 * On the pre-fix code the title frames differ and the supplier
 * checks fail with PalmMJC/Galax/Datebook named.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const HOME = process.env.HOME;
const BJ = fs.readFileSync(HOME + '/workspace/user/files/Bejeweled_0_gy2e.prc');
const SYS = fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc'));
const PIM = HOME + '/workspace/goals/neiro-os-3-5-palm-emulator/files/replacement-pim-prc/replacement/';
const TA = path.join(__dirname, '../testapp') + '/';
const MULTI = [
  TA + '../bundleApp/Launcher.prc', PIM + 'Address2.prc', PIM + 'Datebook2.prc', PIM + 'ToDoList2.prc', PIM + 'MemoPad2.prc',
  TA + '../bundleApp/Preferences.prc', TA + '../bundleApp/AmidaDeGoColor.prc', TA + 'Hanoi.prc', TA + 'Froggy.prc', TA + 'Galax.prc',
  TA + 'PalmMJC.prc', TA + 'MiniGolf.prc', HOME + '/workspace/user/files/Zap2000-colour.prc',
].map(p => fs.readFileSync(p));

function grabFrame(cpu, palm) {
  const t = palm._screenTarget();
  const depth = t.depth || 1;
  const pal = palm.screenPaletteRGB();
  const mem = cpu.mem, base = t.base, rowBytes = t.rowBytes;
  const ppb = 8 / depth, mask = (1 << depth) - 1;
  const gray = Buffer.alloc(160 * 160);
  for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
    let v;
    if (depth === 8) v = mem[base + y * rowBytes + x];
    else if (depth === 1) v = (mem[base + y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1;
    else { const byte = mem[base + y * rowBytes + ((x * depth) >> 3)]; v = (byte >> (8 - depth - (x % ppb) * depth)) & mask; }
    const rgb = pal[v] || [0, 0, 0];
    gray[y * 160 + x] = Math.round(0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]);
  }
  return gray;
}

function drive(installed) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  // §4-254 (ToDo 184): virtual clock, as in field-test. Bejeweled's
  // title screen alternates between two frames (measured: ink 19821
  // vs 20387, 24116 px apart) on a ~6 s app-time phase, and the
  // timed waits / EvtGetEvent pacing read the WALL clock by default:
  // a fixed step budget then lands on either phase depending on host
  // load (suspended wait-polls burn the budget), so solo and multi
  // could grab different phases and the pixel check failed with all
  // supplier checks green. Advancing virtual time with executed
  // steps makes both drives land on the same phase deterministically
  // (identical cycle counts), keeping the pixel-identical pin exact.
  const supplied = new Map(); // 'Tbmp/2000' -> Set of supplier db names ('(null)' on a miss)
  const supplierOf = (cell) => {
    if (!cell) return '(null)';
    for (const d of palm.databases) {
      if (d.runtimeRes && d.runtimeRes.some(r => r.cell === cell)) return d.name;
      if (d.resCache) for (const v of d.resCache.values()) if (v === cell) return d.name;
    }
    return '(unknown)';
  };
  const origGet = palm._getResource.bind(palm);
  palm._getResource = (type, id, onlyDb) => {
    const cell = origGet(type, id, onlyDb);
    const ts = String.fromCharCode((type >>> 24) & 0xFF, (type >> 16) & 0xFF, (type >> 8) & 0xFF, type & 0xFF);
    if (ts === 'Tbmp' || ts === 'aPPP' || ts === 'aPln') {
      const k = ts + '/' + id;
      if (!supplied.has(k)) supplied.set(k, new Set());
      supplied.get(k).add(supplierOf(cell));
    }
    return cell;
  };
  launchApp(cpu, palm, BJ, { systemBytes: SYS, installedApps: installed });
  const PEN = 0xFF0000;
  const vrun = virtualRun(cpu, palm, { base: 0 });
  function run(n) { try { vrun(n); } catch (e) { cpu.error = e.message; } }
  function tap(x, y) { cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(200000); cpu.mem[PEN] = 0; run(4000000); }
  run(30000000);
  const title = grabFrame(cpu, palm);
  const ink = title.reduce((a, v) => a + (v < 128 ? 1 : 0), 0);
  tap(80, 80); tap(80, 140); run(10000000);
  return { cpu, palm, title, ink, supplied };
}

const solo = drive(undefined);
check('solo: Bejeweled reaches its title form', !!solo.palm.activeForm && solo.palm.activeForm.id === 100,
  'form=' + (solo.palm.activeForm && solo.palm.activeForm.id));
check('solo: title screen is really drawn (ink)', solo.ink > 5000, 'ink=' + solo.ink);
check('solo: no errors / no unimplemented traps', solo.palm.errorLog.length === 0 && solo.palm.trapLog.length === 0,
  JSON.stringify(solo.palm.errorLog) + ' ' + JSON.stringify(solo.palm.trapLog));

const multi = drive(MULTI);
check('multi: Bejeweled reaches its title form', !!multi.palm.activeForm && multi.palm.activeForm.id === 100,
  'form=' + (multi.palm.activeForm && multi.palm.activeForm.id));
let titleDiffPx = 0;
for (let i = 0; i < solo.title.length; i++) if (solo.title[i] !== multi.title[i]) titleDiffPx++;
check('multi: title frame is pixel-identical to the solo control', multi.title.equals(solo.title),
  'diffpx=' + titleDiffPx + ' soloInk=' + solo.ink + ' multiInk=' + multi.ink);
check('multi: no errors / no unimplemented traps', multi.palm.errorLog.length === 0 && multi.palm.trapLog.length === 0,
  JSON.stringify(multi.palm.errorLog) + ' ' + JSON.stringify(multi.palm.trapLog));

for (const id of [2400, 2401, 2402]) {
  const s = multi.supplied.get('Tbmp/' + id);
  check('multi: Tbmp/' + id + ' probe misses (no supplier)', !!s && s.size === 1 && s.has('(null)'),
    s ? [...s].join(',') : 'never called');
  const a = multi.supplied.get('aPPP/' + id);
  check('multi: aPPP/' + id + ' fallback supplied by Bejeweled itself', !!a && a.size === 1 && a.has('Bejeweled!'),
    a ? [...a].join(',') : 'never called');
}
const OWN = new Set(['Bejeweled!', 'AwJC application graphics', 'System', '(null)', '(unknown)']);
const foreign = [];
for (const [k, set] of multi.supplied) for (const name of set) if (!OWN.has(name)) foreign.push(k + ' <- ' + name);
check('multi: no graphics resource is ever supplied by a foreign app', foreign.length === 0, foreign.join('; '));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
