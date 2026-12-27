'use strict';
/*
 * ToDo 76 investigation, part 2b (NOT a pin test).
 * Re-runs the S1/S2 launch checks with long-press-proof taps
 * (penDown -> pump(1) -> penUp) and staged status sampling, so a
 * transient launch (app starts, then exits straight back to the
 * Launcher) is visible in the status history.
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
const bigEntry = JSON.parse(SPEC_APPS).apps[1];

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
    transaction: () => ({ objectStore: (n) => ({ getAll: () => { const r = newReq(); complete(r, [...stores.get(n).values()]); return r; }, put: (rec) => { const r = newReq(); stores.get(n).set(rec.slot, rec); complete(r, rec.slot); return r; } }) }) };
  return { open: () => { const r = newReq(); Promise.resolve().then(() => { r.result = db; if (!stores.has('slots') && r.onupgradeneeded) r.onupgradeneeded(); if (r.onsuccess) r.onsuccess(); }); return r; }, _stores: stores };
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
  const intervals = []; const timers = [];
  let rafCb = null;
  const docListeners = {};
  const documentStub = { visibilityState: 'visible', body: new El('body'), getElementById: (id) => byId[id] || null, createElement: (tag) => new El(tag), querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : [], addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); } };
  const sandbox = {
    console, atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
    document: documentStub, localStorage: storage, indexedDB: makeIdb(), navigator: { userAgent: 'todo76-repro2' }, Blob: FakeBlob, File: FakeFile,
    URL: { createObjectURL: () => 'blob:stub', revokeObjectURL: () => {} }, confirm: () => true, location: { reload: () => {}, search: '' },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, clearInterval: () => {},
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, requestAnimationFrame: (fn) => { rafCb = fn; }, addEventListener: () => {},
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(scripts.join('\n'), sandbox, { filename: 'index.html' });
  const pump = (n) => { for (let i = 0; i < n; i++) { const cb = rafCb; rafCb = null; if (!cb) break; cb(); } };
  return { byId, canvas, kb, pump, prcFile, sandbox };
}
function makeStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); }, key: (i) => { const ks = [...map.keys()]; return i < ks.length ? ks[i] : null; }, get length() { return map.size; }, _map: map };
}
const status = (page) => page.byId['app-status'].textContent.split('\n')[0];
function tapCell(page, idx, label) {
  const col = idx % 3, row = Math.floor(idx / 3);
  const x = col * 53 + 26, y = 20 + row * 35 + 17;
  page.canvas.fire('pointerdown', { clientX: x, clientY: y });
  page.pump(1);
  page.canvas.fire('pointerup', { clientX: x, clientY: y });
  const seen = [];
  for (let s = 0; s < 16; s++) { page.pump(5); const st = status(page); if (!seen.length || seen[seen.length - 1] !== st) seen.push(st); }
  console.log(label + ' tap idx' + idx + ': ' + seen.join('  ==>  ') + ' | badge=' + JSON.stringify(page.byId['err-badge'].textContent) + ' | errLog=' + JSON.stringify((page.byId['err-log'].textContent || '').slice(0, 160)));
  return seen[seen.length - 1];
}
function home(page) { page.byId['btn-home'].fire('pointerdown'); page.pump(40); console.log('  HOME -> ' + status(page)); }

(async () => {
  console.log('===== S1 specimen, careful taps');
  {
    const storage = makeStorage();
    storage.setItem('parmos.apps.v1', SPEC_APPS);
    storage.setItem('parmos.dbs.v1', SPEC_DBS);
    const page = makePage(storage);
    page.pump(60);
    console.log('boot: ' + status(page));
    tapCell(page, 7, 'S1');
    if (!status(page).includes('Launcher')) home(page);
    tapCell(page, 0, 'S1');
    if (!status(page).includes('Launcher')) home(page);
    tapCell(page, 4, 'S1'); // Snakey (self-authored app)
  }
  console.log('===== S2 control (BigClock only), careful taps');
  {
    const storage = makeStorage();
    storage.setItem('parmos.apps.v1', JSON.stringify({ v: 1, apps: [bigEntry] }));
    storage.setItem('parmos.dbs.v1', SPEC_DBS);
    const page = makePage(storage);
    page.pump(60);
    console.log('boot: ' + status(page));
    tapCell(page, 7, 'S2');
    if (!status(page).includes('Launcher')) home(page);
    tapCell(page, 0, 'S2');
    if (!status(page).includes('Launcher')) home(page);
  }
  console.log('DONE');
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
