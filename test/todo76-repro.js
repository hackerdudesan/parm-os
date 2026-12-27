'use strict';
/*
 * ToDo 76 investigation, part 2 (NOT a pin test -- deliberately not
 * named *-test.js so the regression runner skips it).
 *
 * Page-level reproduction + install-path tracing for the Edge
 * specimen storage (export 20261202-160754): the Launcher shows the
 * generic glyph for every icon and apps fail to launch.
 *
 *   S1  specimen storage as-is (PNG entry + BigClock in apps.v1)
 *   S2  control: apps.v1 with ONLY BigClock
 *   S3  control: no apps.v1 at all
 *   S4  install path from fresh storage: install BigClock, then a
 *       second app, reload, then install the PNG; icon + launch
 *       checks after every step
 *   S5  install while another app is running (Datebook, then
 *       BigClock running when the PNG is installed)
 *   S6  ordering: PNG installed first, BigClock second
 *
 * Icon check reads the rendered 160x160 canvas image: for each grid
 * cell it builds the ink map of the icon area (y cellY+1..cellY+21)
 * and compares it against the exact generic-glyph pattern
 * (launcher.asm diGeneric: 22x21 frame at cellX+15,cellY+1 plus a
 * filled 6x6 at cellX+23,cellY+8) and against the other cells.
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
const specAppsObj = JSON.parse(SPEC_APPS);
const pngEntry = specAppsObj.apps[0];
const bigEntry = specAppsObj.apps[1];
const pngBytes = Buffer.from(pngEntry.b64, 'base64');
const bigBytes = Buffer.from(bigEntry.b64, 'base64');
const piledBytes = fs.readFileSync(BASE + 'testapp/PiledCard.prc');

// ---------- DOM / browser stubs (launcher-page-test + storage-export ids) ----------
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
  fire(t, ev) { ev = ev || {}; ev.preventDefault = ev.preventDefault || (() => {}); ev.stopPropagation = ev.stopPropagation || (() => {}); ev.target = this; (this.listeners[t] || []).slice().forEach(fn => fn(ev)); }
  click() { this.fire('click'); }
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

function makeIdb() {
  const stores = new Map();
  const newReq = () => ({ result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null });
  const complete = (r, value) => { Promise.resolve().then(() => { r.result = value; if (r.onsuccess) r.onsuccess(); }); };
  const db = {
    objectStoreNames: { contains: (n) => stores.has(n) },
    createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); },
    transaction: (name) => ({
      objectStore: (n) => ({
        getAll: () => { const r = newReq(); complete(r, [...stores.get(n).values()]); return r; },
        put: (rec) => { const r = newReq(); stores.get(n).set(rec.slot, rec); complete(r, rec.slot); return r; },
      }),
    }),
  };
  return {
    open: () => {
      const r = newReq();
      Promise.resolve().then(() => {
        r.result = db;
        if (!stores.has('slots') && r.onupgradeneeded) r.onupgradeneeded();
        if (r.onsuccess) r.onsuccess();
      });
      return r;
    },
    _stores: stores,
  };
}
class FakeBlob { constructor(parts, opts) { this.parts = parts; this.type = (opts && opts.type) || ''; } }
class FakeFile { constructor(parts, name, opts) { this.parts = parts; this.name = name; this.type = (opts && opts.type) || ''; } }

function makePage(storage) {
  const byId = {};
  const mk = (tag, id, cls) => { const e = new El(tag, id); if (cls) cls.split(' ').forEach(c => e.classList.add(c)); byId[id] = e; return e; };
  const canvas = mk('canvas', 'lcd');
  mk('button', 'btn-home'); mk('button', 'btn-menu'); mk('button', 'btn-more');
  mk('div', 'more-menu', 'dropdown');
  mk('button', 'mi-reset'); mk('button', 'mi-panel'); mk('button', 'mi-evt60'); mk('button', 'mi-depth'); mk('button', 'mi-install'); mk('button', 'mi-wipe-pim'); mk('button', 'mi-back-fw'); mk('button', 'mi-back-os');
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
  mk('pre', 'regs'); mk('button', 'btn-back-fw'); mk('pre', 'app-status');
  mk('button', 'btn-clear-errlog'); mk('pre', 'err-log');
  mk('button', 'btn-reset-address');
  const prcFile = mk('input', 'prc-file');
  const intervals = [];
  const timers = [];
  let rafCb = null;
  const docListeners = {};
  const documentStub = {
    visibilityState: 'visible',
    body: new El('body'),
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new El(tag),
    querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : [],
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
  };
  const sandbox = {
    console, atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
    document: documentStub,
    localStorage: storage,
    indexedDB: makeIdb(),
    navigator: { userAgent: 'todo76-harness' },
    Blob: FakeBlob,
    File: FakeFile,
    URL: { createObjectURL: () => 'blob:stub', revokeObjectURL: () => {} },
    confirm: () => true,
    location: { reload: () => {}, search: '' },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {},
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    requestAnimationFrame: (fn) => { rafCb = fn; },
    addEventListener: () => {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(scripts.join('\n'), sandbox, { filename: 'index.html' });
  const pump = (n) => { for (let i = 0; i < n; i++) { const cb = rafCb; rafCb = null; if (!cb) break; cb(); } };
  return { byId, canvas, kb, pump, prcFile, sandbox };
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

const flush = async () => { for (let i = 0; i < 30; i++) { await Promise.resolve(); await new Promise(r => setTimeout(r, 0)); } };
function penDown(page, x, y) { page.canvas.fire('pointerdown', { clientX: x, clientY: y }); }
function penUp(page, x, y) { page.canvas.fire('pointerup', { clientX: x, clientY: y }); }
function tapAt(page, x, y) { penDown(page, x, y); page.pump(3); penUp(page, x, y); page.pump(30); }
const status = (page) => page.byId['app-status'].textContent;

// ---------- framebuffer icon analysis ----------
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
function cellIcon(page, idx) {
  const ink = inkMap(page);
  const col = idx % 3, row = Math.floor(idx / 3);
  const cx = col * 53, cy = 20 + row * 35;
  const cell = new Set();
  for (const p of ink) {
    const [x, y] = p.split(',').map(Number);
    if (x >= cx && x < cx + 53 && y >= cy + 1 && y <= cy + 21) cell.add(p);
  }
  const gen = genericPattern(cx, cy);
  let match = cell.size === gen.size;
  if (match) for (const p of gen) if (!cell.has(p)) { match = false; break; }
  return { inkCount: cell.size, isGeneric: match, key: [...cell].sort().join('|') };
}
function iconReport(page, n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(cellIcon(page, i));
  return out;
}
// The page glue is an IIFE: the PalmOS instance is not reachable
// from outside, so page-level evidence is the DOM: the app-status
// line (which app is running), the rendered error-log <pre>, and the
// canvas. (Heap/database internals for the identical registration
// sequence are measured at OS level in todo76-sim.js.)
function palmReport(page) {
  const err = page.byId['err-log'].textContent || '';
  return 'errLogEl=' + JSON.stringify(err.slice(0, 300));
}
function applOrder(page) {
  return '(see grid; embedded order per EMBEDDED_APPS + user apps appended)';
}
async function installFile(page, name, bytes) {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  page.prcFile.files = [{ name, size: bytes.length, arrayBuffer: () => Promise.resolve(buf) }];
  page.prcFile.fire('change', {});
  await flush();
  page.pump(30);
}
function summarizeIcons(page, label, n) {
  const rep = iconReport(page, n);
  const gen = rep.map(r => r.isGeneric ? 'G' : '.').join('');
  const distinct = new Set(rep.map(r => r.key)).size;
  console.log(label + ': icons [' + gen + '] (G=generic) distinctPatterns=' + distinct + ' inkCounts=' + rep.map(r => r.inkCount).join(','));
  return rep;
}

(async () => {
  // ================= S1: specimen as-is =================
  console.log('===== S1 specimen (PNG + BigClock seeded)');
  {
    const storage = makeStorage();
    storage.setItem('parmos.apps.v1', SPEC_APPS);
    storage.setItem('parmos.dbs.v1', SPEC_DBS);
    const page = makePage(storage);
    page.pump(60);
    console.log('status: ' + status(page).split('\n')[0]);
    console.log('appl order: ' + applOrder(page));
    summarizeIcons(page, 'S1 icons', 8);
    console.log(palmReport(page));
    tapAt(page, 79, 107); // BigClock cell (idx 7)
    console.log('after tap BigClock: status=' + status(page).split('\n')[0]);
    console.log(palmReport(page));
    page.byId['btn-home'].fire('pointerdown'); page.pump(30);
    console.log('after HOME: status=' + status(page).split('\n')[0]);
    tapAt(page, 26, 37); // Datebook cell (idx 0)
    console.log('after tap Datebook: status=' + status(page).split('\n')[0]);
    console.log(palmReport(page));
  }

  // ================= S2: control, BigClock only =================
  console.log('===== S2 control (BigClock only)');
  {
    const storage = makeStorage();
    storage.setItem('parmos.apps.v1', JSON.stringify({ v: 1, apps: [bigEntry] }));
    storage.setItem('parmos.dbs.v1', SPEC_DBS);
    const page = makePage(storage);
    page.pump(60);
    console.log('status: ' + status(page).split('\n')[0]);
    console.log('appl order: ' + applOrder(page));
    summarizeIcons(page, 'S2 icons', 8);
    console.log(palmReport(page));
    tapAt(page, 79, 107);
    console.log('after tap BigClock: status=' + status(page).split('\n')[0]);
    page.byId['btn-home'].fire('pointerdown'); page.pump(30);
    console.log('after HOME: status=' + status(page).split('\n')[0]);
    tapAt(page, 26, 37);
    console.log('after tap Datebook: status=' + status(page).split('\n')[0]);
  }

  // ================= S3: control, no user apps =================
  console.log('===== S3 control (no apps.v1)');
  {
    const storage = makeStorage();
    storage.setItem('parmos.dbs.v1', SPEC_DBS);
    const page = makePage(storage);
    page.pump(60);
    console.log('status: ' + status(page).split('\n')[0]);
    console.log('appl order: ' + applOrder(page));
    summarizeIcons(page, 'S3 icons', 7);
    console.log(palmReport(page));
    tapAt(page, 26, 37);
    console.log('after tap Datebook: status=' + status(page).split('\n')[0]);
  }
  console.log('PART1 DONE');
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
