'use strict';
/*
 * PARM OS 3.5 - PRC loader (phase 2-0).
 *
 * Parses the Palm resource-database container (.prc) and launches the
 * application it holds. The container layout is a public, documented
 * format: a 78-byte database header (name[32], flags, version, three
 * Palm-epoch timestamps, modification number, appInfo/sortInfo IDs,
 * type, creator, unique ID seed, next record list ID, record count),
 * followed by 10-byte resource entries (type[4], id, offset), followed
 * by the resource data. All code here is original.
 *
 * Launch model (phase 2): 'code' resource 1 is copied to APP_BASE and
 * entered at offset 0 with the PilotMain argument frame on the stack:
 *   (sp)   return address -> exit sentinel (A-line word 0xAFFF)
 *   4(sp)  cmd (UInt16)         - sysAppLaunchCmdNormalLaunch = 0
 *   6(sp)  cmdPBP (void *)
 *   10(sp) launchFlags (UInt16)
 * When PilotMain returns, the sentinel trap marks the app as exited and
 * D0 holds its return value.
 *
 * Limitations vs. a real Palm OS launch (phase 2-6 work):
 *   - 'data' 0 is copied and A5 is pointed past it, but the gcc/CodeWarrior
 *     startup code inside real code-1 resources (which performs data
 *     decompression and 'rloc' relocation) is not emulated; entry is
 *     directly at code 1 offset 0. Self-authored PRCs built for this
 *     loader put PilotMain at offset 0.
 *   - 'rloc' resources are reported, not applied.
 */

// ---- i18n (ToDo 599-3): display strings are referenced by catalog
// ID through parmT (i18n/catalog.json, layer A); i18n/packs.js
// provides parmT / parmI18nSetLang / parmI18nGetLang and is loaded
// before this file in the browser. Under Node (tests requiring
// this file standalone) load it here instead.
if (typeof parmT === 'undefined' && typeof require !== 'undefined') {
  const _i18n = require('./i18n/packs.js');
  globalThis.parmT = _i18n.parmT;
  globalThis.parmI18nSetLang = _i18n.parmI18nSetLang;
  globalThis.parmI18nGetLang = _i18n.parmI18nGetLang;
}

// Code 1 sits at APP_BASE; segments 2+ sit in the free RAM
// between the storage arena (0x400000..0xC00000) and the
// framebuffer (0xF00000): 48 slots of 64 KiB. Segments used to be
// placed at APP_BASE + (n-1)*0x10000, where segment 16 landed on
// the handle master-pointer cell arena (0x1F0000) and segments
// 17+ inside the dynamic heap -- launching an app with 16+ code
// segments (Bookworm, Chuzzle) overwrote every live handle cell
// with code bytes and destroyed all database records (ToDo 207).
// Code 1 keeps its historic base: self-authored apps (Launcher,
// Preferences, test probes) are assembled at that address.
const APP_BASE = 0x100000;      // code 1 load address
const APP_SEG_BASE = 0xC00000;  // segment 2 load address
const APP_SEG_SIZE = 0x10000;   // one code-segment slot (ToDo 387; parmos.js SEG_SIZE)
const APP_CODE_END = 0xF00000;  // framebuffer; segment copies stop here
const segmentBase = id =>
  id === 1 ? APP_BASE : APP_SEG_BASE + (id - 2) * APP_SEG_SIZE;
const APP_STACK_TOP = 0x0F0000; // app stack grows down from here
const EXIT_ADDR = 0x2000;       // holds the 0xAFFF exit-sentinel word
const EXIT_WORD = 0xAFFF;

function fourCC(bytes, off) {
  // ToDo 387: byte-array FourCC -> string; the numeric/string
  // conversions are parmos.js fourccNum/fourccStr. This reader
  // stays local because prcloader also loads standalone in tests.
  return String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
}
const be16 = (b, o) => ((b[o] << 8) | b[o + 1]) >>> 0;
const be32 = (b, o) => (((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0);

// Parsed-image cache keyed by byte-array identity (2026-12-10):
// app switches re-register every installed database, and with
// many installed apps re-parsing (and re-fingerprinting, see
// PalmOS._imageKey) each image on every switch dominated launch
// time. The same Uint8Array always parses to the same image.
const _parseCache = new WeakMap();

// ToDo 349: one 78-byte database-header parse for .prc and .pdb
// images (the two parsers each re-read name/flags/version/type/
// creator/count inline). DmCreateDatabaseFromImage in parmos.js
// reads the same layout from guest memory, a different source, so
// it keeps its own reader; the field offsets live here.
function parseDbHeader(bytes) {
  let name = '';
  for (let i = 0; i < 32 && bytes[i] !== 0; i++) name += String.fromCharCode(bytes[i]);
  return {
    name,
    flags: be16(bytes, 0x20),
    version: be16(bytes, 0x22),
    // ToDo 370: the header timestamps / modification number
    // (crDate 0x24, modDate 0x28, bckUpDate 0x2C, modNum 0x30)
    // ride along so DmDatabaseInfo can report the file's own
    // values instead of fabricated ones.
    crDate: be32(bytes, 0x24),
    modDate: be32(bytes, 0x28),
    bckUpDate: be32(bytes, 0x2C),
    modNum: be32(bytes, 0x30),
    type: fourCC(bytes, 0x3C),
    creator: fourCC(bytes, 0x40),
    count: be16(bytes, 0x4C),
  };
}
// Entry sizes from the offset-sorted neighbour rule, shared by the
// resource and record entry lists.
function sizeEntriesByOffset(entries, total, extraBounds) {
  const byOffset = [...entries].sort((a, b) => a.offset - b.offset);
  for (let i = 0; i < byOffset.length; i++) {
    let end = i + 1 < byOffset.length ? byOffset[i + 1].offset : total;
    for (const cand of extraBounds || [])
      if (cand > byOffset[i].offset && cand < end) end = cand;
    byOffset[i].size = Math.max(0, end - byOffset[i].offset);
  }
}

function parsePrc(bytes) {
  if (bytes && typeof bytes === 'object') {
    const hit = _parseCache.get(bytes);
    if (hit && hit.prc) return hit.prc;
  }
  const parsed = parsePrcUncached(bytes);
  if (bytes && typeof bytes === 'object') {
    const e = _parseCache.get(bytes) || {};
    e.prc = parsed; _parseCache.set(bytes, e);
  }
  return parsed;
}
function parsePrcUncached(bytes) {
  if (!bytes || bytes.length < 78) throw new Error(parmT('os.loader.prcTooSmall'));
  const hdr = parseDbHeader(bytes);
  const name = hdr.name;
  const numResources = hdr.count;
  const entries = [];
  for (let i = 0; i < numResources; i++) {
    const o = 78 + i * 10;
    if (o + 10 > bytes.length) throw new Error(parmT('os.loader.prcEntryOutOfBounds'));
    entries.push({ type: fourCC(bytes, o), id: be16(bytes, o + 4), offset: be32(bytes, o + 6), size: 0 });
  }
  sizeEntriesByOffset(entries, bytes.length);
  return {
    name,
    flags: hdr.flags,
    version: hdr.version,
    crDate: hdr.crDate, modDate: hdr.modDate,
    bckUpDate: hdr.bckUpDate, modNum: hdr.modNum,
    type: hdr.type,
    creator: hdr.creator,
    resources: entries,
    find(type, id) { return entries.find(r => r.type === type && (id === undefined || r.id === id)) || null; },
    data(res) { return bytes.subarray(res.offset, res.offset + res.size); },
  };
}

// Parse an installed database FILE the way the device's installer
// sees it: the header's resource flag (dmHdrAttrResDB, bit 0 of the
// flags word at 0x20) decides the entry-list layout -- 10-byte
// resource entries for resource databases (.prc), 8-byte record
// entries (offset, attributes, uniqueID) for record databases
// (.pdb). parsePrc alone reads every file as a resource database;
// fed a .pdb it strides the record list at 10 bytes and produces
// garbage "resources" with nonsense offsets, and the record content
// is never seen at all (§4-118, ToDo 67). A .pdb parse carries its
// records' bytes so the OS layer can materialize them as a real
// data database.
function parseDbImage(bytes) {
  if (bytes && typeof bytes === 'object') {
    const hit = _parseCache.get(bytes);
    if (hit && hit.db) return hit.db;
  }
  const parsed = parseDbImageUncached(bytes);
  if (bytes && typeof bytes === 'object') {
    const e = _parseCache.get(bytes) || {};
    e.db = parsed; _parseCache.set(bytes, e);
  }
  return parsed;
}
function parseDbImageUncached(bytes) {
  if (!bytes || bytes.length < 78) throw new Error(parmT('os.loader.dbTooSmall'));
  if ((be16(bytes, 0x20) & 0x0001) !== 0) { const prc = parsePrc(bytes); prc.pdb = false; return prc; }
  const hdr = parseDbHeader(bytes);
  const name = hdr.name;
  const numRecords = hdr.count;
  // Directory consistency (ToDo 76): the record directory itself
  // (78-byte header + 8 bytes per entry) must fit in the file, and
  // every record offset must point inside the file. A non-database
  // file misread as a .pdb (a PNG screenshot installed through the
  // file picker: its header bytes decode to 12,544 "records" with
  // offsets in the billions) otherwise registers "successfully" and
  // the OS layer materializes phantom records until the 1 MiB
  // dynamic heap is exhausted — after which DmOpenDatabase cannot
  // allocate its 16-byte ref, every Launcher icon falls back to the
  // generic glyph, and every app starves at startup. Legitimate
  // .pdb files always satisfy both bounds: their directory is in
  // the file and their records live behind it.
  if (78 + numRecords * 8 > bytes.length) {
    throw new Error(parmT('os.loader.dbRecordDirOutOfBounds'));
  }
  const records = [];
  for (let i = 0; i < numRecords; i++) {
    const o = 78 + i * 8;
    if (o + 8 > bytes.length) break;
    const offset = be32(bytes, o);
    if (offset > bytes.length) {
      throw new Error(parmT('os.loader.dbRecordOffsetOutOfBounds'));
    }
    records.push({
      offset, attr: bytes[o + 4],
      uniqueID: (bytes[o + 5] << 16) | (bytes[o + 6] << 8) | bytes[o + 7],
      size: 0, data: null,
    });
  }
  const appInfoOff = be32(bytes, 52), sortInfoOff = be32(bytes, 56);
  sizeEntriesByOffset(records, bytes.length, [appInfoOff, sortInfoOff]);
  for (const e of records) e.data = bytes.subarray(e.offset, e.offset + e.size);
  // AppInfo / sortInfo blocks (header offsets at 52 / 56): a PIM
  // .pdb carries its categories etc. there, and installing it over
  // the existing database must bring them along (ToDo 229) --
  // dropping them left the overwritten database with no AppInfo.
  // Each block runs to the next structure (the other info block, a
  // record, or EOF). A bogus offset is ignored rather than
  // rejecting a file that installed fine before.
  const infoBlock = (off, otherOff) => {
    if (!off || off >= bytes.length) return null;
    let end = bytes.length;
    for (const cand of [otherOff, ...records.map(r => r.offset)])
      if (cand > off && cand < end) end = cand;
    return end > off ? bytes.subarray(off, end) : null;
  };
  return {
    pdb: true, name, flags: hdr.flags, version: hdr.version,
    crDate: hdr.crDate, modDate: hdr.modDate,
    bckUpDate: hdr.bckUpDate, modNum: hdr.modNum,
    type: hdr.type, creator: hdr.creator, records,
    appInfo: infoBlock(appInfoOff, sortInfoOff),
    sortInfo: infoBlock(sortInfoOff, appInfoOff),
  };
}

// Plan C stage 2: launchApp() is split into device registration
// (databases that exist on the device regardless of which app
// runs) and app-session start (code placement, registers, the
// running app's own database). CPU and PalmOS are still recreated
// per app switch; the split is preparation for a persistent
// PalmOS, where device registration happens once and only the
// session start repeats. Registration is idempotent: registering
// the same installed/System databases again returns the existing
// records (same LocalID, order, openCount), so calling
// registerDeviceDatabases() twice is a no-op the second time.
function registerDeviceDatabases(palm, opts = {}, warnings = []) {
  if (opts.installedApps) { // "installed" apps a launcher app can enumerate
    // (DmGetNextDatabaseByTypeCreator / DmDatabaseInfo) and launch
    // (SysAppLaunch / SysUIAppSwitch -> palm.launchRequest). Registered
    // before the System chain and the app itself: enumeration follows
    // this order, resource lookup stays newest-first (app, then System).
    // Entries also present (by identity) in opts.embeddedApps are the
    // host page's built-in apps: they register as "builtin" and cannot
    // be deleted from inside the device (see PalmOS._registerDb).
    const embedded = opts.embeddedApps || [];
    const parsedInstalled = [];
    for (const b of opts.installedApps) {
      // One unreadable installed file must not take the whole device
      // down with it: before this isolation, a single file that made
      // parseDbImage / registration throw aborted launchApp itself,
      // so the Launcher never booted and NO app -- bundled ones
      // included -- could start. Skip the bad file, keep the rest,
      // and surface the failure in the error log instead of silence.
      try {
        const parsed = parseDbImage(b);
        parsedInstalled.push(parsed);
        palm.registerInstalledDb(parsed, embedded.indexOf(b) >= 0);
      } catch (e) {
        const msg = parmT('os.loader.registerFailed', { detail: e && e.message ? e.message : e });
        warnings.push(msg);
        if (palm.logError) palm.logError('os', msg);
      }
    }
    // Installed-registry sync (plan C stage 4): a managed record
    // whose file left the host's installed list is removed, so a
    // persistent PalmOS converges to the recreate path's
    // registry. Open/protected/running databases defer.
    if (typeof palm.syncInstalledDatabases === 'function')
      palm.syncInstalledDatabases(parsedInstalled);
  }
  if (opts.systemBytes) { // System resource chain (shared OS dialogs/alerts)
    const sysPrc = parsePrc(opts.systemBytes);
    palm.systemResources = sysPrc;
    palm.registerSystemDb(sysPrc); // BEFORE the app DB: newest-first Dm search keeps app priority
  }
  // §4-96 (ToDo 23): the host page hands over the list of resources
  // not included in System.prc (REMOVED_SYS_RES, plus any ?dropSysRes=
  // additions); lookups for those are logged and FrmAlert shows a
  // placeholder for them (see PalmOS._noteRemovedRes).
  palm.removedSysRes = opts.removedSysRes || {};
  return warnings;
}

// Start one app session on an already-registered device: place
// code, reset registers/stack, open the app's own database, and
// materialize the launch parameter block. prc is the parsed app
// image (launchApp validates it before device registration, so a
// bad app file fails before anything is registered).
function beginAppSession(cpu, palm, prc, opts = {}, warnings = []) {
  // Place code resources (code 1 at APP_BASE, segment n>=2 at
  // APP_SEG_BASE + (n-2)*0x10000). Each copy is capped at its
  // 64 KiB slot (and at the framebuffer) so an oversized or
  // far-out segment cannot spill over the next slot or into
  // other RAM regions (ToDo 207); the runtime loads segments
  // past code 1 through DmGetResource copies anyway.
  for (const r of prc.resources) {
    if (r.type !== 'code' || r.id === 0) continue;
    const base = segmentBase(r.id);
    if (base >= APP_CODE_END) continue;
    const data = prc.data(r);
    const n = Math.min(data.length, APP_SEG_SIZE, APP_CODE_END - base); // ToDo 387
    for (let i = 0; i < n; i++) cpu.w8(base + i, data[i]);
  }
  // A 'data' 0 resource marks a real toolchain app (CodeWarrior / gcc):
  // its code 1 begins with startup code that calls SysAppStartup, which
  // builds the A5 world from 'code' 0 + 'data' 0. Such apps take NO
  // PilotMain frame from the loader; the launch context is handed to
  // SysAppStartup through the PalmOS object instead. Self-authored PRCs
  // (no 'data' resource) put PilotMain at offset 0 and get the frame.
  const dataRes = prc.find('data', 0);
  const isRealApp = !!dataRes;

  // Exit sentinel: when the app's entry code RTS's here, the A-line word
  // 0xAFFF tells the PalmOS layer the app has exited (D0 = return value).
  cpu.w16(EXIT_ADDR, EXIT_WORD);

  // Fresh register state.
  cpu.d.fill(0); cpu.a.fill(0);
  cpu.halted = false; cpu.error = null;
  cpu.sr = 0x2700;
  let sp = APP_STACK_TOP;
  const push16 = (v) => { sp -= 2; cpu.w16(sp, v); };
  const push32 = (v) => { sp -= 4; cpu.w32(sp, v); };
  // Launch flags for a normal UI launch, per the SDK (SystemMgr.h):
  // sysAppLaunchFlagNewStack (0x0002) | sysAppLaunchFlagNewGlobals
  // (0x0004) | sysAppLaunchFlagUIApp (0x0008). Real startup code checks
  // the NewGlobals bit to decide whether to build a fresh A5 world.
  const launchFlags = opts.launchFlags !== undefined ? opts.launchFlags : 0x000E;
  const launchRequest = opts.launchRequest || null;
  const launchCmd = opts.cmd !== undefined ? opts.cmd :
    (launchRequest ? launchRequest.cmd || 0 : 0);
  if (isRealApp) {
    palm.launchCmd = launchCmd;
    palm.launchCmdPBP = opts.cmdPBP || 0;
    palm.launchFlags = launchFlags;
    palm.stackTop = APP_STACK_TOP;
    cpu.a[5] = 0; // SysAppStartup installs the real A5
    push32(EXIT_ADDR);
  } else {
    cpu.a[5] = 0;
    push16(launchFlags);
    push32(opts.cmdPBP || 0);
    push16(launchCmd);
    push32(EXIT_ADDR);
  }
  cpu.a[7] = sp;
  cpu.pc = APP_BASE;
  palm.resources = prc; // FrmInitForm resolves 'tFRM' resources through this
  if (typeof palm.beginAppSession === 'function') palm.beginAppSession(prc);
  palm.registerResourceDb(prc); // DmGetResource reaches this app's resources
  if (launchRequest && !opts.cmdPBP &&
      typeof palm.materializeLaunchCmdPBP === 'function') {
    // The captured cmdPBP bytes are materialized only now, after
    // imported/installed/app databases exist in this instance, so
    // PalmOS can remap a GoToParams dbID by database identity.
    const cmdPBP = palm.materializeLaunchCmdPBP(launchRequest);
    if (isRealApp) palm.launchCmdPBP = cmdPBP;
    else cpu.w32(sp + 6, cmdPBP); // PilotMain frame: ret, cmd, cmdPBP, flags
  }
  palm.install();
  return { prc, entry: APP_BASE, stackTop: APP_STACK_TOP, warnings };
}

function launchApp(cpu, palm, bytes, opts = {}) {
  const prc = parsePrc(bytes);
  const code1 = prc.find('code', 1);
  if (!code1) throw new Error(parmT('os.loader.noCodeResource'));
  const warnings = [];
  if (prc.type !== 'appl' && prc.type !== 'panl') warnings.push(parmT('os.loader.wrongType', { type: prc.type })); // 'panl' preference panels launch the same way (§4-203)
  if (prc.find('rloc')) warnings.push('rloc resource present: relocations are not applied in phase 2');
  registerDeviceDatabases(palm, opts, warnings);
  return beginAppSession(cpu, palm, prc, opts, warnings);
}

if (typeof module !== 'undefined' && module.exports) module.exports = { parsePrc, parseDbImage, parseDbHeader, launchApp, registerDeviceDatabases, beginAppSession, APP_BASE, APP_STACK_TOP, EXIT_ADDR };
