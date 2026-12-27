'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/doc-ascii24.prc');
/*
 * ToDo 76, host-page half: install validation + load self-heal.
 *
 * The OS/loader validation is pinned in pdb-validation-test.js;
 * this test pins the two page-side layers on the built page (same
 * DOM-stub harness shape as doc-install-page-test):
 *
 *   A. A storage already poisoned with the specimen's parmos.apps.v1
 *      (a PNG screenshot saved as an "app", plus BigClock) HEALS at
 *      load: the bogus entry is excluded from the registry, the
 *      Launcher's icons render normally (no generic cell at all —
 *      Prefs has its own icon since ToDo 77), and BigClock launches.
 *      The stored
 *      list is not rewritten at load (the storage Export dumps it
 *      verbatim as evidence — pinned by storage-export-page-test),
 *      but the next registry save retires the entry for good, and a
 *      reload keeps the device healed.
 *   B. Installing the PNG through the real ⋯-menu install flow is
 *      rejected with a visible status, persists nothing, and the
 *      Launcher stays healthy.
 *   C. A legitimate .pdb (DOC fixture) still installs and persists.
 *   D. A normal .prc install still persists and auto-launches.
 */
const fs = require('fs');
const vm = require('vm');
const BASE = __dirname + '/../';
const html = fs.readFileSync(BASE + 'index.html', 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const EXPORT = require('./local-specimen').needLocal(
  'poisoned-storage specimen Export',
  require('./local-specimen').specimenExport(), 'PARMOS_SPECIMEN_EXPORT');
const expFile = JSON.parse(fs.readFileSync(EXPORT, 'utf8'));
const SPEC_APPS = expFile.localStorage['parmos.apps.v1'];
const SPEC_DBS = expFile.localStorage['parmos.dbs.v1'];
const specApps = JSON.parse(SPEC_APPS).apps;
const pngBytes = Buffer.from(specApps[0].b64, 'base64');
const bigBytes = Buffer.from(specApps[1].b64, 'base64');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

// ---------- DOM / browser stubs (mirrors todo76 investigation harness) ----------
class El {
  constructor(tag, id) {
    this.tagName = (tag || 'div').toUpperCase(); this.id = id || '';
    this.children = []; this.listeners = {}; this.style = {}; this.textContent = ''; this.className = ''; this.value = ''; this.files = null;
    const classes = new Set();
    this.classList = { add: (c) => classes.add(c), remove: (c) => classes.delete(c), toggle: (c) => { classes.has(c) ? classes.delete(c) : classes.add(c); }, contains: (c) => classes.has(c) };
  }
  addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
  removeEventListener() {}
  fire(t, ev) { ev = ev || {}; ev.preventDefault = ev.preventDefault || (() => {}); ev.stopPropagation = ev.stopPropagation || (() => {}); ev.target = this; (this.listeners[t] || []).slice().forEach(fn => fn(ev)); }
  click() { this.fire('click'); }
  appendChild(c) { this.children.push(c); return c; }
  set innerHTML(v) { if (v === '') this.children = []; this._html = v; }
  get innerHTML() { return this._html || ''; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 160, height: 160 }; }
  setPointerCapture() {}
  getContext() { if (!this._ctx) { const self = this; this._ctx = { createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), putImageData: (img) => { self._lastImage = img; } }; } return this._ctx; }
}
function makeIdb() {
  const stores = new Map();
  const newReq = () => ({ result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null });
  const complete = (r, value) => { Promise.resolve().then(() => { r.result = value; if (r.onsuccess) r.onsuccess(); }); };
  const db = { objectStoreNames: { contains: (n) => stores.has(n) }, createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); },
    transaction: () => ({ objectStore: (n) => ({ getAll: () => { const r = newReq(); complete(r, [...stores.get(n).values()]); return r; },
        get: (key) => { const r = newReq(); complete(r, stores.get(n).get(key)); return r; }, put: (rec) => { const r = newReq(); const k = rec.slot !== undefined ? rec.slot : rec.id; stores.get(n).set(k, rec); complete(r, k); return r; }, delete: (key) => { const r = newReq(); stores.get(n).delete(key); complete(r, undefined); return r; } }) }) };
  return { open: () => { const r = newReq(); Promise.resolve().then(() => { r.result = db; if ((!stores.has('slots') || !stores.has('apps')) && r.onupgradeneeded) r.onupgradeneeded(); if (r.onsuccess) r.onsuccess(); }); return r; }, _stores: stores };
}
class FakeBlob { constructor(parts, opts) { this.parts = parts; this.type = (opts && opts.type) || ''; } }
class FakeFile { constructor(parts, name, opts) { this.parts = parts; this.name = name; this.type = (opts && opts.type) || ''; } }
function makePage(storage, idb) {
  idb = idb || makeIdb();
  const byId = {};
  const mk = (tag, id, cls) => { const e = new El(tag, id); if (cls) cls.split(' ').forEach(c => e.classList.add(c)); byId[id] = e; return e; };
  const canvas = mk('canvas', 'lcd');
  mk('button', 'btn-home'); mk('button', 'btn-menu'); mk('button', 'btn-more');
  mk('div', 'more-menu', 'dropdown');
  mk('button', 'mi-reset'); mk('button', 'mi-panel'); mk('button', 'mi-evt60'); mk('button', 'mi-depth'); mk('button', 'mi-install'); mk('button', 'mi-wipe-pim');
  mk('button', 'mi-backup'); mk('button', 'mi-wipe'); mk('button', 'mi-export'); mk('button', 'mi-export-copy'); mk('button', 'mi-export-scoped'); mk('button', 'mi-export-small');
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
  mk('button', 'btn-reset-address');
  const prcFile = mk('input', 'prc-file');
  const intervals = []; const timers = [];
  let rafCb = null;
  const docListeners = {};
  const documentStub = { visibilityState: 'visible', body: new El('body'), getElementById: (id) => byId[id] || null, createElement: (tag) => new El(tag), querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : [], addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); } };
  const sandbox = {
    // Synthetic performance clock: without one, cpu.run ignores the
    // page's 25 ms frame budget and every pump() runs the full
    // 400,000-step ceiling. Advancing 1 ms per now() call runs a
    // deterministic 25 blocks x 512 steps per frame (the budget path
    // a real browser takes); assertions are unchanged.
    console, performance: (() => { let t = 0; return { now: () => (t += 1) }; })(), atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
    document: documentStub, localStorage: storage, indexedDB: idb, navigator: { userAgent: 'pdb-install-page-test' }, Blob: FakeBlob, File: FakeFile,
    URL: { createObjectURL: () => 'blob:stub', revokeObjectURL: () => {} }, confirm: () => true, location: { reload: () => {}, search: '' },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, clearInterval: () => {},
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, requestAnimationFrame: (fn) => { rafCb = fn; }, addEventListener: () => {},
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(scripts.join('\n'), sandbox, { filename: 'index.html' });
  const pump = (n) => { for (let i = 0; i < n; i++) { const cb = rafCb; rafCb = null; if (!cb) break; cb(); } };
  return { byId, canvas, kb, pump, prcFile, sandbox, idb };
}
function makeStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); }, key: (i) => { const ks = [...map.keys()]; return i < ks.length ? ks[i] : null; }, get length() { return map.size; }, _map: map };
}

// ---------- Launcher icon inspection (from the investigation harness) ----------
function inkMap(page) {
  const img = page.canvas._lastImage;
  if (!img) return null;
  const d = img.data, W = img.width;
  const ink = new Set();
  for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
    const o = (y * W + x) * 4;
    const lum = 0.3 * d[o] + 0.5 * d[o + 1] + 0.2 * d[o + 2];
    if (lum < 110) ink.add(x + ',' + y);
  }
  return ink;
}
function genericPattern(cx, cy) {
  // diGeneric: frame rect (cx+15, cy+1, 22x21) border + filled 6x6 at (cx+23, cy+8)
  const s = new Set();
  for (let x = 15; x < 15 + 22; x++) { s.add((cx + x) + ',' + (cy + 1)); s.add((cx + x) + ',' + (cy + 21)); }
  for (let y = 1; y < 1 + 21; y++) { s.add((cx + 15) + ',' + (cy + y)); s.add((cx + 36) + ',' + (cy + y)); }
  for (let y = 8; y < 8 + 6; y++) for (let x = 23; x < 23 + 6; x++) s.add((cx + x) + ',' + (cy + y));
  return s;
}
function cellIsGeneric(page, idx) {
  const ink = inkMap(page);
  const col = idx % 3, row = Math.floor(idx / 3);
  const cx = col * 53, cy = 20 + row * 35;
  const cell = new Set();
  for (const p of ink) {
    const [x, y] = p.split(',').map(Number);
    if (x >= cx && x < cx + 53 && y >= cy + 1 && y <= cy + 21) cell.add(p);
  }
  const gen = genericPattern(cx, cy);
  if (cell.size !== gen.size) return false;
  for (const p of gen) if (!cell.has(p)) return false;
  return true;
}
function genericCount(page, n) {
  let c = 0;
  for (let i = 0; i < n; i++) if (cellIsGeneric(page, i)) c++;
  return c;
}

const status = (page) => page.byId['app-status'].textContent.split('\n')[0];
const flush = async () => { for (let i = 0; i < 30; i++) { await Promise.resolve(); await new Promise(r => setTimeout(r, 0)); } };
function stubFile(bytes, name) {
  const u8 = new Uint8Array(bytes.buffer, bytes.byteOffset || 0, bytes.byteLength);
  return { name, size: u8.length, arrayBuffer: () => Promise.resolve(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength)) };
}
// Installs through the real #prc-file flow and returns the status
// line as the handler left it (read before pumping: the frame loop
// only refreshes that line periodically).
async function install(page, bytes, name) {
  page.prcFile.files = [stubFile(bytes, name)];
  page.prcFile.fire('change', {});
  await flush();
  return page.byId['app-status'].textContent;
}
function tapCell(page, idx) {
  const col = idx % 3, row = Math.floor(idx / 3);
  const x = col * 53 + 26, y = 20 + row * 35 + 17;
  page.canvas.fire('pointerdown', { clientX: x, clientY: y });
  page.pump(1);
  page.canvas.fire('pointerup', { clientX: x, clientY: y });
  const seen = [];
  for (let s = 0; s < 16; s++) { page.pump(5); const st = status(page); if (!seen.length || seen[seen.length - 1] !== st) seen.push(st); }
  return seen;
}
function home(page) { page.byId['btn-home'].fire('pointerdown'); page.pump(40); }
function storedApps(storage, idb) {
  const rec = idb && idb._stores.get('apps') && idb._stores.get('apps').get('userApps');
  if (rec) return rec.apps.map(a => ({ name: a.name, creator: a.creator, b64: Buffer.from(a.bytes).toString('base64') }));
  const raw = storage.getItem('parmos.apps.v1');
  if (!raw) return null;
  try { return JSON.parse(raw).apps; } catch (e) { return null; }
}

(async () => {
  // ===== A: the poisoned specimen storage heals at load =====
  {
    const storage = makeStorage();
    storage.setItem('parmos.apps.v1', SPEC_APPS);
    storage.setItem('parmos.dbs.v1', SPEC_DBS);
    const page = makePage(storage);
    const atLoad = storedApps(storage, page.idb);
    check('A: the stored list is NOT rewritten synchronously at load (migration is async)',
      !!atLoad && atLoad.length === 2, atLoad ? atLoad.map(a => a.creator).join(',') : 'null');
    page.pump(60);
    check('A: Launcher boots', status(page).startsWith('アプリ: Launcher'), status(page));
    check('A: icons render normally — no generic cell (Prefs has an icon since ToDo 77)',
      genericCount(page, 8) === 0, 'generic=' + genericCount(page, 8) + '/8');
    const seen = tapCell(page, 0); // BigClock — entry 0 in display-name order (PIM download apps, ToDo 604)
    check('A: BigClock launches', seen.some(s => s.startsWith('アプリ: BigClock')), seen.join(' ==> '));
    home(page);
    check('A: back at the Launcher, icons still normal', genericCount(page, 8) === 0,
      'generic=' + genericCount(page, 8) + '/8');
    // The next registry save (here: installing a document) persists
    // the cleaned registry — the bogus entry is retired for good.
    const doc = fs.readFileSync(BASE + 'testapp/doc-ascii24.prc');
    await install(page, doc, 'doc-ascii24.prc');
    const cleaned = storedApps(storage, page.idb);
    check('A: after migration + the next registry save, the bogus entry is gone (IndexedDB record, legacy key removed)',
      !!cleaned && cleaned.length === 2 && cleaned.some(a => a.creator === 'BClk') &&
      cleaned.some(a => a.creator === 'REAd') && !cleaned.some(a => a.b64 === specApps[0].b64),
      cleaned ? cleaned.map(a => a.creator).join(',') : 'null');
    check('A: the legacy key was removed by the migration', storage.getItem('parmos.apps.v1') === null);
    const page2 = makePage(storage, page.idb); // reload: the heal must stick
    await flush(); // IndexedDB apps arrive, Launcher relaunches
    page2.pump(60);
    check('A: after reload, icons still normal and BigClock still installed',
      genericCount(page2, 8) === 0 && (storedApps(storage, page.idb) || []).length === 2,
      'generic=' + genericCount(page2, 8) + '/8');
  }

  // ===== B: installing a non-Palm file is rejected =====
  {
    const storage = makeStorage();
    const page = makePage(storage);
    page.pump(60);
    const st = await install(page, pngBytes, 'IMG_0339.png');
    check('B: rejection status is shown', st.includes('インストールできませんでした') && st.includes('Palm OS のファイルではありません'),
      st.split('\n')[0]);
    const apps = storedApps(storage, page.idb);
    check('B: nothing was persisted', apps === null || apps.length === 0,
      apps ? 'apps=' + apps.length : 'no key');
    page.pump(30);
    check('B: Launcher icons stay normal (no generic cell)', genericCount(page, 7) === 0,
      'generic=' + genericCount(page, 7) + '/7');
  }

  // ===== C: a legitimate PDB still installs =====
  {
    const storage = makeStorage();
    const page = makePage(storage);
    page.pump(60);
    const doc = fs.readFileSync(BASE + 'testapp/doc-ascii24.prc');
    const st = await install(page, doc, 'doc-ascii24.prc');
    check('C: DOC install reports a database install', st.startsWith('データベースをインストールしました'), st.split('\n')[0]);
    const apps = storedApps(storage, page.idb);
    check('C: the document persisted', !!apps && apps.some(a => a.name.startsWith('ASCII24')),
      apps ? apps.map(a => a.name).join(' | ') : 'null');
    page.pump(30);
    check('C: Launcher icons stay normal', genericCount(page, 7) === 0, 'generic=' + genericCount(page, 7) + '/7');
  }

  // ===== D: a normal PRC install still works and launches =====
  {
    const storage = makeStorage();
    const page = makePage(storage);
    page.pump(60);
    await install(page, bigBytes, 'BigClock.prc');
    page.pump(30);
    check('D: BigClock auto-launches after install', status(page).startsWith('アプリ: BigClock'), status(page));
    const apps = storedApps(storage, page.idb);
    check('D: BigClock persisted', !!apps && apps.length === 1 && apps[0].creator === 'BClk',
      apps ? apps.map(a => a.creator).join(',') : 'null');
    home(page);
    check('D: icons normal with BigClock installed (no generic cell)', genericCount(page, 8) === 0,
      'generic=' + genericCount(page, 8) + '/8');
  }

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
