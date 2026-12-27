'use strict';
/*
 * ToDo 76 investigation, part 4 (NOT a pin test).
 * Install-path tracing from FRESH storage, using the page's real
 * install flow (#prc-file change handler -> registerAppBytes ->
 * userApps/saveUserApps -> startApp):
 *   S4 install BigClock, install a 2nd app, reload, install PNG
 *   S5 install while Datebook / BigClock is running
 *   S6 PNG installed first, then BigClock
 * Icon + launch checks after every step.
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
const pngEntry = JSON.parse(SPEC_APPS).apps[0];
const pngBytes = Buffer.from(pngEntry.b64, 'base64');
const bigBytes = Buffer.from(bigEntry.b64, 'base64');
const piledBytes = fs.readFileSync(BASE + 'testapp/PiledCard.prc');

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
    document: documentStub, localStorage: storage, indexedDB: makeIdb(), navigator: { userAgent: 'todo76-install' }, Blob: FakeBlob, File: FakeFile,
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
const status = (page) => page.byId['app-status'].textContent.split('\n')[0];
const flush = async () => { for (let i = 0; i < 30; i++) { await Promise.resolve(); await new Promise(r => setTimeout(r, 0)); } };
function tapCell(page, idx, label) {
  const col = idx % 3, row = Math.floor(idx / 3);
  const x = col * 53 + 26, y = 20 + row * 35 + 17;
  page.canvas.fire('pointerdown', { clientX: x, clientY: y });
  page.pump(1);
  page.canvas.fire('pointerup', { clientX: x, clientY: y });
  const seen = [];
  for (let s = 0; s < 16; s++) { page.pump(5); const st = status(page); if (!seen.length || seen[seen.length - 1] !== st) seen.push(st); }
  console.log(label + ' tap idx' + idx + ': ' + seen.join('  ==>  ') + ' | badge=' + JSON.stringify(page.byId['err-badge'].textContent));
  return seen[seen.length - 1];
}
function home(page, label) { page.byId['btn-home'].fire('pointerdown'); page.pump(40); console.log(label + ' HOME -> ' + status(page)); }
async function installFile(page, name, bytes, label) {
  const u8 = new Uint8Array(bytes.buffer, bytes.byteOffset || 0, bytes.byteLength);
  const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  page.prcFile.files = [{ name, size: bytes.length, arrayBuffer: () => Promise.resolve(buf) }];
  page.prcFile.fire('change', {});
  await flush();
  page.pump(30);
  console.log(label + ' install ' + name + ' -> status: ' + status(page));
}
function appsInStorage(storage) {
  const raw = storage.getItem('parmos.apps.v1');
  if (!raw) return '(none)';
  try { return JSON.parse(raw).apps.map(a => JSON.stringify(a.name) + '/' + a.creator).join('  '); } catch (e) { return '(unparseable)'; }
}

(async () => {
  // ================= S4: fresh -> BigClock -> PiledCard -> reload -> PNG =================
  console.log('===== S4 fresh storage, sequential installs');
  {
    const storage = makeStorage();
    let page = makePage(storage);
    page.pump(60);
    console.log('S4 boot: ' + status(page));
    summarizeIcons(page, 'S4 fresh icons (7 entries)', 7);
    await installFile(page, 'BigClock.prc', bigBytes, 'S4');
    home(page, 'S4');
    summarizeIcons(page, 'S4 after BigClock install (8)', 8);
    tapCell(page, 0, 'S4');
    if (!status(page).includes('Launcher')) home(page, 'S4');
    await installFile(page, 'PiledCard.prc', piledBytes, 'S4');
    home(page, 'S4');
    summarizeIcons(page, 'S4 after PiledCard install (9)', 9);
    console.log('S4 apps.v1 now: ' + appsInStorage(storage));
    page = makePage(storage); // reload
    page.pump(60);
    console.log('S4 reloaded: ' + status(page));
    summarizeIcons(page, 'S4 reloaded icons (9)', 9);
    tapCell(page, 7, 'S4'); // BigClock
    if (!status(page).includes('Launcher')) home(page, 'S4');
    await installFile(page, 'IMG_0339.png', pngBytes, 'S4');
    console.log('S4 apps.v1 now: ' + appsInStorage(storage));
    summarizeIcons(page, 'S4 icons right after PNG install, same Launcher instance (9)', 9);
    tapCell(page, 7, 'S4'); // BigClock -- forces a fresh PalmOS instance
    home(page, 'S4');
    summarizeIcons(page, 'S4 icons after first switch post-PNG (9)', 9);
    tapCell(page, 0, 'S4'); // Datebook
    page = makePage(storage); // reload with the poisoned apps.v1
    page.pump(60);
    console.log('S4 reloaded (poisoned): ' + status(page));
    summarizeIcons(page, 'S4 reloaded-poisoned icons (9)', 9);
    tapCell(page, 0, 'S4');
  }

  // ================= S5: installs while another app runs =================
  console.log('===== S5 install while another app is running');
  {
    const storage = makeStorage();
    const page = makePage(storage);
    page.pump(60);
    tapCell(page, 0, 'S5'); // Datebook running
    await installFile(page, 'BigClock.prc', bigBytes, 'S5 (Datebook was running)');
    home(page, 'S5');
    summarizeIcons(page, 'S5 icons after BigClock install (8)', 8);
    tapCell(page, 7, 'S5'); // BigClock running
    await installFile(page, 'IMG_0339.png', pngBytes, 'S5 (BigClock was running)');
    console.log('S5 still running after PNG install: ' + status(page));
    home(page, 'S5');
    summarizeIcons(page, 'S5 icons after HOME post-PNG (8)', 8);
    tapCell(page, 0, 'S5');
  }

  // ================= S6: PNG first, then BigClock =================
  console.log('===== S6 PNG installed first');
  {
    const storage = makeStorage();
    const page = makePage(storage);
    page.pump(60);
    console.log('S6 boot: ' + status(page));
    await installFile(page, 'IMG_0339.png', pngBytes, 'S6');
    summarizeIcons(page, 'S6 icons same instance (7)', 7);
    tapCell(page, 0, 'S6'); // Datebook: switch -> poisoned instance
    home(page, 'S6');
    summarizeIcons(page, 'S6 icons after switch (7)', 7);
    await installFile(page, 'BigClock.prc', bigBytes, 'S6');
    console.log('S6 apps.v1 now: ' + appsInStorage(storage));
    home(page, 'S6');
    summarizeIcons(page, 'S6 icons final (8)', 8);
    tapCell(page, 7, 'S6');
  }
  console.log('DONE');
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
