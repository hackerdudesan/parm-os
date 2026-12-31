'use strict';
/*
 * ToDo 255 (§4-364): SysRandom generator quality.
 *
 * Documented prototype (Palm OS SDK Reference, System Manager):
 * `Int16 SysRandom(UInt32 newSeed)` -- "New seed value, or 0 to
 * use existing seed. Returns a random number", sysRandomMax
 * 0x7FFF. A non-zero seed reseeds AND generates (ToDo 639: the
 * old seed-itself return froze Pearl's seed-chained gems to one
 * color); 0 returns the next value in [0, 32767].
 *
 * The old generator was the ANSI-C LCG (seed*1103515245+12345,
 * bits 16-30). Consecutive outputs are lattice-correlated, so
 * FreeJongg's board generation -- draw (SysRandom%29,
 * SysRandom%15, SysRandom%5) triples, retry until an empty cell
 * is hit, no fallback -- could never reach 427 of the 2175
 * coordinate triples and spun forever with 10 of 144 cells left
 * (81 pseudo-hangs in the internal-273 1M-input monkey run, and
 * the app visibly stuck after its menu on the user's phone).
 * The generator is now xorshift32, which reaches every triple.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const SCR = 0x60000;
function sysRandom(palm, seed) {
  const cpu = palm.cpu;
  cpu.a[7] = SCR;
  cpu.w32(SCR, seed);
  palm.traps[0xA0C2](palm);
  return cpu.d[0] | 0;
}

// ---- documented semantics ----
{
  const palm = new PalmOS(new CPU68K());
  const seeded = sysRandom(palm, 987654321);
  check('non-zero seed reseeds and generates (not the seed itself)',
    seeded !== 987654321 && seeded >= 0 && seeded <= 0x7FFF,
    'ret=' + seeded);
  // Pearl's chain: seed = SysRandom(seed) must keep moving.
  let chain = 18149; const seen = new Set();
  for (let i = 0; i < 32; i++) { chain = sysRandom(palm, chain); seen.add(chain); }
  check('seed-chained calls keep generating new values', seen.size > 8,
    'distinct=' + seen.size + '/32');
  let inRange = true;
  for (let i = 0; i < 10000; i++) {
    const v = sysRandom(palm, 0);
    if (v < 0 || v > 0x7FFF) { inRange = false; break; }
  }
  check('values stay in [0, sysRandomMax]', inRange);
  // Reseeding with the same seed reproduces the sequence
  // (including the value the seeding call itself returns).
  const a = [sysRandom(palm, 424242), sysRandom(palm, 0), sysRandom(palm, 0)];
  const b = [sysRandom(palm, 424242), sysRandom(palm, 0), sysRandom(palm, 0)];
  check('same seed reproduces the sequence',
    JSON.stringify(a) === JSON.stringify(b), a.join(','));
  // A zero state (restored snapshot) must not stick at zero.
  palm.randSeed = 0;
  const z = [sysRandom(palm, 0), sysRandom(palm, 0), sysRandom(palm, 0)];
  check('zero state reseeds instead of sticking',
    z.some((v) => v !== 0), z.join(','));
  // Hardware sequence (candidate 410, measured on the reference
  // emulator with a probe app): seed 'hlp0', seeding call first.
  const seq = [sysRandom(palm, 0x686C7030)];
  for (let i = 0; i < 11; i++) seq.push(sysRandom(palm, 0));
  check('hardware LCG sequence for seed hlp0',
    JSON.stringify(seq) === JSON.stringify(
      [18817, 22531, 15494, 27667, 19237, 30812, 26661, 26550, 18632, 18, 20251, 29748]),
    seq.join(','));
}

// ---- FreeJongg board-generation pattern completes ----
// 29x15x5 board, 144 empty cells; draw triples until each is hit.
// With the old LCG this never finished (10 cells unreachable).
{
  const palm = new PalmOS(new CPU68K());
  sysRandom(palm, 12345);
  const empty = new Set();
  // Deterministic stand-in for a real layout: first 144 cells.
  for (let i = 0; i < 144; i++) empty.add(i);
  let draws = 0;
  while (empty.size && draws < 2000000) {
    const x = sysRandom(palm, 0) % 29;
    const y = sysRandom(palm, 0) % 15;
    const z = sysRandom(palm, 0) % 5;
    draws++;
    empty.delete((z * 15 + y) * 29 + x);
  }
  check('board fill (144 cells) completes', empty.size === 0,
    draws + ' triples');
  // Every one of the 2175 triples is reachable.
  const seen = new Set();
  for (let i = 0; i < 300000 && seen.size < 2175; i++) {
    const x = sysRandom(palm, 0) % 29;
    const y = sysRandom(palm, 0) % 15;
    const z = sysRandom(palm, 0) % 5;
    seen.add((z * 15 + y) * 29 + x);
  }
  check('all 2175 coordinate triples reachable', seen.size === 2175,
    seen.size + '/2175');
}

// ---- FreeJongg itself: fresh launch finishes board generation ----
// and reaches its event loop (EvtGetEvent) instead of spinning in
// SysRandom. Virtual clock: the app polls timers while waiting.
{
  const ROOT = path.join(__dirname, '..');
  const SYS = fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'));
  const MEMO = fs.readFileSync(path.join(ROOT, 'bundleApp/MemoPad.prc'));
  const FJ = fs.readFileSync(path.join(ROOT, 'testapp/FreeJongg.prc'));
  let vnow = Date.now();
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.nowFn = () => vnow;
  launchApp(cpu, palm, FJ, {
    systemBytes: SYS, installedApps: [MEMO, FJ], embeddedApps: [MEMO],
  });
  let steps = 0;
  for (let i = 0; i < 4000000 && !cpu.error && !palm.appExited; i++) {
    if (cpu.suspended) { cpu.step(); vnow += 5; i += 8191; continue; }
    cpu.step();
    steps++;
    if ((i & 8191) === 0) vnow += 5;
    if ((palm.callCounts.get(0xA11D) || 0) >= 10) break; // EvtGetEvent
  }
  const rnd = palm.callCounts.get(0xA0C2) || 0;
  const evt = palm.callCounts.get(0xA11D) || 0;
  check('FreeJongg reaches EvtGetEvent after board generation',
    evt >= 10 && !cpu.error && !palm.appExited,
    steps + ' steps, SysRandom x' + rnd + ', EvtGetEvent x' + evt);
  check('FreeJongg SysRandom calls are bounded', rnd > 0 && rnd < 500000,
    'x' + rnd);
}

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
