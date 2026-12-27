'use strict';
/*
 * ToDo 74 investigation, part 5: isolate the trigger condition.
 * The firing operation (from part 4) is: open Details for a record,
 * change its priority, tap OK -- the app then rescans/re-sorts the
 * database and the ToDoDB.c:98 check fires once per record whose
 * chunk size differs from its packed content size.
 *
 * Runs that same operation against four datasets:
 *   baseline  exported data (padded records, 284 B appInfo)
 *   S1        records trimmed to content, then re-imported (Parm's
 *             import alloc rounds chunk sizes up to a multiple of 4,
 *             so sizes are content+0..3)
 *   S2        records padded, appInfo 276 B
 *   fresh     no ToDoDB; records created through the UI only
 * Plus a resize-event log of the New-record flow to find where a
 * fresh record's chunk size comes from.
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
const installed = [launcherBytes, todoBytes,
  new Uint8Array(fs.readFileSync(REPL + 'replacement/Address2.prc')),
  new Uint8Array(fs.readFileSync(REPL + 'replacement/Datebook2.prc')),
  new Uint8Array(fs.readFileSync(REPL + 'replacement/MemoPad2.prc'))];
const baseSnap = JSON.parse(JSON.parse(fs.readFileSync(EXPORT, 'utf8')).localStorage['parmos.dbs.v1']);
const PEN = 0xFF0000;

function contentLen(buf) {
  const dEnd = buf.indexOf(0, 3); if (dEnd < 0) return -1;
  const nEnd = buf.indexOf(0, dEnd + 1); if (nEnd < 0) return -1;
  return nEnd + 1;
}
function trimmedSnap() {
  const snap = JSON.parse(JSON.stringify(baseSnap));
  const t = snap.dbs.find(d => d.name === 'ToDoDB');
  t.records = t.records.map(r => {
    const buf = Buffer.from(r.data, 'base64');
    return { ...r, data: buf.subarray(0, contentLen(buf)).toString('base64') };
  });
  return snap;
}
function appInfo276Snap() {
  const snap = JSON.parse(JSON.stringify(baseSnap));
  const t = snap.dbs.find(d => d.name === 'ToDoDB');
  t.appInfo = Buffer.from(t.appInfo, 'base64').subarray(0, 276).toString('base64');
  return snap;
}

function makeRun(snap) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  if (snap) palm.importDataDbs(JSON.parse(JSON.stringify(snap)));
  launchApp(cpu, palm, todoBytes, { systemBytes, installedApps: installed });
  const run = (n) => { let i = 0; while (i < n && !cpu.halted && !palm.appExited && !cpu.error) { cpu.step(); i++; } };
  const setPen = (x, y, down) => { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  const tap = (x, y, s) => { setPen(x, y, true); run(s || 400000); setPen(x, y, false); run(s || 600000); };
  const typeStr = (s) => { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(150000); } };
  const count = () => palm.errorLog.filter(e => (e.detail || '').includes('ToDoDB.c')).reduce((a, e) => a + (e.count || 1), 0);
  const ctlByText = (form, text) => form && form.objects.find(o => o.type === 1 && (o.text || '') === text);
  const tapCtl = (o, s) => { if (o) tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s); };
  const recInfo = () => {
    const db = palm.databases.find(d => d.name === 'ToDoDB');
    if (!db) return [];
    return db.records.map(r => {
      const a = cpu.r32(r.cell); if (!a) return 'null';
      const sz = palm.heap.sizeOf(a);
      const bytes = Buffer.from(cpu.mem.subarray(a, a + sz));
      return sz + '/' + contentLen(bytes);
    });
  };
  // The firing operation: select row 0, Details, priority -> 3rd
  // push button, OK.
  const priorityChangeOK = () => {
    tap(60, 24, 400000); run(500000);
    tapCtl(ctlByText(palm.activeForm, 'Details...'), 600000); run(1000000);
    tap(90, 80, 400000); run(500000);
    tapCtl(ctlByText(palm.activeForm, 'OK'), 600000); run(1500000);
  };
  const newRecord = (text) => {
    tapCtl(ctlByText(palm.activeForm, 'New'), 600000); run(1000000);
    typeStr(text); run(800000);
    tap(80, 145, 600000); run(1000000);
  };
  return { cpu, palm, run, tap, count, recInfo, priorityChangeOK, newRecord };
}

for (const [name, snap] of [
  ['baseline (padded records, appInfo 284)', baseSnap],
  ['S1 records trimmed (import rounds chunks to mult of 4)', trimmedSnap()],
  ['S2 appInfo 276, records padded', appInfo276Snap()],
]) {
  const r = makeRun(snap);
  r.run(8000000);
  const before = r.count();
  r.priorityChangeOK();
  console.log(name + ': count at launch=' + before + '  after priority-change OK=' + r.count());
  console.log('   sizes/content: ' + r.recInfo().join(' '));
}

// Fresh DB: create records through the UI, then fire the operation.
{
  const r = makeRun(null);
  r.run(8000000);
  r.newRecord('Alpha task');
  r.newRecord('Beta task');
  console.log('fresh DB after 2 UI-created records: count=' + r.count() + '  sizes/content: ' + r.recInfo().join(' '));
  r.priorityChangeOK();
  console.log('fresh DB after priority-change OK: count=' + r.count() + '  sizes/content: ' + r.recInfo().join(' '));
}

// Resize-event log for the New-record flow on a fresh DB: which
// alloc/resize calls touch the new record's chunk, with what sizes?
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  const heap = palm.heap;
  const events = [];
  const origAlloc = heap.alloc.bind(heap);
  const origResize = heap.resizeInPlace.bind(heap);
  heap.alloc = (size) => { const a = origAlloc(size); events.push({ op: 'alloc', req: size, addr: a, got: a ? heap.sizeOf(a) : 0 }); return a; };
  heap.resizeInPlace = (b, ns) => { const from = b.size; const r = origResize(b, ns); events.push({ op: 'resize', addr: b.addr, from, req: ns, got: r }); return r; };
  launchApp(cpu, palm, todoBytes, { systemBytes, installedApps: installed });
  const run = (n) => { let i = 0; while (i < n && !cpu.halted && !palm.appExited && !cpu.error) { cpu.step(); i++; } };
  const setPen = (x, y, down) => { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  const tap = (x, y, s) => { setPen(x, y, true); run(s || 400000); setPen(x, y, false); run(s || 600000); };
  const ctlByText = (form, text) => form && form.objects.find(o => o.type === 1 && (o.text || '') === text);
  run(8000000);
  events.length = 0;
  const newBtn = ctlByText(palm.activeForm, 'New');
  tap(newBtn.bounds.x + 13, newBtn.bounds.y + 6, 600000); run(1000000);
  for (const ch of 'Alpha task') { palm.queueKey(ch.charCodeAt(0)); run(150000); }
  run(800000);
  tap(80, 145, 600000); run(1500000);
  const db = palm.databases.find(d => d.name === 'ToDoDB');
  const rec = db.records[db.records.length - 1];
  const addr = cpu.r32(rec.cell);
  console.log('New-record flow: final chunk addr=0x' + addr.toString(16) + ' size=' + heap.sizeOf(addr));
  console.log('  all alloc/resize events during the flow (req<300 only):');
  for (const e of events) if ((e.req || 0) < 300) console.log('    ' + JSON.stringify(e));
}
console.log('done');
