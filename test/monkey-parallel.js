'use strict';
/*
 * Parallel multi-app monkey runner (ToDo 175).
 *
 * Splits a total input count into N independent shards, each a
 * separate node process running test/monkey-multi-app.js with
 * seed = baseSeed + shardIndex * 0x10000, all shards concurrently. Each
 * shard writes its own results JSON (full action stream, so any
 * finding replays from its seed); this runner aggregates the
 * counts into one summary JSON. Reproducibility: shard i always
 * uses the same seed and input count for a given
 * (--inputs, --shards, --seed) triple, independent of timing.
 *
 * Usage: node test/monkey-parallel.js [--inputs 100000]
 *        [--shards 4] [--seed 0xda17c0de] [--out-dir dir]
 * Default out-dir: the goal hidden_files directory.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const args = process.argv.slice(2);
let inputs = 100000, shards = 4, seed = 0xDA17C0DE, outDir = null, allApps = false, focusApps = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--inputs') inputs = parseInt(args[++i], 10);
  else if (args[i] === '--shards') shards = parseInt(args[++i], 10);
  else if (args[i] === '--seed') seed = parseInt(args[++i], 0) >>> 0;
  else if (args[i] === '--out-dir') outDir = args[++i];
  else if (args[i] === '--all-apps') allApps = true;
  else if (args[i].startsWith('--focus-apps=')) focusApps = args[i];
}
if (!outDir) {
  const hidden = path.join(process.env.HOME,
    'workspace/goals/neiro-os-3-5-palm-emulator/hidden_files');
  outDir = fs.existsSync(hidden) ? hidden : __dirname;
}
fs.mkdirSync(outDir, { recursive: true });

const per = Math.floor(inputs / shards);
const counts = Array.from({ length: shards },
  (_, i) => per + (i < inputs % shards ? 1 : 0));

function runShard(i) {
  return new Promise((resolve, reject) => {
    const out = path.join(outDir,
      `monkey-parallel-shard${i}.json`);
    const log = fs.createWriteStream(path.join(outDir,
      `monkey-parallel-shard${i}.log`));
    const child = spawn(process.execPath, [
      path.join(__dirname, 'monkey-multi-app.js'),
      '--inputs', String(counts[i]),
      '--seed', String((seed + i * 0x10000) >>> 0), // ToDo 311: stride so chunk base seeds differing by 1 do not overlap shards
      '--out', out, ...(allApps ? ['--all-apps'] : []),
      ...(focusApps ? [focusApps] : []),
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.pipe(log); child.stderr.pipe(log);
    child.on('error', reject);
    child.on('close', (rc) => {
      log.end();
      if (rc !== 0) reject(new Error(`shard ${i} rc=${rc}`));
      else resolve(out);
    });
  });
}

(async () => {
  const t0 = Date.now();
  const files = await Promise.all(
    Array.from({ length: shards }, (_, i) => runShard(i)));
  const agg = { inputs: 0, transitions: 0, persistent: 0,
    fallback: 0, daAttempts: 0, daListOpened: 0, daLaunched: 0,
    daClosed: 0, cpuFaults: 0, halts: 0, suspectedHangs: 0,
    abnormalExits: 0, normalExits: 0, unimplementedTraps: 0,
    residentIssues: 0,
    appErrors: 0, knownAppErrors: 0, otherErrors: 0, terminatedShards: 0 };
  const daBlocked = {}, daByName = {}, errors = {};
  const normalExitCounts = {}, appErrorsByApp = {};
  const terminations = [];
  // Dynamic-heap free bytes at app switches (ToDo 186): shards
  // are independent heaps, so keep the per-shard summary and
  // aggregate only the switch count and the minima.
  const heap = { switches: 0, minFreeBefore: null,
    minFreeAfter: null, shards: [] };
  const add = (map, k, v) => { map[k] = (map[k] || 0) + v; };
  for (const [shard, f] of files.entries()) {
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (d.termination) {
      agg.terminatedShards++;
      terminations.push({ shard, reason: d.termination.reason,
        atInput: d.termination.atInput, app: d.termination.app,
        error: d.termination.error,
        heapFree: d.termination.heapFree });
    }
    agg.inputs += d.inputsCompleted;
    agg.transitions += d.transitions.length;
    agg.persistent += d.switches.persistent;
    agg.fallback += d.switches.fallback;
    agg.daAttempts += d.da.attempts;
    agg.daListOpened += d.da.listOpened;
    agg.daLaunched += d.da.launched;
    agg.daClosed += d.da.closed;
    for (const k of ['cpuFaults', 'halts', 'suspectedHangs',
      'abnormalExits', 'residentIssues']) agg[k] += d[k].length;
    agg.normalExits += (d.normalExits || []).length;
    for (const [k, v] of Object.entries(d.normalExitCounts || {}))
      add(normalExitCounts, k, v);
    agg.unimplementedTraps +=
      Object.keys(d.unimplementedTraps).length;
    if (d.heap) {
      heap.switches += d.heap.switches;
      for (const k of ['minFreeBefore', 'minFreeAfter']) {
        if (d.heap[k] !== null &&
            (heap[k] === null || d.heap[k] < heap[k])) {
          heap[k] = d.heap[k];
        }
      }
      heap.shards.push({ switches: d.heap.switches,
        firstAfterFree: d.heap.firstAfterFree,
        lastAfterFree: d.heap.lastAfterFree,
        minFreeAfter: d.heap.minFreeAfter,
        finalFree: d.heap.final ? d.heap.final.free : null });
    }
    for (const [k, v] of Object.entries(d.da.blocked))
      add(daBlocked, k, v);
    for (const [k, v] of Object.entries(d.da.byName))
      add(daByName, k, v);
    for (const src of [d.appErrors, d.knownAppErrors || {}, d.otherErrors])
      for (const [k, v] of Object.entries(src)) {
        const c = typeof v === 'number' ? v : (v.count || 1);
        add(errors, k, c);
        if (src === d.appErrors) {
          agg.appErrors += c;
          // Which app emitted each app error (2026-12-11).
          for (const [app, n] of Object.entries(v.apps || {}))
            add(appErrorsByApp, app, n);
        } else if (src === d.knownAppErrors) agg.knownAppErrors += c;
        else agg.otherErrors += c;
      }
  }
  const summary = { inputsPlanned: inputs, shards,
    baseSeed: '0x' + seed.toString(16), shardFiles: files,
    aggregate: agg, daBlocked, daByName, errors, heap,
    normalExitCounts, appErrorsByApp,
    terminations,
    elapsedSec: Math.round((Date.now() - t0) / 1000) };
  const out = path.join(outDir, 'monkey-parallel-results.json');
  fs.writeFileSync(out, JSON.stringify(summary, null, 1));
  console.log(JSON.stringify(summary, null, 1));
  console.log('wrote ' + out);
})().catch((e) => { console.error(e); process.exit(1); });
