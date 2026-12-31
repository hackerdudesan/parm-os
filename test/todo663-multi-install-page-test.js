'use strict';
/*
 * ToDo 663: Install accepts several .prc/.pdb files at once.
 * They install strictly in picker order, one failure does not stop
 * the rest, the final status lists every file's result, and an
 * application launches only after the whole batch is in (and only
 * when every file succeeded, so errors stay visible). A single
 * pick keeps the old behaviour. Harness mirrors
 * same-creator-install-page-test.js (synthetic LiteApp/LiteData
 * pair, same creator).
 */
const fs = require('fs');
const vm = require('vm');
const BASE = __dirname + '/../';
const html = fs.readFileSync(BASE + 'index.html', 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);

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
  for (let s = 0; s < 40; s++) { page.pump(1); const st = status(page); if (!seen.length || seen[seen.length - 1] !== st) seen.push(st); if (st.startsWith('アプリ: LiteApp')) break; }
  return seen;
}
function home(page) { page.byId['btn-home'].fire('pointerdown'); page.pump(20); }
function storedApps(storage, idb) {
  const rec = idb && idb._stores.get('apps') && idb._stores.get('apps').get('userApps');
  if (rec) return rec.apps.map(a => ({ name: a.name, creator: a.creator, b64: Buffer.from(a.bytes).toString('base64') }));
  const raw = storage.getItem('parmos.apps.v1');
  if (!raw) return null;
  try { return JSON.parse(raw).apps; } catch (e) { return null; }
}


const prcBytes = Buffer.from(fs.readFileSync(BASE + 'testapp/MinTest.prc'));
prcBytes.fill(0, 0, 32); prcBytes.write('LiteApp', 0, 'ascii'); prcBytes.write('Lite', 64, 'ascii');
const pdbBytes = (() => {
  const b = Buffer.alloc(78 + 8 + 4);
  b.write('LiteData', 0, 'ascii');
  b.write('Data', 60, 'ascii');
  b.write('Lite', 64, 'ascii');
  b.writeUInt16BE(1, 76);
  b.writeUInt32BE(86, 78);
  b[85] = 1;
  b.write('DATA', 86, 'ascii');
  return b;
})();
const badBytes = Buffer.from('this is not a Palm OS file at all........');
const names = (storage, idb) => (storedApps(storage, idb) || []).map(a => a.name + '/' + a.creator);
const bothStored = (storage, idb) => names(storage, idb).some(n => n.startsWith('LiteData/')) && names(storage, idb).some(n => n.startsWith('LiteApp/'));
async function installMulti(page, list) {
  page.prcFile.files = list.map(([bytes, name]) => stubFile(bytes, name));
  page.prcFile.fire('change', {});
  await flush();
  return page.byId['app-status'].textContent;
}

(async () => {
  check('picker allows multiple .prc/.pdb files',
    /<input type="file" id="prc-file" multiple accept="\.prc,\.pdb"/.test(html));

  // ===== A: bad + prc + pdb in one pick: rest still install,
  // per-file results listed, app NOT launched over the error =====
  {
    const storage = makeStorage();
    const page = makePage(storage);
    page.pump(20);
    const st = await installMulti(page, [
      [badBytes, 'photo.png'], [prcBytes, 'LiteApp.prc'], [pdbBytes, 'LiteData.pdb']]);
    check('A: summary counts 2 of 3', st.split('\n')[0].includes('3件中2件'), st.split('\n')[0]);
    check('A: bad file error listed', st.includes('インストールできませんでした') && st.includes('photo.png'), st);
    check('A: app result listed', st.includes('アプリをインストールしました: LiteApp'), st);
    check('A: database result listed', st.includes('データベースをインストールしました: LiteData'), st);
    check('A: both good files persist', bothStored(storage, page.idb), JSON.stringify(names(storage, page.idb)));
    check('A: app not launched while an error is shown',
      !status(page).startsWith('アプリ: LiteApp'), status(page));
  }

  // ===== B: prc + pdb all good: both in, then the app launches =====
  {
    const storage = makeStorage();
    const page = makePage(storage);
    page.pump(20);
    await installMulti(page, [[prcBytes, 'LiteApp.prc'], [pdbBytes, 'LiteData.pdb']]);
    check('B: both files persist', bothStored(storage, page.idb), JSON.stringify(names(storage, page.idb)));
    page.pump(10);
    check('B: app launches after the batch', status(page).startsWith('アプリ: LiteApp'), status(page));
  }

  // ===== C: strictly sequential -- the second file is not
  // installed while the first is still being read =====
  {
    const storage = makeStorage();
    const page = makePage(storage);
    page.pump(20);
    let release;
    const slow = { name: 'LiteData.pdb', size: pdbBytes.length,
      arrayBuffer: () => new Promise(r => { release = () =>
        r(pdbBytes.buffer.slice(pdbBytes.byteOffset, pdbBytes.byteOffset + pdbBytes.byteLength)); }) };
    page.prcFile.files = [slow, stubFile(prcBytes, 'LiteApp.prc')];
    page.prcFile.fire('change', {});
    await flush();
    check('C: nothing installed while first file is pending',
      (storedApps(storage, page.idb) || []).length === 0,
      JSON.stringify(names(storage, page.idb)));
    release();
    await flush();
    check('C: both installed once the first completes',
      bothStored(storage, page.idb), JSON.stringify(names(storage, page.idb)));
  }

  // ===== D: single pick keeps the old behaviour =====
  {
    const storage = makeStorage();
    const page = makePage(storage);
    page.pump(20);
    const stBad = await install(page, badBytes, 'photo.png');
    check('D: single bad file shows the old rejection',
      stBad.includes('インストールできませんでした') && !stBad.includes('件中'), stBad.split('\n')[0]);
    const stDb = await install(page, pdbBytes, 'LiteData.pdb');
    check('D: single pdb shows the old database line',
      stDb.startsWith('データベースをインストールしました'), stDb.split('\n')[0]);
    await install(page, prcBytes, 'LiteApp.prc');
    page.pump(10);
    check('D: single prc auto-launches as before',
      status(page).startsWith('アプリ: LiteApp'), status(page));
  }

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
