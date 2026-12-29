'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
/*
 * Page-level pin test for the storage export (ToDo 72, user
 * request 2026-12-02): the ⋯ menu gains "ストレージをExport" --
 * the diagnostic companion to the §4-119 wipe. When a device's
 * storage breaks, the wipe recovers the device but destroys the
 * evidence; the export writes the raw saved state into one JSON
 * file the user can send for diagnosis.
 *
 * Design under test (see template.html):
 *   - PAGE-ONLY like the wipe: it reads localStorage and
 *     IndexedDB directly, never looks at the emulator's state and
 *     never parses a saved value, so it works when the saved JSON
 *     is unparseable garbage.
 *   - The payload holds every localStorage value under the
 *     "parmos." prefix (raw string, byte-for-byte; unrelated keys
 *     are not Parm's and stay out), every IndexedDB backup slot
 *     (§4-72, records passed through raw), and metadata
 *     (exportedAt ISO timestamp, navigator.userAgent). The
 *     filename carries the local date/time:
 *     parmos-storage-export-YYYYMMDD-HHmmss.json.
 *   - Each source is collected under its own guard: a failing
 *     source lands in the file as an {error: ...} note instead of
 *     stopping the export.
 *   - Read-only: no confirmation step, no reload, and neither the
 *     saved storage nor the emulator state changes.
 *   - Delivery (phase 1c, after the user's 2026-12-02 phone
 *     reports: Web Share was unavailable in the Android in-app
 *     browser, and the Blob download of plain JSON was only
 *     PREVIEWED -- no file was saved -- because the browser can
 *     render JSON; the copy panel was also unreachable in that
 *     failure mode because it only appeared when the download
 *     threw):
 *       * The payload is wrapped in a one-entry ZIP (the JSON is
 *         the single entry; CompressionStream('deflate-raw')
 *         when available, a stored entry otherwise; the ZIP
 *         container and CRC32 are assembled in-page, no library).
 *         A ZIP is not renderable, so the browser treats it as a
 *         download, and it is smaller. The outer name is the
 *         JSON name + ".zip", MIME application/zip.
 *       1. Web Share API with the ZIP as a File, when
 *          navigator.canShare({files}) accepts it. A user cancel
 *          (AbortError) is a quiet status line, not a failure and
 *          not a fallback trigger.
 *       2. The classic Blob + a[download] download of the ZIP.
 *       3. An in-page copy panel showing the UNCOMPRESSED JSON
 *          split into parts of at most 256 KB (UTF-8) each, with
 *          part number n/m, prev/next navigation and a per-part
 *          copy button. Every part starts with a
 *          "// parmos-storage-export PART n/m OF <filename>"
 *          header line (stripped at reassembly) so the parts can
 *          be sent one by one and rejoined in order.
 *       * (ToDo 94, 2026-12-05: the extra menu items that
 *         opened that panel directly -- "Exportをコピー用に表示"
 *         with a localStorage-only payload, "調査用Exportを表示"
 *         with a scoped payload, and "Exportを小分けで表示
 *         （本体のみ）" with the local payload split at 16,000
 *         bytes -- were deleted once the download route was
 *         confirmed working on PC, and this item was renamed
 *         "ストレージをExport（PCのみ）". The panel remains as
 *         route 3 above; the scenarios for the deleted items
 *         (L, G, H, H2, P) were removed with them.)
 *   - Download-route honesty (fix after the user's 2026-12-02
 *     report that the ZIP download never started in Edge or in
 *     the in-app WebView): the object URL must NOT be revoked
 *     synchronously right after a.click() -- the browser may not
 *     have started the download yet, and revoking first can kill
 *     it outright -- so revocation is deferred to a 60 s timer.
 *     And because the page cannot observe whether a download
 *     actually began, the status line says the download was
 *     STARTED, instead of claiming the export completed. (It
 *     also pointed at the copy-panel menu item as the fallback
 *     until ToDo 94 deleted that item.)
 *   - Second ZIP-route fix (the user's 2026-12-02 follow-up:
 *     even with the revoke deferred, Export still did NOTHING
 *     in Edge or in the WebView, while every route that skips
 *     the ZIP -- plain-JSON preview, copy panel -- worked on
 *     the phone): the payload's UTF-8 conversion no longer
 *     uses the hand loop, which walks a ~19 MB string one code
 *     unit at a time into a plain JS array and can stall or
 *     exhaust a phone tab before any status or delivery
 *     happens. prepareExportZip encodes through the native
 *     TextEncoder when one exists and falls back to the hand
 *     loop only without it. And both export entry points set
 *     an "Exportを作成しています…" status FIRST, so a slow
 *     collection or ZIP build never looks like a dead menu
 *     item again.
 *
 * Harness mirrors storage-wipe-page-test (built index.html in a
 * vm with a DOM stub, Map-backed localStorage, in-memory fake
 * IndexedDB) plus the delivery plumbing: a Blob stub capturing
 * the file body (or throwing, for the panel route), a File stub,
 * a URL stub, a configurable navigator stub (share / canShare /
 * clipboard), Node's CompressionStream (omitted for the stored
 * fallback scenario) and anchor capture on document.createElement.
 * Delivered ZIPs are verified with zlib: structure, CRC32 and an
 * inflate whose bytes must be the collected JSON.
 */
const fs = require('fs');
const vm = require('vm');
const zlib = require('zlib');
const BASE = __dirname + '/../';
const html = fs.readFileSync(BASE + 'index.html', 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};

// ---------- DOM / browser stubs (mirrors storage-wipe-page-test) ----------
class El {
  constructor(tag, id) {
    this.tagName = (tag || 'div').toUpperCase();
    this.id = id || '';
    this.children = [];
    this.listeners = {};
    this.style = {};
    this.textContent = '';
    this.className = '';
    this.value = '';
    this.files = null;
    this.disabled = false;
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c) => { classes.has(c) ? classes.delete(c) : classes.add(c); },
      contains: (c) => classes.has(c),
    };
  }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  removeEventListener() {}
  fire(t, ev) { ev = ev || {}; ev.preventDefault = ev.preventDefault || (() => {}); const origStop = ev.stopPropagation; ev.stopPropagation = () => { ev._stopped = true; if (origStop) origStop(); }; ev.target = this; (this.listeners[t] || []).slice().forEach(fn => fn(ev)); return ev; }
  click() { this.clickCount = (this.clickCount || 0) + 1; return this.fire('click'); }
  appendChild(c) { this.children.push(c); return c; }
  removeChild(c) { this.children = this.children.filter(x => x !== c); return c; }
  focus() {}
  select() { this.selectCount = (this.selectCount || 0) + 1; }
  set innerHTML(v) { if (v === '') this.children = []; this._html = v; }
  get innerHTML() { return this._html || ''; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 160, height: 160 }; }
  setPointerCapture() {}
  getContext() {
    if (!this._ctx) {
      const self = this;
      this._ctx = {
        createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: (img) => { self._lastImage = img; },
      };
    }
    return this._ctx;
  }
}

// ---------- in-memory fake IndexedDB (mirrors storage-wipe-page-test) ----------
function makeFakeIdb() {
  const stores = new Map();
  const newReq = () => ({ result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null });
  const complete = (r, value) => { Promise.resolve().then(() => { r.result = value; if (r.onsuccess) r.onsuccess(); }); };
  const db = {
    objectStoreNames: { contains: (n) => stores.has(n) },
    createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); },
    transaction: (name) => ({
      objectStore: (n) => ({
        getAll: () => { const r = newReq(); complete(r, [...stores.get(n).values()]); return r; },
        get: (key) => { const r = newReq(); complete(r, stores.get(n).get(key)); return r; },
        put: (rec) => { const r = newReq(); const k = rec.slot !== undefined ? rec.slot : rec.id; stores.get(n).set(k, rec); complete(r, k); return r; },
        delete: (key) => { const r = newReq(); stores.get(n).delete(key); complete(r, undefined); return r; },
      }),
    }),
  };
  return {
    open: () => {
      const r = newReq();
      Promise.resolve().then(() => {
        r.result = db;
        if ((!stores.has('slots') || !stores.has('apps')) && r.onupgradeneeded) r.onupgradeneeded();
        if (r.onsuccess) r.onsuccess();
      });
      return r;
    },
    _stores: stores,
  };
}
function makeFailingIdb() {
  return {
    open: () => {
      const r = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      Promise.resolve().then(() => { r.error = new Error('IDB unavailable (test)'); if (r.onerror) r.onerror(); });
      return r;
    },
    _stores: new Map(),
  };
}

class FakeBlob {
  constructor(parts, opts) { this.parts = parts; this.type = (opts && opts.type) || ''; }
}
class ThrowingBlob {
  constructor() { throw new Error('Blob unavailable (test)'); }
}
class FakeFile {
  constructor(parts, name, opts) { this.parts = parts; this.name = name; this.type = (opts && opts.type) || ''; }
}

function makePage(storage, idb, opts) {
  opts = opts || {};
  const byId = {};
  const mk = (tag, id, cls) => { const e = new El(tag, id); if (cls) cls.split(' ').forEach(c => e.classList.add(c)); byId[id] = e; return e; };
  const revokes = [];
  const timers = [];
  const canvas = mk('canvas', 'lcd');
  mk('button', 'btn-home'); mk('button', 'btn-menu'); mk('button', 'btn-more');
  mk('div', 'more-menu', 'dropdown');
  mk('button', 'mi-reset'); mk('button', 'mi-panel'); mk('button', 'mi-evt60'); mk('button', 'mi-depth'); mk('button', 'mi-install');
  mk('button', 'mi-wipe-pim'); mk('button', 'mi-backup'); mk('button', 'mi-wipe'); mk('button', 'mi-export');
  mk('div', 'export-panel'); mk('span', 'export-part-label'); mk('textarea', 'export-text');
  mk('button', 'export-prev'); mk('button', 'export-next'); mk('button', 'export-copy'); mk('button', 'export-close');
  mk('p', 'export-copy-msg');
  mk('button', 'err-badge', 'err-badge');
  mk('button', 'pim-date'); mk('button', 'pim-addr'); mk('button', 'pim-todo'); mk('button', 'pim-memo');
  mk('button', 'rocker-up'); mk('button', 'rocker-down');
  const kb = mk('div', 'kb');
  const toggleables = [mk('p', '', 'sub toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable'), mk('div', 'panel note toggleable'), mk('div', 'backup-panel', 'panel toggleable')];
  mk('div', 'backup-slots'); mk('p', 'backup-msg');
  mk('button', 'btn-run'); mk('button', 'btn-step');
  const selSpeed = mk('select', 'sel-speed'); selSpeed.value = '400000';
  mk('pre', 'regs'); mk('pre', 'app-status');
  mk('button', 'btn-clear-errlog'); mk('pre', 'err-log');
  const prcFile = mk('input', 'prc-file');
  // Record every status-line assignment: the "creating…"
  // feedback is overwritten by the delivery routes, so the
  // local-panel route can only pin it through the history.
  const statusHistory = [];
  const appStatusEl = byId['app-status'];
  let statusNow = appStatusEl.textContent;
  Object.defineProperty(appStatusEl, 'textContent', {
    configurable: true,
    get: () => statusNow,
    set: (v) => { statusNow = String(v); statusHistory.push(statusNow); },
  });
  // Counting TextEncoder stub (opt-in): records every string
  // handed to encode() and returns the real encoding, so a
  // scenario can prove the ZIP path encoded the payload
  // natively instead of falling into the hand loop.
  const textEncoderCalls = [];
  class CountingTextEncoder {
    encode(text) { textEncoderCalls.push(String(text)); return new TextEncoder().encode(text); }
  }
  const anchors = [];
  const downloads = [];
  const body = new El('body');
  const intervals = [];
  let rafCb = null;
  const docListeners = {};
  const documentStub = {
    visibilityState: 'visible',
    body,
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => { const e = new El(tag); if (tag === 'a') anchors.push(e); return e; },
    querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : [],
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
  };
  const confirmCalls = [];
  let reloadCount = 0;
  const navStub = Object.assign({ userAgent: 'storage-export-test-agent/1.0' }, opts.navigator || {});
  const sandbox = {
    // Synthetic performance clock: without one, cpu.run ignores the
    // page's 25 ms frame budget and every pump() runs the full
    // 400,000-step ceiling. Advancing 1 ms per now() call runs a
    // deterministic 25 blocks x 512 steps per frame (the budget path
    // a real browser takes); assertions are unchanged.
    console, performance: (() => { let t = 0; return { now: () => (t += 1) }; })(), atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
    document: documentStub,
    localStorage: storage,
    indexedDB: idb,
    navigator: navStub,
    Blob: opts.blobThrows ? ThrowingBlob : FakeBlob,
    File: FakeFile,
    CompressionStream: opts.noCompression ? undefined : CompressionStream,
    URL: {
      createObjectURL: (blob) => { const u = 'blob:stub-' + downloads.length; downloads.push({ blob, url: u }); return u; },
      revokeObjectURL: (u) => { revokes.push(u); },
    },
    confirm: (msg) => { confirmCalls.push(String(msg)); return true; },
    location: { reload: () => { reloadCount++; } },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {},
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    requestAnimationFrame: (fn) => { rafCb = fn; },
    addEventListener: () => {},
  };
  if (opts.textEncoder) sandbox.TextEncoder = CountingTextEncoder;
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(scripts.join('\n'), sandbox, { filename: 'index.html' });
  const pump = (n) => { for (let i = 0; i < n; i++) { const cb = rafCb; rafCb = null; if (!cb) break; cb(); } };
  const fireDocClick = () => { (docListeners['click'] || []).slice().forEach(fn => fn({ preventDefault: () => {}, stopPropagation: () => {} })); };
  return { byId, canvas, kb, pump, fireDocClick, prcFile, confirmCalls, anchors, downloads, revokes, timers, statusHistory, textEncoderCalls, reloads: () => reloadCount };
}

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    key: (i) => { const ks = [...map.keys()]; return i < ks.length ? ks[i] : null; },
    get length() { return map.size; },
    _map: map,
  };
}

// Microtask + macrotask rounds: the ZIP route runs the payload
// through CompressionStream, whose web-stream machinery settles
// over macrotasks, not just promise ticks.
const flush = async () => { for (let i = 0; i < 40; i++) { await Promise.resolve(); await new Promise(r => setTimeout(r, 0)); } };
const clickReal = (page, btn) => { const ev = btn.click(); if (!ev._stopped) page.fireDocClick(); };
const status = (page) => page.byId['app-status'].textContent;
const snapshotOf = (storage) => JSON.stringify([...storage._map.entries()].sort());

// ---------- delivered-ZIP verification (zlib) ----------
function blobBytes(blob) {
  const chunks = [];
  for (const part of blob.parts) {
    if (typeof part === 'string') chunks.push(Buffer.from(part, 'utf8'));
    else if (part instanceof Uint8Array) chunks.push(Buffer.from(part.buffer, part.byteOffset, part.byteLength));
    else if (Array.isArray(part)) chunks.push(Buffer.from(part));
    else throw new Error('unexpected blob part type');
  }
  return Buffer.concat(chunks);
}
function unzipSingle(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 30 || buf.readUInt32LE(0) !== 0x04034b50) return null;
  const method = buf.readUInt16LE(8);
  const crc = buf.readUInt32LE(14);
  const csize = buf.readUInt32LE(18);
  const usize = buf.readUInt32LE(22);
  const nlen = buf.readUInt16LE(26);
  const elen = buf.readUInt16LE(28);
  const name = buf.toString('utf8', 30, 30 + nlen);
  const dataStart = 30 + nlen + elen;
  let data = null;
  try {
    if (method === 8) data = zlib.inflateRawSync(buf.subarray(dataStart, dataStart + csize));
    else if (method === 0) data = Buffer.from(buf.subarray(dataStart, dataStart + csize));
  } catch (e) { return null; }
  if (!data || data.length !== usize) return null;
  const cdStart = dataStart + csize;
  const cdOk = cdStart + 46 <= buf.length && buf.readUInt32LE(cdStart) === 0x02014b50;
  const eocdAt = buf.length - 22;
  const eocdOk = eocdAt >= cdStart && buf.readUInt32LE(eocdAt) === 0x06054b50 &&
    buf.readUInt16LE(eocdAt + 8) === 1 && buf.readUInt16LE(eocdAt + 10) === 1 &&
    buf.readUInt32LE(eocdAt + 12) === eocdAt - cdStart && buf.readUInt32LE(eocdAt + 16) === cdStart;
  const crcOk = (zlib.crc32(data) >>> 0) === crc;
  return { name, method, data, crcOk, cdOk, eocdOk };
}

// The content checks shared by every delivery route: whichever
// way the payload leaves the page, its bytes must be the same.
function checkPayload(exp, tag) {
  check(tag + ': metadata carries an ISO exportedAt and the user agent',
    typeof exp.exportedAt === 'string' && !isNaN(Date.parse(exp.exportedAt)) &&
    exp.userAgent === 'storage-export-test-agent/1.0', exp.exportedAt + ' / ' + exp.userAgent);
  const ls = exp.localStorage || {};
  check(tag + ': corrupt dbs value is exported raw, byte-for-byte', ls['parmos.dbs.v1'] === '## not json at all ##');
  check(tag + ': corrupt apps value is exported raw, byte-for-byte', ls['parmos.apps.v1'] === '{{{broken');
  check(tag + ': every seeded parmos.* key is present',
    ['parmos.dbs.v1', 'parmos.apps.v1', 'parmos.errlog.v1', 'parmos.evt60.v1', 'parmos.depth.v1', 'parmos.sysprefs.v1']
      .every(k => Object.prototype.hasOwnProperty.call(ls, k)),
    Object.keys(ls).join(','));
  check(tag + ': unrelated keys are not exported', !('unrelated.key' in ls));
  check(tag + ': installed-apps section is present (IndexedDB home since ToDo 222)',
    !!exp.userApps && exp.userApps.v === 1 && Array.isArray(exp.userApps.apps),
    JSON.stringify(exp.userApps).slice(0, 80));
  const slots = Array.isArray(exp.backupSlots) ? exp.backupSlots : [];
  const slot2 = slots.find(r => r && r.slot === 2);
  check(tag + ': backup slot 2 is exported with its raw payload',
    !!slot2 && slot2.savedAt === 1796000000000 && slot2.dbs === 'RAW-DBS-##corrupt##' &&
    slot2.apps === 'RAW-APPS-{{broken' && slot2.evt60 === '1',
    slot2 && JSON.stringify(slot2).slice(0, 120));
}

// Verify a delivered ZIP end to end: container structure, CRC,
// and an inflate whose bytes are exactly the collected JSON.
function checkZipPayload(blob, tag, expectMethod) {
  const z = unzipSingle(blobBytes(blob));
  check(tag + ': payload is a well-formed one-entry ZIP (local header, central directory, EOCD, CRC32)',
    !!z && z.crcOk && z.cdOk && z.eocdOk, z ? 'method=' + z.method : 'not a zip');
  if (!z) return null;
  if (expectMethod !== undefined) {
    check(tag + ': ZIP entry uses the expected compression method', z.method === expectMethod, 'method=' + z.method);
  }
  check(tag + ': the ZIP entry is the dated .json filename',
    /^parmos-storage-export-\d{8}-\d{6}\.json$/.test(z.name), z.name);
  const text = z.data.toString('utf8');
  let exp = null;
  try { exp = JSON.parse(text); } catch (e) {}
  check(tag + ': the unzipped payload is valid JSON', !!exp);
  if (exp) {
    checkPayload(exp, tag);
    check(tag + ': the unzipped JSON is byte-exact (canonical round-trip)',
      JSON.stringify(exp, null, 2) === text);
  }
  return z;
}

function seedCorruptStorage() {
  const storage = makeStorage();
  storage.setItem('parmos.dbs.v1', '## not json at all ##');
  storage.setItem('parmos.apps.v1', '{{{broken');
  storage.setItem('parmos.errlog.v1', 'junk-log');
  storage.setItem('parmos.evt60.v1', '0');
  storage.setItem('parmos.depth.v1', '1');
  storage.setItem('parmos.sysprefs.v1', 'junk-prefs');
  storage.setItem('unrelated.key', 'keep-me-out');
  const idb = makeFakeIdb();
  const slotMap = new Map();
  slotMap.set(2, { slot: 2, savedAt: 1796000000000, dbs: 'RAW-DBS-##corrupt##', apps: 'RAW-APPS-{{broken', evt60: '1' });
  idb._stores.set('slots', slotMap);
  return { storage, idb };
}

(async () => {
  check('built page has the storage-export menu item (renamed in ToDo 94)',
    html.includes('id="mi-export"') && html.includes('ストレージをExport（PCのみ）'));
  check('built page no longer has the split/copy display items (ToDo 94)',
    !html.includes('id="mi-export-copy"') && !html.includes('id="mi-export-scoped"') && !html.includes('id="mi-export-small"') &&
    !html.includes('runScopedExportPanel') && !html.includes('runStorageExportSmallPanel') &&
    !html.includes('buildLocalExportPayload') && !html.includes('parmos-scoped-export'));
  check('built page wraps the export payload in a ZIP',
    html.includes('application/zip') && html.includes('deflate-raw'));
  check('built page has the chunked copy panel',
    html.includes('id="export-panel"') && html.includes('id="export-text"') &&
    html.includes('id="export-copy"') && html.includes('id="export-prev"') && html.includes('id="export-next"'));
  check('built page does not claim a completed download in the status line',
    !html.includes('ストレージをExportしました（ダウンロード）'));
  check('built page words the download status as started',
    html.includes('host.export.downloadStarted'));
  check('built page encodes the ZIP payload with the native TextEncoder',
    html.includes('new TextEncoder().encode(text)') && html.includes('exportEncodeUtf8'));
  check('built page announces the export is being created',
    html.includes('host.export.creating'));

  // ---------- scenario A: no share API -> ZIP download ----------
  {
    const { storage, idb } = seedCorruptStorage();
    const pageA = makePage(storage, idb);
    pageA.pump(40);
    check('A: page boots to the Launcher despite corrupt storage',
      status(pageA).startsWith('アプリ: Launcher'), status(pageA).split('\n')[0]);
    const beforeA = snapshotOf(storage);

    clickReal(pageA, pageA.byId['mi-export']);
    await flush();
    check('A: exactly one download was triggered', pageA.downloads.length === 1, pageA.downloads.length + ' downloads');
    const anchorA = pageA.anchors[pageA.anchors.length - 1];
    check('A: the download anchor was clicked once with a dated .json.zip filename',
      !!anchorA && anchorA.clickCount === 1 && /^parmos-storage-export-\d{8}-\d{6}\.json\.zip$/.test(anchorA.download || ''),
      anchorA && anchorA.download);
    check('A: the download blob is a ZIP',
      pageA.downloads.length === 1 && pageA.downloads[0].blob.type === 'application/zip',
      pageA.downloads.length === 1 && pageA.downloads[0].blob.type);
    if (pageA.downloads.length === 1) checkZipPayload(pageA.downloads[0].blob, 'A', 8);
    check('A: a status line names the exported .zip file',
      status(pageA).includes((anchorA && anchorA.download) || ' '),
      status(pageA).split('\n')[0]);
    check('A: the download status says the download started, not that it completed',
      status(pageA).includes('ダウンロードを開始しました') && !status(pageA).includes('Exportしました（ダウンロード）'),
      status(pageA).split('\n')[0]);
    check('A: the object URL is NOT revoked synchronously after the click',
      pageA.revokes.length === 0, pageA.revokes.length + ' revocations');
    check('A: revoking the object URL is deferred to a long timer',
      pageA.timers.some(t => typeof t.ms === 'number' && t.ms >= 30000),
      'timers(ms): ' + pageA.timers.map(t => t.ms).join(','));
    check('A: export is read-only — storage is byte-identical afterwards', snapshotOf(storage) === beforeA);
    check('A: export caused no reload and no confirm()', pageA.reloads() === 0 && pageA.confirmCalls.length === 0);
    pageA.pump(30);
    check('A: the emulator is untouched and still on the Launcher',
      status(pageA).startsWith('アプリ: Launcher'), status(pageA).split('\n')[0]);
    // The deferred revoke fires only when its timer runs.
    pageA.timers.forEach(t => { try { t.fn(); } catch (e) {} });
    check('A: the deferred timer revokes exactly the download URL, once',
      pageA.revokes.length === 1 && pageA.downloads.length === 1 && pageA.revokes[0] === pageA.downloads[0].url,
      pageA.revokes.join(','));
  }

  // ---------- scenario T: TextEncoder present -> native encode + instant status ----------
  {
    const { storage, idb } = seedCorruptStorage();
    const pageT = makePage(storage, idb, { textEncoder: true });
    pageT.pump(40);
    clickReal(pageT, pageT.byId['mi-export']);
    // No flush yet: collection hands off to IndexedDB and the
    // ZIP build is async, but the status must ALREADY say the
    // export is being created -- never a dead-looking menu.
    check('T: the status announces the export is being created, immediately on click',
      status(pageT).includes('Exportを作成しています'), status(pageT).split('\n')[0]);
    await flush();
    check('T: exactly one download was triggered', pageT.downloads.length === 1, pageT.downloads.length + ' downloads');
    let zT = null;
    if (pageT.downloads.length === 1) zT = checkZipPayload(pageT.downloads[0].blob, 'T', 8);
    check('T: the ZIP path encoded through TextEncoder', pageT.textEncoderCalls.length >= 1,
      pageT.textEncoderCalls.length + ' encode calls');
    check('T: TextEncoder received the exact payload text (the hand loop was not used for it)',
      !!zT && pageT.textEncoderCalls.some(t => t === zT.data.toString('utf8')),
      pageT.textEncoderCalls.map(t => t.length).join(',') + ' chars vs payload ' + (zT ? zT.data.length : -1) + ' bytes');
    check('T: the delivery status replaced the creating notice',
      status(pageT).includes('ダウンロードを開始しました'), status(pageT).split('\n')[0]);
  }

  // ---------- scenario S: share API available -> share wins (ZIP) ----------
  {
    const { storage, idb } = seedCorruptStorage();
    const shareCalls = [];
    const nav = {
      canShare: (d) => !!(d && Array.isArray(d.files) && d.files.length === 1),
      share: (d) => { shareCalls.push(d); return Promise.resolve(); },
    };
    const pageS = makePage(storage, idb, { navigator: nav });
    pageS.pump(40);
    const beforeS = snapshotOf(storage);
    clickReal(pageS, pageS.byId['mi-export']);
    await flush();
    check('S: share was called exactly once', shareCalls.length === 1, shareCalls.length + ' calls');
    const fileS = shareCalls.length && shareCalls[0].files && shareCalls[0].files[0];
    check('S: share received one File with a dated .json.zip name',
      !!fileS && /^parmos-storage-export-\d{8}-\d{6}\.json\.zip$/.test(fileS.name || ''), fileS && fileS.name);
    check('S: the shared file is a ZIP',
      !!fileS && fileS.type === 'application/zip', fileS && fileS.type);
    if (fileS) checkZipPayload(fileS, 'S', 8);
    check('S: the download route was NOT used', pageS.downloads.length === 0, pageS.downloads.length + ' downloads');
    check('S: the copy panel stayed hidden', pageS.byId['export-panel'].style.display === 'none' || !pageS.byId['export-text'].value);
    check('S: status says the share sheet was opened',
      status(pageS).includes('共有') && status(pageS).includes(fileS ? fileS.name : ' '),
      status(pageS).split('\n')[0]);
    check('S: export is read-only — storage is byte-identical afterwards', snapshotOf(storage) === beforeS);
    check('S: export caused no reload', pageS.reloads() === 0);
  }

  // ---------- scenario S2: user cancels the share sheet ----------
  {
    const { storage, idb } = seedCorruptStorage();
    const abort = new Error('The user aborted a request');
    abort.name = 'AbortError';
    const nav = {
      canShare: () => true,
      share: () => Promise.reject(abort),
    };
    const pageS2 = makePage(storage, idb, { navigator: nav });
    pageS2.pump(40);
    clickReal(pageS2, pageS2.byId['mi-export']);
    await flush();
    check('S2: a cancelled share does NOT fall back to download', pageS2.downloads.length === 0, pageS2.downloads.length + ' downloads');
    check('S2: a cancelled share does NOT show the copy panel', !pageS2.byId['export-text'].value);
    check('S2: a cancelled share is a quiet cancel status, not a failure',
      status(pageS2).includes('キャンセル') && !status(pageS2).includes('失敗'),
      status(pageS2).split('\n')[0]);
  }

  // ---------- scenario S3: share fails otherwise -> ZIP download ----------
  {
    const { storage, idb } = seedCorruptStorage();
    const nav = {
      canShare: () => true,
      share: () => Promise.reject(new Error('share blew up (test)')),
    };
    const pageS3 = makePage(storage, idb, { navigator: nav });
    pageS3.pump(40);
    clickReal(pageS3, pageS3.byId['mi-export']);
    await flush();
    check('S3: a failed share falls back to exactly one download', pageS3.downloads.length === 1, pageS3.downloads.length + ' downloads');
    if (pageS3.downloads.length === 1) checkZipPayload(pageS3.downloads[0].blob, 'S3', 8);
    check('S3: status says it downloaded',
      status(pageS3).includes('ダウンロード'), status(pageS3).split('\n')[0]);
    check('S3: status says the download started, not that it completed',
      status(pageS3).includes('ダウンロードを開始しました') && !status(pageS3).includes('Exportしました（ダウンロード）'),
      status(pageS3).split('\n')[0]);
  }

  // ---------- scenario Z0: no CompressionStream -> stored ZIP ----------
  {
    const { storage, idb } = seedCorruptStorage();
    const pageZ0 = makePage(storage, idb, { noCompression: true });
    pageZ0.pump(40);
    clickReal(pageZ0, pageZ0.byId['mi-export']);
    await flush();
    check('Z0: exactly one download was triggered without CompressionStream',
      pageZ0.downloads.length === 1, pageZ0.downloads.length + ' downloads');
    if (pageZ0.downloads.length === 1) checkZipPayload(pageZ0.downloads[0].blob, 'Z0', 0);
  }

  // ---------- scenario F: no share, Blob broken -> chunked panel ----------
  {
    const BIG = 'A'.repeat(600 * 1024);
    const storage = makeStorage();
    storage.setItem('parmos.dbs.v1', BIG);
    storage.setItem('parmos.apps.v1', '{{{broken');
    storage.setItem('unrelated.key', 'keep-me-out');
    const idb = makeFakeIdb();
    const slotMap = new Map();
    slotMap.set(2, { slot: 2, savedAt: 1796000000000, dbs: 'RAW-DBS-##corrupt##', apps: 'RAW-APPS-{{broken', evt60: '1' });
    idb._stores.set('slots', slotMap);
    const clipped = [];
    const nav = { clipboard: { writeText: (t) => { clipped.push(t); return Promise.resolve(); } } };
    const pageF = makePage(storage, idb, { navigator: nav, blobThrows: true });
    pageF.pump(40);
    const beforeF = snapshotOf(storage);
    clickReal(pageF, pageF.byId['mi-export']);
    await flush();
    check('F: no download happened (Blob is broken)', pageF.downloads.length === 0, pageF.downloads.length + ' downloads');
    check('F: status points at the part panel',
      status(pageF).includes('パート'), status(pageF).split('\n')[0]);
    const label0 = pageF.byId['export-part-label'].textContent;
    const lm = label0.match(/^パート 1 \/ (\d+)$/);
    check('F: the panel opens on part 1 of several', !!lm && Number(lm[1]) >= 3, label0);
    const total = lm ? Number(lm[1]) : 0;
    // Walk every part, checking the reassembly header on each.
    const bodies = [];
    let headersOk = true;
    for (let guard = 0; guard < 60; guard++) {
      const v = pageF.byId['export-text'].value;
      const nl = v.indexOf('\n');
      const head = nl >= 0 ? v.slice(0, nl) : '';
      const hm = head.match(/^\/\/ parmos-storage-export PART (\d+)\/(\d+) OF (parmos-storage-export-\d{8}-\d{6}\.json)$/);
      if (!hm || Number(hm[1]) !== bodies.length + 1 || Number(hm[2]) !== total) headersOk = false;
      bodies.push(nl >= 0 ? v.slice(nl + 1) : '');
      if (pageF.byId['export-next'].disabled) break;
      pageF.byId['export-next'].click();
    }
    check('F: every part carries its n/m + filename reassembly header', headersOk);
    check('F: navigation reached exactly the labelled number of parts', bodies.length === total, bodies.length + ' parts vs ' + total);
    let expF = null;
    try { expF = JSON.parse(bodies.join('')); } catch (e) {}
    check('F: the parts reassemble into valid JSON', !!expF);
    if (expF) {
      check('F: the big value survives the split byte-for-byte',
        expF.localStorage && expF.localStorage['parmos.dbs.v1'] === BIG,
        expF.localStorage && String(expF.localStorage['parmos.dbs.v1']).length);
      check('F: the small values and the slot survive the split',
        expF.localStorage['parmos.apps.v1'] === '{{{broken' &&
        Array.isArray(expF.backupSlots) && expF.backupSlots.some(r => r && r.slot === 2 && r.dbs === 'RAW-DBS-##corrupt##'));
    }
    // Copy the current (last) part.
    pageF.byId['export-copy'].click();
    await flush();
    check('F: the copy button copied the current part, header included',
      clipped.length === 1 && clipped[0] === pageF.byId['export-text'].value &&
      clipped[0].startsWith('// parmos-storage-export PART ' + total + '/' + total),
      clipped.length + ' copies');
    check('F: the copy result is reported',
      pageF.byId['export-copy-msg'].textContent.includes('コピーしました'),
      pageF.byId['export-copy-msg'].textContent);
    // Back one part.
    pageF.byId['export-prev'].click();
    check('F: prev navigation moves back one part',
      pageF.byId['export-part-label'].textContent === 'パート ' + (total - 1) + ' / ' + total,
      pageF.byId['export-part-label'].textContent);
    check('F: export is read-only — storage is byte-identical afterwards', snapshotOf(storage) === beforeF);
    check('F: export caused no reload and no confirm()', pageF.reloads() === 0 && pageF.confirmCalls.length === 0);
  }

  // ---------- scenario B: IndexedDB fails — the export still completes ----------
  const storageB = makeStorage();
  storageB.setItem('parmos.dbs.v1', '{"v":1,"dbs":[],"prefs":{}}');
  const pageB = makePage(storageB, makeFailingIdb());
  pageB.pump(40);
  clickReal(pageB, pageB.byId['mi-export']);
  await flush();
  check('B: a download still happens when IndexedDB fails', pageB.downloads.length === 1, pageB.downloads.length + ' downloads');
  let expB = null;
  if (pageB.downloads.length === 1) {
    const zB = unzipSingle(blobBytes(pageB.downloads[0].blob));
    try { expB = JSON.parse(zB.data.toString('utf8')); } catch (e) {}
  }
  check('B: the localStorage section survives intact',
    !!expB && expB.localStorage && expB.localStorage['parmos.dbs.v1'] === '{"v":1,"dbs":[],"prefs":{}}');
  check('B: the failed slot source is an error note, not a crash',
    !!expB && expB.backupSlots && typeof expB.backupSlots === 'object' && !Array.isArray(expB.backupSlots) &&
    typeof expB.backupSlots.error === 'string' && expB.backupSlots.error.includes('IDB unavailable'),
    expB && JSON.stringify(expB.backupSlots));

  // ---------- scenario C: empty storage ----------
  const storageC = makeStorage();
  const pageC = makePage(storageC, makeFakeIdb());
  pageC.pump(40);
  clickReal(pageC, pageC.byId['mi-export']);
  await flush();
  let expC = null;
  if (pageC.downloads.length === 1) {
    const zC = unzipSingle(blobBytes(pageC.downloads[0].blob));
    try { expC = JSON.parse(zC.data.toString('utf8')); } catch (e) {}
  }
  check('C: empty storage exports an empty key set and no slots',
    pageC.downloads.length === 1 && !!expC &&
    expC.localStorage && Object.keys(expC.localStorage).length === 0 &&
    Array.isArray(expC.backupSlots) && expC.backupSlots.length === 0);

  console.log(failures === 0 ? '\nALL PASS' : '\n' + failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('ERROR', e); process.exit(1); });
