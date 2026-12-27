'use strict';
/*
 * ToDo 74 investigation, part 4: UI operations done carefully
 * (buttons located by their text, form transitions verified after
 * every step), on the baseline exported data. Checkpoints print the
 * ToDoDB.c integrity-error count and the ToDoDB record chunk sizes.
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

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.evtRateLimit = false;
palm.importDataDbs(JSON.parse(JSON.stringify(baseSnap)));
launchApp(cpu, palm, todoBytes, { systemBytes, installedApps: installed });
function run(n) { let i = 0; while (i < n && !cpu.halted && !palm.appExited && !cpu.error) { cpu.step(); i++; } }
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(x, y, true); run(s || 400000); setPen(x, y, false); run(s || 600000); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(150000); } }
const count = () => palm.errorLog.filter(e => (e.detail || '').includes('ToDoDB.c')).reduce((a, e) => a + (e.count || 1), 0);
const db = () => palm.databases.find(d => d.name === 'ToDoDB');
const recInfo = () => db().records.map(r => {
  const a = cpu.r32(r.cell); if (!a) return 'null';
  const sz = palm.heap.sizeOf(a);
  const bytes = Buffer.from(cpu.mem.subarray(a, a + sz));
  const dEnd = bytes.indexOf(0, 3); const nEnd = dEnd < 0 ? -1 : bytes.indexOf(0, dEnd + 1);
  return sz + '/' + (nEnd < 0 ? '?' : (nEnd + 1));
});
function ctlByText(form, text) { return form && form.objects.find(o => o.type === 1 && (o.text || '') === text); }
function tapCtl(o, s) { if (!o) { console.log('    (control not found)'); return; } tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s); }
function step(label) {
  console.log(label + ': count=' + count() + ' activeForm=' + (palm.activeForm && palm.activeForm.id) +
    (palm.alert ? ' ALERT(id=' + palm.alert.id + ')' : ''));
}

run(8000000);
step('launch');
console.log('   sizes/content: ' + recInfo().join(' '));

// 1. New record, type in the list edit field, commit by tapping the
//    bottom area (the dbg-todo flow).
tapCtl(ctlByText(palm.activeForm, 'New'), 600000); run(1000000);
step('after New');
typeStr('Zeta task'); run(800000);
tap(80, 145, 600000); run(1000000);
step('after typing + commit tap');
console.log('   sizes/content: ' + recInfo().join(' '));

// 2. Details on row 0, change priority to 3 (push button row in form
//    1200: 1203..1207 at y=75, x=60,72,84,96,108), then OK.
tap(60, 24, 400000); run(500000);
tapCtl(ctlByText(palm.activeForm, 'Details...'), 600000); run(1000000);
step('after Details open');
tap(90, 80, 400000); run(500000); // priority push button ~3
tapCtl(ctlByText(palm.activeForm, 'OK'), 600000); run(1000000);
step('after Details priority change + OK');
console.log('   sizes/content: ' + recInfo().join(' '));

// 3. Details on row 0, Delete, confirm in the alert.
tap(60, 24, 400000); run(500000);
tapCtl(ctlByText(palm.activeForm, 'Details...'), 600000); run(1000000);
tapCtl(ctlByText(palm.activeForm, 'Delete...'), 600000); run(1000000);
step('after Delete tap (alert?)');
if (palm.alert) {
  console.log('   alert buttons: ' + JSON.stringify(palm.alert.buttons || palm.alert));
  // Alert buttons are laid out along the alert's bottom; try the
  // leftmost button position used by Parm's alert renderer.
  tap(30, 105, 600000); run(1000000);
  step('after alert button tap');
}
console.log('   sizes/content: ' + recInfo().join(' '));

// 4. Category popup: trigger object 1004 (popup, type 2) at 86,1.
//    Tap it, then tap the 4th row of the popup list (Personal).
{
  const trig = palm.activeForm && palm.activeForm.objects.find(o => o.id === 1004);
  if (trig) { tap(trig.bounds.x + 30, trig.bounds.y + 6, 600000); run(1000000); }
  step('after category popup open');
  tap(110, 13 + 3 * 11 + 5, 600000); run(1000000);
  step('after category pick (row 3)');
}

// 5. Show dialog: change a checkbox/radio, OK out.
tapCtl(ctlByText(palm.activeForm, 'Show...'), 600000); run(1000000);
step('after Show open');
if (palm.activeForm && palm.activeForm.id !== 1000) {
  const f = palm.activeForm;
  console.log('   show form ' + f.id + ': ' + f.objects.map(o => o.id + '/' + o.type + '@' + (o.bounds ? o.bounds.x + ',' + o.bounds.y : '?') + (o.text ? ' "' + o.text + '"' : '')).join('  '));
  const chk = f.objects.find(o => (o.type === 4 || o.type === 6) && o.bounds);
  if (chk) { tap(chk.bounds.x + 5, chk.bounds.y + 5, 400000); run(600000); step('after Show toggle'); }
  tapCtl(ctlByText(f, 'OK'), 600000); run(1000000);
  step('after Show OK');
}
console.log('   final sizes/content: ' + recInfo().join(' '));
const others = palm.errorLog.filter(e => !(e.detail || '').includes('ToDoDB.c'));
if (others.length) console.log('other entries: ' + others.map(e => e.kind + ':' + e.detail + ' x' + e.count).join(' | '));
console.log('done');
