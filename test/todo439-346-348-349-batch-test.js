'use strict';
/* Batch (2026-12-20): ToDo 439, 346, 348, 349.
 *
 * 439: one clock. _palmNowSecs (TimGetSeconds, DB timestamps,
 *   SelectDay/SelectTime "now"), the error log and the key-pulse
 *   expiry all read _now() -- nowFn in tests, wall clock in
 *   production (unchanged). The monkey driver takes --now <ms> to
 *   fix the virtual-clock start so a run replays from seed+start.
 * 346: Preferences DB mirror is bidirectional (Map stays the
 *   source of truth; direct Dm edits of Saved/Unsaved Preferences
 *   are ingested before PrefGetAppPreferences/export), and
 *   PrefOpenPreferenceDB (Boolean saved) -> DmOpenRef ($A2E0,
 *   Preferences.h/CoreTraps.h) opens the real database.
 * 348: DmOpenDatabase mode stage A+B (DataMgr.h dmMode*):
 *   constants, per-ref mode recording, DmOpenDatabaseInfo reports
 *   it, exclusive/write-write conflicts among guest opens, and
 *   read-only guest refs refuse writes with dmErrReadOnly.
 *   Internal opens never take part in conflict judgement.
 *   dmErrOpenedByAnotherTask is stage C (single-task model).
 * 349: one moving-resize path (_resizeHandleCell) behind
 *   MemHandleResize/DmResizeRecord/DmResizeResource, one DB
 *   identity rule (_sameDbIdentity/_findDbByIdentity), one
 *   78-byte header parse in prcloader. Behaviour unchanged.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { parseDbHeader } = require('../prcloader.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  return { cpu, palm };
}
function callTrap(cpu, palm, word, words) {
  const scratch = palm.heap.alloc(256);
  cpu.w16(scratch, word); cpu.w16(scratch + 2, 0x60FE);
  words.forEach((w, i) => cpu.w16(scratch + 16 + i * 2, w & 0xFFFF));
  cpu.a[7] = scratch + 16; cpu.pc = scratch; cpu.d[0] = 0x5A5A;
  for (let i = 0; i < 100000 && !cpu.error; i++) {
    const before = cpu.pc;
    cpu.step();
    if (cpu.pc === scratch + 2) break;
    if (cpu.pc === before) break;
  }
  return cpu.d[0] >>> 0;
}
const w32 = (v) => [(v >>> 16) & 0xFFFF, v & 0xFFFF];
const fourcc = (s) => (s.charCodeAt(0) << 24 | s.charCodeAt(1) << 16 |
  s.charCodeAt(2) << 8 | s.charCodeAt(3)) >>> 0;
function writeStr(cpu, palm, s) {
  const p = palm.heap.alloc(64);
  for (let i = 0; i < s.length; i++) cpu.w8(p + i, s.charCodeAt(i));
  cpu.w8(p + s.length, 0);
  return p;
}

// ---- 439: TimGetSeconds follows nowFn ----
{
  const { cpu, palm } = makeOs();
  const fixed = Date.UTC(2026, 11, 20, 0, 0, 0);
  palm.nowFn = () => fixed;
  const r = callTrap(cpu, palm, 0xA0F5, []); // TimGetSeconds
  check('439: TimGetSeconds reads the virtual clock',
    r === palm._palmNowSecs(fixed), 'r=' + r);
  palm.nowFn = () => fixed + 3600 * 1000;
  const r2 = callTrap(cpu, palm, 0xA0F5, []);
  check('439: virtual clock advance moves TimGetSeconds', r2 === r + 3600);
  palm.logError('os', '439 clock check');
  const e = palm.errorLog[palm.errorLog.length - 1];
  check('439: error log timestamp uses the same clock', e.t === fixed + 3600 * 1000);
}

// ---- 346 + 348: prefs DB open, direct edit, ingest ----
{
  const { cpu, palm } = makeOs();
  // PrefSetAppPreferences('test', 1, version 3, "AB", 2, saved)
  const src = writeStr(cpu, palm, 'AB');
  let r = callTrap(cpu, palm, 0xA2D4,
    [...w32(fourcc('test')), 1, 3, ...w32(src), 2, 0x0100]);
  check('346: PrefSetAppPreferences ok', (r & 0xFFFF) === 0);
  // PrefOpenPreferenceDB(saved=true): Boolean high byte
  const ref = callTrap(cpu, palm, 0xA2E0, [0x0100]);
  check('346: PrefOpenPreferenceDB returns a ref', ref !== 0, 'ref=' + ref);
  const db = palm._dbFromRef(ref);
  check('346: ref is Saved Preferences', !!db && db.name === 'Saved Preferences');
  // Direct Dm edit: add resource 'test'/2 = "XYZ" via DmNewResource
  const h = callTrap(cpu, palm, 0xA06C,
    [...w32(ref), ...w32(fourcc('test')), 2, ...w32(3)]);
  check('346: DmNewResource in prefs DB', h !== 0);
  const addr = cpu.r32(h);
  'XYZ'.split('').forEach((c, i) => cpu.w8(addr + i, c.charCodeAt(0)));
  // PrefGetAppPreferences must now see it
  const dst = palm.heap.alloc(64);
  const sizeP = palm.heap.alloc(16); cpu.w16(sizeP, 64);
  r = callTrap(cpu, palm, 0xA2D3,
    [...w32(fourcc('test')), 2, ...w32(dst), ...w32(sizeP), 0x0100]);
  check('346: direct Dm edit ingested into PrefGet',
    cpu.r8(dst) === 0x58 && cpu.r8(dst + 1) === 0x59 && cpu.r8(dst + 2) === 0x5A,
    'bytes=' + [0, 1, 2].map(i => cpu.r8(dst + i)).join(','));
  // Original entry still there
  cpu.w16(sizeP, 64);
  r = callTrap(cpu, palm, 0xA2D3,
    [...w32(fourcc('test')), 1, ...w32(dst), ...w32(sizeP), 0x0100]);
  check('346: original pref intact, version kept',
    (r & 0xFFFF) === 3 && cpu.r8(dst) === 0x41 && cpu.r8(dst + 1) === 0x42);
  // Export carries the ingested entry
  const snap = palm.exportDataDbs();
  check('346: export carries ingested pref',
    !!snap.prefs[fourcc('test') + '/2/s']);
  callTrap(cpu, palm, 0xA04A, [...w32(ref)]); // DmCloseDatabase
}

// ---- 348: mode conflicts and read-only enforcement ----
{
  const { cpu, palm } = makeOs();
  const nameP = writeStr(cpu, palm, 'ModeTestDB');
  let r = callTrap(cpu, palm, 0xA041, // DmCreateDatabase(0,name,'test','DATA',false)
    [0, ...w32(nameP), ...w32(fourcc('test')), ...w32(fourcc('DATA')), 0]);
  check('348: create db', (r & 0xFFFF) === 0);
  const db = palm.databases.find(d => d.name === 'ModeTestDB');
  const open = (mode) => callTrap(cpu, palm, 0xA049, [0, ...w32(db.localId), mode]);
  const close = (ref) => callTrap(cpu, palm, 0xA04A, [...w32(ref)]);
  // read-only open, then write attempt refused
  const ro = open(0x0001); // dmModeReadOnly
  check('348: read-only open ok', ro !== 0);
  const idxP = palm.heap.alloc(16); cpu.w16(idxP, 0xFFFF);
  const h = callTrap(cpu, palm, 0xA055, [...w32(ro), ...w32(idxP), ...w32(8)]);
  check('348: DmNewRecord on read-only ref refused', h === 0);
  check('348: dmErrReadOnly recorded', palm._dmErr === 0x0204,
    'err=0x' + (palm._dmErr || 0).toString(16));
  // DmOpenDatabaseInfo reports the recorded mode
  const modeP = palm.heap.alloc(16);
  callTrap(cpu, palm, 0xA04C, [...w32(ro), 0, 0, 0, 0, ...w32(modeP), 0, 0, 0, 0]);
  check('348: DmOpenDatabaseInfo mode is read-only', cpu.r16(modeP) === 0x0001,
    'mode=' + cpu.r16(modeP));
  // second read-only open is fine; exclusive is not
  const ro2 = open(0x0001);
  check('348: second read-only open ok', ro2 !== 0);
  const ex = open(0x0008 | 0x0003); // exclusive read-write
  check('348: exclusive open conflicts with existing opens', ex === 0);
  check('348: conflict error is dmErrDatabaseOpen', palm._dmErr === 0x0205,
    'err=0x' + (palm._dmErr || 0).toString(16));
  close(ro); close(ro2);
  // write-write conflict
  const w1 = open(0x0003);
  check('348: read-write open ok', w1 !== 0);
  const w2 = open(0x0002);
  check('348: second write open refused', w2 === 0);
  check('348: dmErrAlreadyOpenForWrites', palm._dmErr === 0x0216,
    'err=0x' + (palm._dmErr || 0).toString(16));
  const ro3 = open(0x0001);
  check('348: read-only beside writer ok', ro3 !== 0);
  close(w1); close(ro3);
  // exclusive alone, then any other open refused
  const ex2 = open(0x0008 | 0x0003);
  check('348: exclusive open alone ok', ex2 !== 0);
  const ro4 = open(0x0001);
  check('348: open beside exclusive refused', ro4 === 0);
  close(ex2);
}

// ---- 349: resize + identity + header parse ----
{
  const { cpu, palm } = makeOs();
  const nameP = writeStr(cpu, palm, 'ResizeDB');
  callTrap(cpu, palm, 0xA041,
    [0, ...w32(nameP), ...w32(fourcc('test')), ...w32(fourcc('DATA')), 0]);
  const db = palm.databases.find(d => d.name === 'ResizeDB');
  const ref = callTrap(cpu, palm, 0xA049, [0, ...w32(db.localId), 0x0003]);
  const idxP = palm.heap.alloc(16); cpu.w16(idxP, 0xFFFF);
  const h = callTrap(cpu, palm, 0xA055, [...w32(ref), ...w32(idxP), ...w32(4)]);
  cpu.w8(cpu.r32(h), 0xAB);
  const h2 = callTrap(cpu, palm, 0xA05D, [...w32(ref), 0, ...w32(64)]); // DmResizeRecord
  check('349: DmResizeRecord keeps handle + data',
    h2 === h && cpu.r8(cpu.r32(h)) === 0xAB);
  const r = callTrap(cpu, palm, 0xA033, [...w32(h), ...w32(8)]); // MemHandleResize
  check('349: MemHandleResize ok, data kept',
    (r & 0xFFFF) === 0 && cpu.r8(cpu.r32(h)) === 0xAB);
  check('349: identity lookup by strings',
    palm._findDbByIdentity({ name: 'ResizeDB', type: 'DATA', creator: 'test' }) === db);
  check('349: identity lookup by numbers',
    palm._findDbByIdentity({ name: 'ResizeDB', type: fourcc('DATA'), creator: fourcc('test') }) === db);
  const img = new Uint8Array(78);
  'HdrDB'.split('').forEach((c, i) => { img[i] = c.charCodeAt(0); });
  img[0x20] = 0; img[0x21] = 1; img[0x23] = 2;
  'DATA'.split('').forEach((c, i) => { img[0x3C + i] = c.charCodeAt(0); });
  'test'.split('').forEach((c, i) => { img[0x40 + i] = c.charCodeAt(0); });
  img[0x4D] = 7;
  const hdr = parseDbHeader(img);
  check('349: parseDbHeader fields',
    hdr.name === 'HdrDB' && hdr.flags === 1 && hdr.version === 2 &&
    hdr.type === 'DATA' && hdr.creator === 'test' && hdr.count === 7);
}

console.log(fails ? fails + ' FAILURES' : 'ALL PASS');
process.exit(fails ? 1 : 0);
