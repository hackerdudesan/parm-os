'use strict';
/*
 * Page-level test for the Prefs > System host-storage rows
 * (ToDo 252, fixed 2026-12-16 after the user's phone screenshot:
 * Used/User Data showed figures but IndexedDB and Free read "n/a"
 * even after installing an app).
 *
 * Root cause pinned here: User Data is measured synchronously from
 * localStorage, but IndexedDB went through an async getAll() and
 * Free through navigator.storage.estimate(). In the viewing
 * context the user actually uses (downloaded HTML in the phone
 * app's WebView) both async APIs are unavailable/failing, so
 * both rows fell back to "n/a" while User Data worked. Worse, when
 * IndexedDB cannot be opened at all, installed apps silently
 * fall back to the legacy localStorage registry -- the added app
 * inflates User Data, not IndexedDB.
 *
 * Contract after the fix, as amended 2026-12-16 (user: rename
 * the IndexedDB row to "Application" and the LocalSt row to
 * "User Data", and show "N/A" when the figure cannot be
 * obtained -- no substituted 0 KB or in-memory estimate):
 *   A. No IndexedDB + no Storage API (the screenshot context):
 *      Application reads "N/A" (the figure cannot be obtained
 *      there), User Data shows the parmos.* usage, Free shows
 *      the localStorage headroom under the nominal 5 MiB budget
 *      (the row is the LocalStorage residual the user asked
 *      for, not the origin-wide estimate).
 *   B. IndexedDB working: the Application row shows the stored
 *      records' approximate size (installed apps + backup
 *      slots).
 *   C. IndexedDB opens and apps load, but the size measurement
 *      (getAll) fails: the Application row reads "N/A" -- the
 *      figure could not be obtained, so no estimate is shown.
 *   D. 2026-12-16 follow-up (user: "Free reads 23 MB -- too
 *      much; isn't the max 5M?"): in the user's viewing context
 *      the quota probe never hit a quota, so it ran to its
 *      12,582,912-char search ceiling and the ceiling itself was
 *      displayed as the residual (x2 UTF-16 -> "23 MB"). Free is
 *      therefore capped at the nominal 5 MiB localStorage budget
 *      (2,621,440 UTF-16 chars): a context whose real quota is
 *      larger (or unenforced) shows the residual under that
 *      budget, so User Data + Free stays within 5 MiB, and usage
 *      already over the budget shows 0 KB, not a huge figure.
 *   F. ToDo 254 (2026-12-17): the quota probe was deferred off
 *      the boot path to idle time / on-demand FtrGet.
 *   G. 2026-12-17 follow-up (user: stop the filler generation
 *      and the probe writes altogether, and confirm the
 *      displayed result does not change): the probe only ever
 *      searched within the nominal 5 MiB budget, so wherever
 *      the real quota is at least the budget its result was
 *      exactly budget - total usage. Free is now that
 *      arithmetic directly -- no filler is generated and
 *      nothing is written to localStorage to measure it. Case
 *      A pins zero probe writes at boot AND after opening the
 *      panel, with the same row figures (same ink extents) as
 *      the probing build; cases D/E pin the budget cap and the
 *      over-budget 0 KB exactly as before. (A context whose
 *      real quota is smaller than the budget now shows the
 *      budget residual instead of the smaller real one -- the
 *      user's explicit trade for removing the probe.)
 * The figures reach the guest as 'Parm' features 1/2/3 in KB;
 * this test drives the real page to Prefs > System and measures
 * the rendered value labels' ink extent ("N/A" is narrower than
 * any real figure). Exact label text (Application / User Data /
 * Free, "N/A") is pinned by prefs-test.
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

// ---------- DOM stub (mirrors backup-restore-page-test) ----------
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
  fire(t, ev) { ev = ev || {}; ev.preventDefault = ev.preventDefault || (() => {}); ev.stopPropagation = ev.stopPropagation || (() => {}); ev.target = this; (this.listeners[t] || []).slice().forEach(fn => fn(ev)); return ev; }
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

// localStorage with a real quota, counted in UTF-16 code units
// over key+value like a browser. quotaChars is the total budget.
function makeStorage(quotaChars) {
  const map = new Map();
  const usedChars = () => {
    let n = 0;
    for (const [k, v] of map) n += k.length + v.length;
    return n;
  };
  const storage = {
    _probeWrites: 0,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      if (k.indexOf('probe') >= 0) storage._probeWrites++;
      v = String(v);
      const next = usedChars() - (map.has(k) ? k.length + map.get(k).length : 0) + k.length + v.length;
      if (next > quotaChars) {
        const e = new Error('The quota has been exceeded.');
        e.name = 'QuotaExceededError'; e.code = 22;
        throw e;
      }
      map.set(k, v);
    },
    removeItem: (k) => { map.delete(k); },
    key: (i) => { const ks = [...map.keys()]; return i < ks.length ? ks[i] : null; },
    get length() { return map.size; },
    _map: map,
    _usedChars: usedChars,
  };
  return storage;
}

// Fake IndexedDB (mirrors backup-restore-page-test), with an
// option to make getAll fail while get/put keep working.
function makeFakeIdb(opts) {
  opts = opts || {};
  const stores = new Map();
  const newReq = () => ({ result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null });
  const complete = (r, value) => { Promise.resolve().then(() => { r.result = value; if (r.onsuccess) r.onsuccess(); }); };
  const fail = (r) => { Promise.resolve().then(() => { r.error = new Error('getAll failed'); if (r.onerror) r.onerror(); }); };
  const db = {
    objectStoreNames: { contains: (n) => stores.has(n) },
    createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); },
    transaction: (name) => ({
      objectStore: (n) => ({
        getAll: () => { const r = newReq(); if (opts.failGetAll) fail(r); else complete(r, [...stores.get(n).values()]); return r; },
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

function makePage(storage, idb) {
  const byId = {};
  const mk = (tag, id, cls) => { const e = new El(tag, id); if (cls) cls.split(' ').forEach(c => e.classList.add(c)); byId[id] = e; return e; };
  const canvas = mk('canvas', 'lcd');
  mk('button', 'btn-home'); mk('button', 'btn-menu'); mk('button', 'btn-more');
  mk('div', 'more-menu', 'dropdown');
  mk('button', 'mi-reset'); mk('button', 'mi-panel'); mk('button', 'mi-evt60'); mk('button', 'mi-depth'); mk('button', 'mi-install');
  mk('button', 'mi-wipe-pim'); mk('button', 'mi-backup'); mk('button', 'mi-dev');
  mk('div', 'dev-dialog'); mk('button', 'dev-close');
  mk('div', 'backup-dialog'); mk('button', 'backup-close');
  mk('div', 'confirm-dialog'); mk('p', 'confirm-msg'); mk('button', 'confirm-ok'); mk('button', 'confirm-cancel');
  mk('button', 'err-badge', 'err-badge');
  mk('button', 'pim-date'); mk('button', 'pim-addr'); mk('button', 'pim-todo'); mk('button', 'pim-memo');
  mk('button', 'rocker-up'); mk('button', 'rocker-down');
  const kb = mk('div', 'kb');
  const toggleables = [mk('p', '', 'sub toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel note toggleable')];
  mk('div', 'backup-slots'); mk('p', 'backup-msg');
  mk('button', 'btn-run'); mk('button', 'btn-step');
  const selSpeed = mk('select', 'sel-speed'); selSpeed.value = '400000';
  mk('pre', 'regs'); mk('pre', 'app-status');
  mk('button', 'btn-clear-errlog'); mk('pre', 'err-log');
  mk('button', 'btn-reset-address');
  const prcFile = mk('input', 'prc-file');
  const intervals = [];
  let rafCb = null;
  const documentStub = {
    visibilityState: 'visible',
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new El(tag),
    querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : [],
    addEventListener: () => {},
  };
  const sandbox = {
    console, performance: (() => { let t = 0; return { now: () => (t += 1) }; })(),
    atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
    document: documentStub,
    localStorage: storage,
    // No navigator.storage: the Storage API estimate() is absent,
    // as in the user's WebView (Free read "n/a" in the screenshot).
    navigator: { userAgent: 'host-storage-page-test' },
    location: { reload: () => {} },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {},
    setTimeout: (fn) => 0,
    requestAnimationFrame: (fn) => { rafCb = fn; },
    addEventListener: () => {},
  };
  if (idb) sandbox.indexedDB = idb;
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(scripts.join('\n'), sandbox, { filename: 'index.html' });
  const pump = (n) => { for (let i = 0; i < n; i++) { const cb = rafCb; rafCb = null; if (!cb) break; cb(); } };
  return { byId, canvas, kb, pump, sandbox };
}

const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
// The guest instance lives inside the page IIFE, so observe what
// the user sees: drive Launcher -> Prefs -> System and measure
// the ink extent of each value label (x >= 66). "N/A" is three
// glyphs; any real figure ("0 KB", "488 KB", "4143 KB") reaches
// further right. Label rows sit at y 82 (Application), 98
// (User Data), 114 (Free) in the System form resource.
function tapAt(page, x, y) {
  page.canvas.fire('pointerdown', { clientX: x, clientY: y });
  page.pump(4);
  page.canvas.fire('pointerup', { clientX: x, clientY: y });
  page.pump(8);
}
async function openSystemPanel(page) {
  page.pump(40);
  await settle();
  tapAt(page, 79, 37); // Prefs cell in the Launcher grid (entry 1; PIM download apps, ToDo 604)
  page.pump(30);
  await settle();
  page.pump(10);
  tapAt(page, 130, 6); // category popup trigger
  page.pump(10);
  tapAt(page, 130, 28); // System (item 2, y = 6 + 11*2)
  page.pump(30);
  await settle();
  page.pump(10);
}
function valueInkRight(page, y) {
  const img = page.canvas._lastImage;
  if (!img) return -1;
  let right = -1;
  for (let yy = y - 2; yy < y + 14; yy++) for (let x = 66; x < 130; x++) { // 474: stop before Application frame border
    const i = (yy * img.width + x) * 4;
    if (img.data[i] < 100 && img.data[i + 1] < 100 && img.data[i + 2] < 100 && x > right) right = x;
  }
  return right;
}
const rowRight = (page) => ({
  idb: valueInkRight(page, 122),
  ls: valueInkRight(page, 66),
  free: valueInkRight(page, 82),
});

(async () => {
  // ---- A: no IndexedDB, no Storage API (the screenshot) ----
  {
    const QUOTA = 2621440; // 2.5M UTF-16 chars = 5 MiB, browser-like
    const storage = makeStorage(QUOTA);
    storage.setItem('parmos.dbs.v1', 'x'.repeat(500000)); // ~1000 KB of app data
    const page = makePage(storage, null);
    page.pump(40);
    await settle();
    check('A/G: no probe write at boot (probe removed)',
      storage._probeWrites === 0, 'probeWrites=' + storage._probeWrites);
    await openSystemPanel(page);
    const r = rowRight(page);
    check('A/G: opening Prefs > System writes no probe either',
      storage._probeWrites === 0, 'probeWrites=' + storage._probeWrites);
    check('A: Application row shows N/A when IndexedDB is unavailable',
      r.idb >= 75 && r.idb <= 81, 'inkRight=' + r.idb);
    check('A: Used row shows parmos.* usage',
      r.ls >= 81, 'inkRight=' + r.ls);
    check('A: Free row shows localStorage headroom without estimate()',
      r.free >= 90, 'inkRight=' + r.free);
    check('A/G: no probe key ever appears in localStorage',
      ![...storage._map.keys()].some(k => k.indexOf('probe') >= 0),
      [...storage._map.keys()].join(','));
  }

  // ---- B: IndexedDB working, records present ----
  {
    const storage = makeStorage(2621440);
    const idb = makeFakeIdb();
    idb._stores.set('apps', new Map([['userApps',
      { id: 'userApps', v: 1, apps: [{ name: 'BigApp', creator: 'BIGA', bytes: new Uint8Array(300000) }] }]]));
    idb._stores.set('slots', new Map([[1,
      { slot: 1, savedAt: 1, dbs: 'y'.repeat(100000), apps: null, evt60: null }]]));
    const page = makePage(storage, idb);
    await openSystemPanel(page);
    const r = rowRight(page);
    // 300000 B of app bytes + 100000 chars (200000 B UTF-16) of
    // slot -> "488 KB"-class figure, wider than "0 KB".
    check('B: Application row shows stored records size',
      r.idb >= 88, 'inkRight=' + r.idb);
    check('B: Free row still shows localStorage headroom',
      r.free >= 90, 'inkRight=' + r.free);
  }

  // ---- C: getAll fails, apps load fine -> N/A, no estimate ----
  {
    const storage = makeStorage(2621440);
    const idb = makeFakeIdb({ failGetAll: true });
    idb._stores.set('apps', new Map([['userApps',
      { id: 'userApps', v: 1, apps: [{ name: 'BigApp', creator: 'BIGA', bytes: new Uint8Array(300000) }] }]]));
    idb._stores.set('slots', new Map());
    const page = makePage(storage, idb);
    await openSystemPanel(page);
    const r = rowRight(page);
    check('C: Application row shows N/A when the size read fails',
      r.idb >= 75 && r.idb <= 81, 'inkRight=' + r.idb);
  }

  // ---- D: quota far above nominal (the "23 MB" screenshot) ----
  {
    // The user's context has effectively no localStorage quota
    // enforcement at these sizes. With ~1000 KB used, Free must
    // show the residual under the nominal 5 MiB budget
    // ("4143 KB"-class, ink reaching as far as case A's Free
    // row), not a multi-MB figure ("23 MB", a much narrower
    // label) -- and now with no probe write at all.
    const storage = makeStorage(100000000);
    // A padding key the page does not own, so boot-time DB
    // recovery cannot shrink the usage under test.
    storage.setItem('parmos.__test_padding__', 'x'.repeat(500000));
    const page = makePage(storage, null);
    await openSystemPanel(page);
    const r = rowRight(page);
    check('D: Free is capped at the nominal 4 MiB budget residual',
      r.free >= 90, 'inkRight=' + r.free);
    check('D/G: budget residual computed with zero probe writes',
      storage._probeWrites === 0, 'probeWrites=' + storage._probeWrites);
    check('D/G: no probe key ever appears in localStorage',
      ![...storage._map.keys()].some(k => k.indexOf('probe') >= 0),
      [...storage._map.keys()].join(','));
  }

  // ---- E: usage already over the nominal budget, quota huge ----
  {
    const storage = makeStorage(100000000);
    storage.setItem('parmos.__test_padding__', 'x'.repeat(3000000)); // ~6000 KB
    const page = makePage(storage, null);
    await openSystemPanel(page);
    const r = rowRight(page);
    // Free must read "0 KB" (a figure, wider than "N/A", narrower
    // than a four-digit KB figure), never a multi-MB residual.
    check('E: Free reads 0 KB when usage exceeds the 4 MiB budget',
      r.free >= 82 && r.free <= 84, 'inkRight=' + r.free);
  }

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})();
