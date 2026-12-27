'use strict';
/*
 * ToDo 74 investigation harness (NOT a pin test -- deliberately not
 * named *-test.js so the regression runner skips it).
 *
 * Question: the user's tablet storage export
 * (~/workspace/user/files/parmos-storage-export-20261202-154754_1_i1fy.json)
 * carries ToDoList "ToDoDB.c:98 DB integrity error" x321 in its own
 * error log, with a 30-record ToDoDB whose records are all zero-padded
 * well past their content and whose appInfo is 284 B (276 B standard
 * + 8 trailing bytes 0000ffff01000000).
 *
 * This harness seeds a fresh PalmOS with that exact snapshot
 * (importDataDbs, the same path the host page uses), launches the
 * bundled ToDoList2.prc (the user's rebuilt app, the binary that
 * reported the error), and counts ErrDisplayFileLineMsg hits in
 * palm.errorLog. Bisection variants then change ONE property at a
 * time: record padding, the appInfo tail, the record count.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp } = require(path.join(BASE, 'prcloader.js'));

const EXPORT = require('./local-specimen').needLocal(
  'user storage Export',
  require('./local-specimen').userExport(), 'PARMOS_USER_EXPORT');
const REPL = require('./local-specimen').needLocal(
  'replacement-PIM working copies',
  require('./local-specimen').replacementPimDir(), 'PARMOS_REPLACEMENT_PIM');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/System.prc')));
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/Launcher.prc')));
const todoBytes = new Uint8Array(fs.readFileSync(REPL + 'replacement/ToDoList2.prc'));
const installed = [launcherBytes,
  new Uint8Array(fs.readFileSync(REPL + 'replacement/Address2.prc')),
  new Uint8Array(fs.readFileSync(REPL + 'replacement/Datebook2.prc')),
  todoBytes,
  new Uint8Array(fs.readFileSync(REPL + 'replacement/MemoPad2.prc'))];

const expFile = JSON.parse(fs.readFileSync(EXPORT, 'utf8'));
const baseSnap = JSON.parse(expFile.localStorage['parmos.dbs.v1']);

const PEN = 0xFF0000;
function b64ToBuf(s) { return Buffer.from(s, 'base64'); }
function bufToB64(b) { return Buffer.from(b).toString('base64'); }
// Exact packed length of a ToDo record: dueDate(2) + priority(1) +
// description NUL + note NUL.
function todoContentLen(buf) {
  const dEnd = buf.indexOf(0, 3);
  if (dEnd < 0) return -1;
  const nEnd = buf.indexOf(0, dEnd + 1);
  if (nEnd < 0) return -1;
  return nEnd + 1;
}
function findTodo(snap) { return snap.dbs.find(d => d.name === 'ToDoDB'); }
function cloneSnap() { return JSON.parse(JSON.stringify(baseSnap)); }

function runScenario(name, mutate, opts) {
  opts = opts || {};
  const snap = cloneSnap();
  if (mutate) mutate(snap);
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  palm.importDataDbs(snap);
  const dbBefore = palm.databases.find(d => d.name === 'ToDoDB');
  const sizesBefore = dbBefore ? dbBefore.records.map(r => palm.heap.sizeOf(cpu.r32(r.cell))) : null;
  const aiBefore = dbBefore && dbBefore.appInfoCell ? palm.heap.sizeOf(cpu.r32(dbBefore.appInfoCell)) : 0;
  launchApp(cpu, palm, todoBytes, { systemBytes, installedApps: installed });
  const run = (n) => { let i = 0; while (i < n && !cpu.halted && !palm.appExited && !cpu.error) { cpu.step(); i++; } };
  run(8000000);
  if (opts.interact) opts.interact(cpu, palm, run);
  run(2000000);
  const hits = palm.errorLog.filter(e => (e.detail || '').includes('ToDoDB.c'));
  const count = hits.reduce((a, e) => a + (e.count || 1), 0);
  const dbAfter = palm.databases.find(d => d.name === 'ToDoDB');
  const sizesAfter = dbAfter ? dbAfter.records.map(r => { const a = cpu.r32(r.cell); return a ? palm.heap.sizeOf(a) : 0; }) : null;
  const aiAfter = dbAfter && dbAfter.appInfoCell ? palm.heap.sizeOf(cpu.r32(dbAfter.appInfoCell)) : 0;
  console.log('=== ' + name);
  console.log('  integrity-error count: ' + count +
    (palm.fatalStop ? '  fatalStop: ' + palm.fatalStop : '') +
    (cpu.error ? '  cpu.error: ' + cpu.error : ''));
  console.log('  ToDoDB records: ' + (sizesBefore ? sizesBefore.length : 'none') +
    '  appInfo size before/after: ' + aiBefore + '/' + aiAfter);
  if (sizesBefore) console.log('  rec sizes before: ' + sizesBefore.join(','));
  if (sizesAfter) console.log('  rec sizes after:  ' + sizesAfter.join(','));
  const others = palm.errorLog.filter(e => !(e.detail || '').includes('ToDoDB.c'));
  if (others.length) console.log('  other log entries: ' + others.map(e => e.kind + ':' + e.detail + ' x' + e.count).join(' | '));
  return { count, palm, cpu, sizesAfter, aiAfter };
}

// ---------- unit observations: Heap size semantics ----------
console.log('--- Heap unit observations (mechanism evidence) ---');
{
  const cpu = new CPU68K(); const palm = new PalmOS(cpu); const heap = palm.heap;
  const a = heap.alloc(33);
  console.log('alloc(33) -> block size ' + heap.sizeOf(a) + ' (4-byte rounding)');
  const b40 = heap.alloc(40); const blk40 = heap._find(b40);
  const r = heap.resizeInPlace(blk40, 36);
  console.log('resizeInPlace(40 -> 36) -> returns ' + r + ', block size now ' + blk40.size + ' (shrink by <8 is a no-op)');
  const x = heap.alloc(16), y = heap.alloc(16), z = heap.alloc(16);
  heap.free(y);
  const blkX = heap._find(x);
  const r2 = heap.resizeInPlace(blkX, 28); // take 12 of the 16-byte free block, remainder 4 < 8 -> absorb
  console.log('resizeInPlace(16 -> 28) with a 16-byte free neighbour -> returns ' + r2 + ', block size now ' + blkX.size + ' (grow absorbs the whole free block: size != requested 28)');
}

// ---------- scenarios ----------
const trimRecords = (snap) => {
  const t = findTodo(snap);
  t.records = t.records.map(r => {
    const buf = b64ToBuf(r.data); const cl = todoContentLen(buf);
    return { ...r, data: bufToB64(buf.subarray(0, cl)) };
  });
};
const trimAppInfo = (snap) => {
  const t = findTodo(snap);
  t.appInfo = bufToB64(b64ToBuf(t.appInfo).subarray(0, 276));
};
const dropRecords = (snap) => { findTodo(snap).records = []; };
const dropTodoDb = (snap) => { snap.dbs = snap.dbs.filter(d => d.name !== 'ToDoDB'); };

const s0 = runScenario('S0 baseline: export data as-is', null);
runScenario('S1 records trimmed to exact content length', trimRecords);
runScenario('S2 appInfo truncated to 276 B only', trimAppInfo);
runScenario('S3 both trimmed', (s) => { trimRecords(s); trimAppInfo(s); });
runScenario('S4 zero records, appInfo 284 B as-is', dropRecords);
runScenario('S5 zero records, appInfo 276 B', (s) => { dropRecords(s); trimAppInfo(s); });
runScenario('S6 single record (record 0, padded as exported)', (s) => {
  const t = findTodo(s); t.records = t.records.slice(0, 1);
});
runScenario('S7 single record (record 0, trimmed)', (s) => {
  const t = findTodo(s); t.records = t.records.slice(0, 1); trimRecords(s);
});
const s8 = runScenario('S8 no ToDoDB at all (app creates it fresh)', dropTodoDb);

// Form-object dump from the baseline run, for the record and for
// planning UI interactions.
if (s0.palm) {
  console.log('--- baseline ToDo form objects ---');
  for (const [fid, f] of s0.palm.forms) {
    console.log('form ' + fid + ': ' + f.objects.map(o =>
      o.id + '/' + (o.type || '?') + '@' + (o.bounds ? o.bounds.x + ',' + o.bounds.y + ' ' + o.bounds.w + 'x' + o.bounds.h : '?')
    ).join('  '));
  }
}
if (s8.palm) {
  const exp = s8.palm.exportDataDbs();
  const t = exp.dbs.find(d => d.name === 'ToDoDB');
  console.log('--- S8 fresh-created ToDoDB as Parm would save it ---');
  console.log('  appInfo bytes: ' + (t && t.appInfo ? b64ToBuf(t.appInfo).length : 'none') +
    '  records: ' + (t ? t.records.length : 'none'));
}
console.log('done');
