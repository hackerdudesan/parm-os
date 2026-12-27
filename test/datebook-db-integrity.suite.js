'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/DiddleBug.prc', 'testapp/real/BigClock.prc', 'testapp/real/Pyramid.prc');
/*
 * §4-116 / ToDo 63: "Date Book's database sometimes corrupts"
 * (user report 2026-12-01; his 2026-11-30 error log also carried
 * DateDay.c:4373 "Wrong record" from Datebook2).
 *
 * Root cause: Heap.resizeInPlace's grow path. When the following
 * free block was too small to leave a usable remainder, the code
 * absorbed it -- but it assigned b.size = newSize FIRST and then
 * added the free block's size, so the grown block claimed
 * (newSize - oldSize) bytes belonging to the block AFTER the free
 * one. From then on the heap's block list overlapped: when the
 * oversized block was freed and coalesced, the resulting free span
 * covered a live chunk, and a later allocation handed that live
 * chunk's bytes to an unrelated owner.
 *
 * Reproduced end-to-end with the real Date Book: after a realistic
 * mix of creates / a weekly repeat / an occurrence edit / a date
 * change, merely OPENING the note editor for one appointment ran
 * FrmInitForm, whose object allocations landed inside another
 * appointment's record chunk and overwrote its first bytes
 * (start time 0x0E00 -> 0x1920, an invalid hour 25) -- a record
 * Date Book itself then rejects ("Wrong record" class). The same
 * defect could stomp any heap chunk (records of any database,
 * AppInfo blocks, field buffers), not just Date Book's.
 *
 * This test pins:
 *  1. the unit arithmetic: grow-absorb returns old+free size and
 *     never overlaps the following live block, and a freed grown
 *     block never hands the neighbour's bytes to a new allocation;
 *  2. the end-to-end flow: the heap block list stays non-overlapping
 *     through the whole scenario, the neighbour record's bytes are
 *     bit-identical across the note-editor open, every live
 *     DatebookDB record still parses as a well-formed packed
 *     appointment, and a persistence export/import round-trip
 *     preserves every live record byte for byte.
 */
// Pin "today" to the scenario's first day (2026-12-01, noon UTC),
// the date this scenario was written for. The scenario dates below
// are fixed, but PLAIN1 is created on the day the app opens --
// i.e. the execution day, which TimGetSeconds derives from
// Date.now. Once the execution day reached 2026-12-11, PLAIN1 sat
// between the 12-10 record and its move target 12-12, so that date
// change moved the record across PLAIN1 and Date Book's own debug
// reports (DateDay.c:4448 "Record not on day" / DateDB.c:2509
// "Error Querying record", the same record-crossing class as
// §4-242) tripped the no-unexpected-reports check even though the
// heap and every record were intact. The offset form (fixed base
// plus real elapsed time, as opposed to a frozen Date.now) keeps
// the wall-clock timed waits and EvtGetEvent pacing advancing in
// real time exactly as before; only the calendar reading is fixed.
// Cf. pim-inherit-test.js, which pins Date.now for the same reason.
{
  const realNow = Date.now;
  const start = realNow();
  const pinned = Date.UTC(2026, 11, 1, 12, 0, 0);
  Date.now = () => pinned + (realNow() - start);
}
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp } = require(path.join(BASE, 'prcloader.js'));
const { virtualRun } = require('./vclock.js');
const D = path.join(BASE, 'bundleApp');
const PEN = 0xFF0000;
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

// ---------- 1. unit: resizeInPlace grow-absorb ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const heap = palm.heap, B = 0x200000;
  const a = heap.alloc(16), b = heap.alloc(16), c = heap.alloc(16);
  for (let i = 0; i < 16; i++) cpu.w8(c + i, 0xC0 + i); // neighbour payload
  heap.free(b);
  const blkA = heap._find(a);
  const r = heap.resizeInPlace(blkA, 28); // take=12 of 16, remainder 4 < 8 -> absorb
  check('grow-absorb returns old+free size (32)', r === 32 && blkA.size === 32, 'r=' + r + ' size=' + blkA.size);
  check('grown block does not overlap the following live block', blkA.addr + blkA.size <= c,
    'A end=' + (blkA.addr - B + blkA.size) + ' C start=' + (c - B));
  heap.free(a);
  const d = heap.alloc(40);
  check('freed grown block does not hand out the neighbour\'s space', !(d <= c && c < d + 40), 'alloc40=' + (d - B));
  let intact = true;
  for (let i = 0; i < 16; i++) if (cpu.r8(c + i) !== 0xC0 + i) intact = false;
  check('neighbour bytes intact', intact);
}

// ---------- 2. end-to-end with the real Date Book ----------
const systemBytes = new Uint8Array(fs.readFileSync(path.join(D, 'System.prc')));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(BASE, 'bundleApp/Launcher.prc')));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(D, f))))];
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.evtRateLimit = false;
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(path.join(D, 'Datebook.prc'))), { systemBytes, installedApps: installed });
const run = virtualRun(cpu, palm);
function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
function tap(x, y, s) { setPen(x, y, true); run(s || 300000); setPen(x, y, false); run(s || 300000); }
function typeStr(s) { for (const ch of s) { palm.queueKey(ch.charCodeAt(0)); run(120000); } }
function objById(fid, oid) { const f = palm._formById(fid); return f ? f.objects.find(o => o.id === oid) : null; }
function tapObj(fid, oid) { const o = objById(fid, oid); if (!o) return false; tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), 400000); run(1000000); return true; }
function goToDay(y, m, d) {
  tap(120, 153, 400000); run(800000);
  if (!palm.selDay) return;
  // The dialog opens on the currently displayed year; navigate it
  // explicitly or a January target lands in the wrong year (the
  // J07 appointment used to be created in Jan 2026, ahead of the
  // December records, which made the later weekly-repeat save move
  // its record across it and trip Date Book's own debug reports).
  while (palm.selDay && palm.selDay.dispYear < y) { tap(102, 23, 400000); run(500000); }
  while (palm.selDay && palm.selDay.dispYear > y) { tap(56, 23, 400000); run(500000); }
  if (palm.selDay.dispMonth !== m) { tap(11 + ((m - 1) % 6) * 23 + 11, 33 + Math.floor((m - 1) / 6) * 14 + 6, 400000); run(500000); }
  const first = palm._weekdayOf(y, m, 1);
  const cell = first + d - 1;
  tap(9 + (cell % 7) * 20 + 10, 75 + Math.floor(cell / 7) * 10 + 5, 400000);
  run(1500000);
}
function newAppt(text, hour) {
  tap(55, 153, 400000); run(2000000);
  if (palm.selTime) {
    if (hour !== undefined) {
      const st = palm.selTime;
      for (let g = 0; g < 10 && st.hourTop > hour; g++) tap(120, 26, 300000);
      for (let g = 0; g < 10 && st.hourTop + 11 < hour; g++) tap(120, 146, 300000);
      tap(110, 25 + 11 * (hour - st.hourTop), 300000); run(500000);
    }
    tap(25, 146, 400000); run(1500000);
  }
  typeStr(text); run(500000);
  tap(80, 140, 400000); run(800000);
}
function heapOverlaps() {
  const sorted = [...palm.heap.blocks].sort((x, y) => x.addr - y.addr);
  let n = 0;
  for (let i = 1; i < sorted.length; i++) if (sorted[i].addr < sorted[i - 1].addr + sorted[i - 1].size) n++;
  return n;
}
function recBytes(rec) {
  const addr = cpu.r32(rec.cell);
  if (!addr) return null;
  const sz = palm.heap.sizeOf(addr);
  return Array.from(cpu.mem.subarray(addr, addr + sz));
}
// Strict packed-appointment validation (layout: start,end,date,
// attrs,pad, [alarm 2][repeat 8][exceptions 2+2n][desc NT][note NT]).
function parseRec(rec) {
  const bytes = recBytes(rec);
  if (!bytes) return { ok: false, why: 'no chunk' };
  if (bytes.length < 8) return { ok: false, why: 'size<8' };
  const u16 = (i) => (bytes[i] << 8) | bytes[i + 1];
  const dv = u16(4);
  const date = { y: (dv >> 9) + 1904, m: (dv >> 5) & 0xF, d: dv & 0x1F };
  if (date.m < 1 || date.m > 12 || date.d < 1 || date.d > 31) return { ok: false, why: 'bad date' };
  if (u16(0) !== 0xFFFF && (bytes[0] > 23 || bytes[1] > 59)) return { ok: false, why: 'bad start time' };
  if (u16(2) !== 0xFFFF && (bytes[2] > 23 || bytes[3] > 59)) return { ok: false, why: 'bad end time' };
  const attrs = bytes[6];
  let off = 8;
  if (attrs & 0x40) { if (off + 2 > bytes.length || bytes[off + 1] > 2) return { ok: false, why: 'bad alarm' }; off += 2; }
  if (attrs & 0x20) {
    if (off + 8 > bytes.length) return { ok: false, why: 'repeat overruns' };
    if (bytes[off] < 1 || bytes[off] > 5) return { ok: false, why: 'bad repeat freq' };
    off += 8;
  }
  if (attrs & 0x08) {
    if (off + 2 > bytes.length) return { ok: false, why: 'exceptions overrun' };
    const n = u16(off); off += 2;
    if (off + 2 * n > bytes.length) return { ok: false, why: 'exception list overruns' };
    off += 2 * n;
  }
  for (const flag of [0x04, 0x10]) {
    if (attrs & flag) {
      let end = off;
      while (end < bytes.length && bytes[end] !== 0) end++;
      if (end >= bytes.length) return { ok: false, why: 'string not NUL-terminated' };
      off = end + 1;
    }
  }
  return { ok: true, date };
}

run(5000000);
newAppt('PLAIN1');
goToDay(2026, 12, 3); newAppt('TIMED9', 9); newAppt('TIMED14', 14);
goToDay(2026, 12, 10); newAppt('D10');
goToDay(2026, 12, 17); newAppt('D17');
goToDay(2026, 12, 24); newAppt('D24');
goToDay(2027, 1, 7); newAppt('J07');
goToDay(2026, 12, 1); newAppt('WEEKLY');
tap(80, 23, 400000); run(800000);
tapObj(1000, 1016); tapObj(1300, 1313); tapObj(1400, 1404); tapObj(1400, 1430); tapObj(1300, 1316);
goToDay(2026, 12, 8);
tap(80, 23, 400000); run(800000);
typeStr('X'); run(500000);
tap(80, 60, 400000); run(1200000);
if (palm.alert) { const b = palm.alert.buttons[0]; tap(b.x + (b.w >> 1), b.y + (b.h >> 1), 400000); run(1500000); }
goToDay(2026, 12, 10);
tap(80, 23, 400000); run(800000);
tapObj(1000, 1016); tapObj(1300, 1305);
if (palm.selDay) {
  const first = palm._weekdayOf(2026, 12, 1);
  const cell = first + 12 - 1;
  tap(9 + (cell % 7) * 20 + 10, 75 + Math.floor(cell / 7) * 10 + 5, 400000); run(1200000);
}
tapObj(1300, 1316);
check('heap block list has no overlaps after the create/edit mix', heapOverlaps() === 0, 'overlaps=' + heapOverlaps());

const db = palm.databases.find(d => d.name === 'DatebookDB');
const timed14 = db.records.find(r => r.uniqueID === 10);
const timed14Before = recBytes(timed14);
check('TIMED14 located', !!timed14 && !!timed14Before);

// Open D17's note editor: on the pre-fix build FrmInitForm's
// allocations land inside TIMED14's chunk here.
goToDay(2026, 12, 17);
tap(80, 23, 400000); run(800000);
tapObj(1000, 1016);
tapObj(1300, 1319);
check('note editor opened (10950)', palm.activeForm && palm.activeForm.id === 10950, 'form=' + (palm.activeForm && palm.activeForm.id));
const timed14After = recBytes(db.records.find(r => r.uniqueID === 10));
check('TIMED14 bytes bit-identical across the note-editor open',
  JSON.stringify(timed14Before) === JSON.stringify(timed14After),
  'before[0..3]=' + timed14Before.slice(0, 4).join(',') + ' after[0..3]=' + (timed14After || []).slice(0, 4).join(','));
typeStr('a note'); run(500000);
tapObj(10950, 10902);
check('heap block list has no overlaps after the note save', heapOverlaps() === 0, 'overlaps=' + heapOverlaps());
const badLive = db.records.filter(r => !r.deleted).map(r => parseRec(r)).filter(p => !p.ok);
check('all live DatebookDB records parse as well-formed appointments', badLive.length === 0, JSON.stringify(badLive.map(p => p.why)));
const benign = /Datebook\.c:964|DateDay\.c:5223|DateDay\.c:4448/;
const reps = palm.errorLog.filter(e => e.kind === 'app').map(e => e.detail.replace(/^.*\//, ''));
check('no unexpected app reports', reps.every(r => benign.test(r)), JSON.stringify(reps));
check('no unimplemented traps / no cpu error', palm.trapLog.length === 0 && !cpu.error && !palm.fatalStop,
  JSON.stringify(palm.trapLog) + ' ' + String(cpu.error || ''));

// Persistence round-trip: live records byte-identical.
const snap = JSON.parse(JSON.stringify(palm.exportDataDbs()));
const cpu2 = new CPU68K();
const palm2 = new PalmOS(cpu2);
palm2.importDataDbs(snap);
const db2 = palm2.databases.find(d => d.name === 'DatebookDB');
let roundTripOk = !!db2 && db2.records.length === db.records.length;
if (roundTripOk) {
  for (let i = 0; i < db.records.length; i++) {
    const r1 = db.records[i], r2 = db2.records[i];
    if (!!r1.deleted !== !!r2.deleted || r1.uniqueID !== r2.uniqueID) { roundTripOk = false; break; }
    if (r1.deleted) continue;
    const a1 = cpu.r32(r1.cell), a2 = cpu2.r32(r2.cell);
    // A record's byte extent is its logical size (§4-167): the
    // physical block size is an allocator artifact (absorbed free
    // space, 4-byte rounding) that a backup/restore round-trip does
    // not and must not preserve.
    const s1 = palm.heap.logicalSizeOf(a1), s2 = palm2.heap.logicalSizeOf(a2);
    if (s1 !== s2) { roundTripOk = false; break; }
    for (let j = 0; j < s1; j++) if (cpu.r8(a1 + j) !== cpu2.r8(a2 + j)) { roundTripOk = false; break; }
    if (!roundTripOk) break;
  }
}
check('export/import round-trip preserves every live record byte for byte', roundTripOk);

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
