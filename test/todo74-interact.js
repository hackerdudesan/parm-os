'use strict';
/*
 * ToDo 74 investigation, part 2: interactive triggers.
 * Baseline export data (padded records, 284 B appInfo) does NOT fire
 * ToDoDB.c:98 at launch, so walk the operations a user performs in
 * ToDoList and snapshot the integrity-error count after each one:
 * scroll the list to the bottom, open Details for a record and OK
 * out, create a new record, switch category, open the Show dialog.
 * Also dumps the fresh-created (S8) appInfo bytes for comparison
 * with the exported one.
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

function makeRun(snap) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  if (snap) palm.importDataDbs(JSON.parse(JSON.stringify(snap)));
  launchApp(cpu, palm, todoBytes, { systemBytes, installedApps: installed });
  const run = (n) => { let i = 0; while (i < n && !cpu.halted && !palm.appExited && !cpu.error) { cpu.step(); i++; } };
  const setPen = (x, y, down) => { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  const tap = (x, y, s) => { setPen(x, y, true); run(s || 400000); setPen(x, y, false); run(s || 400000); };
  const count = () => palm.errorLog.filter(e => (e.detail || '').includes('ToDoDB.c'))
    .reduce((a, e) => a + (e.count || 1), 0);
  const todoDb = () => palm.databases.find(d => d.name === 'ToDoDB');
  const recSizes = () => { const db = todoDb(); return db ? db.records.map(r => { const a = cpu.r32(r.cell); return a ? palm.heap.sizeOf(a) : 0; }) : []; };
  const formInfo = () => {
    const af = palm.activeForm;
    return 'activeForm=' + (af ? af.id : 'none') + ' forms=[' + [...palm.forms.keys()].join(',') + ']';
  };
  const dumpForm = (fid) => {
    const f = palm._formById(fid);
    if (!f) { console.log('    (form ' + fid + ' not present)'); return; }
    console.log('    form ' + fid + ': ' + f.objects.map(o =>
      o.id + '/' + (o.type || '?') + '@' + (o.bounds ? o.bounds.x + ',' + o.bounds.y + ' ' + o.bounds.w + 'x' + o.bounds.h : '?') +
      (o.label ? ' "' + o.label + '"' : '')).join('  '));
  };
  return { cpu, palm, run, tap, count, todoDb, recSizes, formInfo, dumpForm };
}

// ---------- A. fresh appInfo bytes ----------
{
  const { palm, run } = makeRun(null);
  run(8000000);
  const exp = palm.exportDataDbs();
  const t = exp.dbs.find(d => d.name === 'ToDoDB');
  const fresh = Buffer.from(t.appInfo, 'base64');
  const exported = Buffer.from(JSON.parse(expFile.localStorage['parmos.dbs.v1']).dbs.find(d => d.name === 'ToDoDB').appInfo, 'base64');
  console.log('A. fresh-created appInfo: ' + fresh.length + ' B');
  console.log('   fresh    hex[260..284]: ' + fresh.subarray(260).toString('hex'));
  console.log('   exported hex[260..284]: ' + exported.subarray(260).toString('hex'));
  console.log('   first 276 B identical to exported: ' + fresh.subarray(0, 276).equals(exported.subarray(0, 276)));
  console.log('   tail 8 B fresh: ' + fresh.subarray(276).toString('hex') + '  exported: ' + exported.subarray(276).toString('hex'));
}

// ---------- B. baseline data + operations ----------
{
  const { cpu, palm, run, tap, count, recSizes, formInfo, dumpForm } = makeRun(baseSnap);
  run(8000000);
  console.log('B. after launch: count=' + count() + '  ' + formInfo());

  // Scroll the list: tap the scrollbar down arrow (object 1009 @147,152)
  // many times so every one of the 30 rows gets drawn/read.
  for (let i = 0; i < 25; i++) { tap(153, 156, 200000); }
  run(1000000);
  console.log('B. after scrolling to bottom: count=' + count());

  // Select record row 0 and open Details (button 1006 @33,147).
  tap(60, 24, 400000); run(500000);
  console.log('B. after tapping row 0: count=' + count() + '  ' + formInfo());
  tap(55, 153, 600000); run(1000000);
  console.log('B. after tapping Details: count=' + count() + '  ' + formInfo());
  const af = palm.activeForm;
  if (af) dumpForm(af.id);
  // Tap the first button-like object in the details form (OK/Done).
  if (af) {
    const btn = af.objects.find(o => o.type === 1 && o.bounds && o.bounds.y > 100);
    if (btn) {
      console.log('B. tapping details-form button ' + btn.id + ' @' + btn.bounds.x + ',' + btn.bounds.y);
      tap(btn.bounds.x + (btn.bounds.w >> 1), btn.bounds.y + (btn.bounds.h >> 1), 600000);
      run(1000000);
    }
  }
  console.log('B. after Details round-trip: count=' + count() + '  ' + formInfo());
  console.log('   rec sizes now: ' + recSizes().join(','));

  // Create a new record: New button (1005 @1,147), type text, then
  // tap another row to commit the in-list edit.
  tap(14, 153, 600000); run(1000000);
  console.log('B. after tapping New: count=' + count() + '  ' + formInfo());
  for (const ch of 'Investigation item') { palm.queueKey(ch.charCodeAt(0)); run(150000); }
  run(500000);
  tap(60, 24, 600000); run(1000000); // tap first row: commits the edit
  console.log('B. after new-record create+commit: count=' + count());
  console.log('   rec sizes now: ' + recSizes().join(','));
  const db = palm.databases.find(d => d.name === 'ToDoDB');
  if (db) {
    const last = db.records[db.records.length - 1];
    const a = cpu.r32(last.cell);
    if (a) {
      const sz = palm.heap.sizeOf(a);
      const bytes = Buffer.from(cpu.mem.subarray(a, a + sz));
      console.log('   last record chunk: size=' + sz + ' bytes=' + JSON.stringify(bytes.toString('latin1').replace(/\0/g, '|')));
    }
  }

  // Category popup (object 1004 @86,1, a popup trigger): open it and
  // pick a different category from the list that appears.
  tap(120, 7, 600000); run(1000000);
  console.log('B. after opening category popup: count=' + count() + '  ' + formInfo());
  const af2 = palm.activeForm;
  if (af2) dumpForm(af2.id);
  tap(100, 40, 600000); run(1000000); // pick a category row in the popup list
  console.log('B. after category pick: count=' + count() + '  ' + formInfo());

  // Show dialog (button 1007 @82,147).
  tap(100, 153, 600000); run(1000000);
  console.log('B. after tapping Show: count=' + count() + '  ' + formInfo());
  const af3 = palm.activeForm;
  if (af3) dumpForm(af3.id);
  if (af3) {
    const ok = af3.objects.find(o => o.type === 1 && o.bounds && o.bounds.y > 100);
    if (ok) { tap(ok.bounds.x + (ok.bounds.w >> 1), ok.bounds.y + (ok.bounds.h >> 1), 600000); run(1000000); }
  }
  console.log('B. after Show dialog OK: count=' + count());
  console.log('   final rec sizes: ' + recSizes().join(','));
  const others = palm.errorLog.filter(e => !(e.detail || '').includes('ToDoDB.c'));
  if (others.length) console.log('   other entries: ' + others.map(e => e.kind + ':' + e.detail + ' x' + e.count).join(' | '));
}
console.log('done');
