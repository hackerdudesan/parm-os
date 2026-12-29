'use strict';
/*
 * ToDo 79, storage half (user order 2026-12-04): when storage is
 * used up so a database write fails, record a Fatal error in the
 * unified error log (the ⚠ log on the user's phone).
 *
 * Where storage actually fails in Parm: the database store lives
 * in the emulator as JS objects (the 8 MiB storage heap is nominal
 * reporting only — MemHeapFreeBytes never refuses), so the only
 * real exhaustion point is the host page's persistence layer:
 * localStorage quota in saveDbs (parmos.dbs.v1) and IndexedDB
 * quota in saveUserApps (the installed-.prc record, ToDo 222).
 * template.html's noteStorageError is the single
 * catch for both; its quota branch now also records
 * palm.logError('fatal', 'Storageを使い切りました…').
 *
 * Contract pinned here (harness mirrors storage-wipe-page-test:
 * built index.html in a vm, Map-backed localStorage whose setItem
 * can be made to throw QuotaExceededError per key, fake IndexedDB):
 *  - a quota failure on the database snapshot records exactly one
 *    kind 'fatal' entry, persisted to parmos.errlog.v1 and shown
 *    in the panel with the 'Fatalエラー' label;
 *  - repeated failures while storage stays full do not add or
 *    re-count entries (one entry per episode — the latch);
 *  - after a save succeeds the latch re-arms: a later, distinct
 *    exhaustion (here via the .prc install save) is recorded again
 *    as a second Fatal entry (attributed to the launched app,
 *    since the IndexedDB save completes after the launch).
 * The dynamic-heap half of ToDo 79 is pinned by
 * heap-full-fatal-test.js.
 */
const fs = require('fs');
const vm = require('vm');
const BASE = __dirname + '/../';
const html = fs.readFileSync(BASE + 'index.html', 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};

// ---------- DOM / browser stubs (mirror storage-wipe-page-test) ----------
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
  click() { return this.fire('click'); }
  appendChild(c) { this.children.push(c); return c; }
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

function makeFakeIdb() {
  const stores = new Map();
  const ctl = { failPut: null }; // set to an Error to fail puts (quota episode 2)
  const newReq = () => ({ result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null });
  const complete = (r, value) => { Promise.resolve().then(() => { r.result = value; if (r.onsuccess) r.onsuccess(); }); };
  const db = {
    objectStoreNames: { contains: (n) => stores.has(n) },
    createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); },
    transaction: (name) => ({
      objectStore: (n) => ({
        getAll: () => { const r = newReq(); complete(r, [...stores.get(n).values()]); return r; },
        get: (key) => { const r = newReq(); complete(r, stores.get(n).get(key)); return r; },
        put: (rec) => { const r = newReq(); if (ctl.failPut) { Promise.resolve().then(() => { r.error = ctl.failPut; if (r.onerror) r.onerror(); }); return r; } const k = rec.slot !== undefined ? rec.slot : rec.id; stores.get(n).set(k, rec); complete(r, k); return r; },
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
    _ctl: ctl,
  };
}

function makePage(storage, idb) {
  const byId = {};
  const mk = (tag, id, cls) => { const e = new El(tag, id); if (cls) cls.split(' ').forEach(c => e.classList.add(c)); byId[id] = e; return e; };
  const canvas = mk('canvas', 'lcd');
  mk('button', 'btn-home'); mk('button', 'btn-menu'); mk('button', 'btn-more');
  mk('div', 'more-menu', 'dropdown');
  mk('button', 'mi-reset'); mk('button', 'mi-panel'); mk('button', 'mi-evt60'); mk('button', 'mi-depth'); mk('button', 'mi-install');
  mk('button', 'mi-wipe-pim'); mk('button', 'mi-backup'); mk('button', 'mi-wipe');
  mk('button', 'err-badge', 'err-badge');
  mk('button', 'pim-date'); mk('button', 'pim-addr'); mk('button', 'pim-todo'); mk('button', 'pim-memo');
  mk('button', 'rocker-up'); mk('button', 'rocker-down');
  const kb = mk('div', 'kb');
  const toggleables = [mk('p', '', 'sub toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel note toggleable'), mk('div', 'backup-panel', 'panel toggleable')];
  mk('div', 'backup-slots'); mk('p', 'backup-msg');
  mk('button', 'btn-run'); mk('button', 'btn-step');
  const selSpeed = mk('select', 'sel-speed'); selSpeed.value = '400000';
  mk('pre', 'regs'); mk('pre', 'app-status');
  mk('button', 'btn-clear-errlog'); mk('pre', 'err-log');
  const prcFile = mk('input', 'prc-file');
  const intervals = [];
  let rafCb = null;
  const docListeners = {};
  const documentStub = {
    visibilityState: 'visible',
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new El(tag),
    querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : [],
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
  };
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
    confirm: () => true,
    location: { reload: () => {} },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {},
    setTimeout: (fn) => 0,
    requestAnimationFrame: (fn) => { rafCb = fn; },
    addEventListener: () => {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(scripts.join('\n'), sandbox, { filename: 'index.html' });
  const pump = (n) => { for (let i = 0; i < n; i++) { const cb = rafCb; rafCb = null; if (!cb) break; cb(); } };
  const fireInterval = (ms) => { intervals.filter(i => i.ms === ms).forEach(i => i.fn()); };
  return { byId, canvas, kb, pump, fireInterval, prcFile };
}

function makeStorage() {
  const map = new Map();
  const stub = {
    failKeys: new Set(),
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      if (stub.failKeys.has(k)) {
        const e = new Error('The quota has been exceeded.');
        e.name = 'QuotaExceededError'; e.code = 22;
        throw e;
      }
      map.set(k, String(v));
    },
    removeItem: (k) => { map.delete(k); },
    key: (i) => { const ks = [...map.keys()]; return i < ks.length ? ks[i] : null; },
    get length() { return map.size; },
    _map: map,
  };
  return stub;
}

// A minimal valid .prc (same construction as errlog-page-test) so
// the phase-3 install runs the real saveUserApps path.
function buildTinyPrc() {
  const code = new Uint8Array([0x4E, 0x75]); // RTS into the exit sentinel
  const name = 'StoreTest', creator = 'STOR';
  const headerLen = 78 + 10;
  const out = new Uint8Array(headerLen + code.length);
  const w16 = (o, v) => { out[o] = (v >> 8) & 0xFF; out[o + 1] = v & 0xFF; };
  const w32 = (o, v) => { out[o] = (v >>> 24) & 0xFF; out[o + 1] = (v >>> 16) & 0xFF; out[o + 2] = (v >>> 8) & 0xFF; out[o + 3] = v & 0xFF; };
  for (let i = 0; i < name.length; i++) out[i] = name.charCodeAt(i);
  w16(0x20, 1); w16(0x22, 1);
  out.set([0x61, 0x70, 0x70, 0x6C], 0x3C); // 'appl'
  for (let i = 0; i < 4; i++) out[0x40 + i] = creator.charCodeAt(i);
  w16(0x4C, 1);
  out.set([0x63, 0x6F, 0x64, 0x65], 78); // 'code'
  w16(78 + 4, 1);
  w32(78 + 6, headerLen);
  out.set(code, headerLen);
  return out;
}

const fatalOf = (storage) => {
  const raw = storage.getItem('parmos.errlog.v1');
  if (!raw) return [];
  try { return (JSON.parse(raw).entries || []).filter(e => e.kind === 'fatal'); } catch (e) { return []; }
};

(async () => {
  const storage = makeStorage();
  storage.failKeys.add('parmos.dbs.v1');
  storage.failKeys.add('parmos.apps.v1');
  const idb = makeFakeIdb();
  const page = makePage(storage, idb);
  page.pump(40);

  // ---- episode 1: the periodic database save hits the quota ----
  page.fireInterval(60000); // saveDbs (unconditional pass)
  page.fireInterval(700);    // error-log flush
  page.pump(5);
  let fat = fatalOf(storage);
  check('quota failure on the database save records one Fatal entry', fat.length === 1,
    JSON.stringify(fat));
  // ToDo 599-7: detail is a catalog template (ja text
  // 「Storageを使い切りました（…）」).
  check('the entry says storage was exhausted',
    fat.length === 1 && fat[0].detail && fat[0].detail.id === 'host.errorLog.storageFull',
    fat.length ? JSON.stringify(fat[0].detail) : 'none');
  check('the panel shows it with the Fatalエラー label',
    page.byId['err-log'].textContent.includes('Fatalエラー'),
    page.byId['err-log'].textContent.split('\n')[0]);

  // ---- still full: no second entry, no count bump ----
  page.fireInterval(60000);
  page.fireInterval(700);
  page.pump(5);
  fat = fatalOf(storage);
  check('repeated failures within the episode stay at one entry, count 1',
    fat.length === 1 && fat[0].count === 1,
    JSON.stringify(fat));

  // ---- recovery: a successful save re-arms the latch ----
  storage.failKeys.clear();
  page.fireInterval(60000);
  check('the database snapshot now persists', storage.getItem('parmos.dbs.v1') !== null);
  page.fireInterval(700);
  fat = fatalOf(storage);
  check('recovery itself adds nothing', fat.length === 1 && fat[0].count === 1, JSON.stringify(fat));

  // ---- episode 2: the install save hits the quota again ----
  // Installed .prc files live in IndexedDB since ToDo 222, so the
  // quota failure is injected there (the localStorage keys stay
  // writable, which also keeps the error-log flush working).
  const quotaErr = new Error('quota'); quotaErr.name = 'QuotaExceededError';
  idb._ctl.failPut = quotaErr;
  const bytes = buildTinyPrc();
  page.prcFile.files = [{ name: 'StoreTest.prc', size: bytes.length, arrayBuffer: () => Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)) }];
  page.prcFile.fire('change');
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  page.pump(10);
  page.fireInterval(700);
  page.pump(5);
  fat = fatalOf(storage);
  // The install save is asynchronous since ToDo 222 (IndexedDB),
  // so its Fatal is attributed to the just-launched app and lands
  // as a second entry rather than folding into the Launcher one.
  check('a distinct second episode is recorded (second Fatal entry)',
    fat.length === 2 && fat[1].app === 'StoreTest' && fat[1].count === 1,
    JSON.stringify(fat));

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
