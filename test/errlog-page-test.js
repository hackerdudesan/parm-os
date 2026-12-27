'use strict';
/*
 * Page-level smoke test for the Parm OS error log (display + record).
 * Loads the BUILT index.html's scripts into a vm context with a DOM
 * stub and a Map-backed localStorage, then drives the real page:
 *   1. Fresh boot: the error badge (in the HOME/MENU/⋯ row) is hidden
 *      and the PRC panel's error log shows the empty message.
 *   2. Install a synthetic .prc whose code calls the unimplemented
 *      trap $A346 three times and exits: one deduped entry (count 3,
 *      creator 'ERRT') lands in localStorage parmos.errlog.v1, the
 *      badge appears with the count, and the panel list shows it.
 *   3. "Reload" (fresh context, same localStorage): the badge and the
 *      list still show the error -- the log survives the reload.
 *   4. The clear button empties the list, hides the badge and removes
 *      the localStorage key.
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

// ---------- DOM / browser stubs ----------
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

function makePage(storage) {
  const byId = {};
  const mk = (tag, id, cls) => { const e = new El(tag, id); if (cls) cls.split(' ').forEach(c => e.classList.add(c)); byId[id] = e; return e; };
  // ids/classes mirror template.html
  const canvas = mk('canvas', 'lcd');
  mk('button', 'btn-home'); mk('button', 'btn-menu'); mk('button', 'btn-more');
  mk('div', 'more-menu', 'dropdown');
  mk('button', 'mi-reset'); mk('button', 'mi-panel'); mk('button', 'mi-evt60'); mk('button', 'mi-depth'); mk('button', 'mi-install'); mk('button', 'mi-wipe-pim'); mk('button', 'mi-backup'); mk('button', 'mi-reset-address');
  mk('button', 'err-badge', 'err-badge');
  mk('button', 'pim-date'); mk('button', 'pim-addr'); mk('button', 'pim-todo'); mk('button', 'pim-memo');
  mk('button', 'rocker-up'); mk('button', 'rocker-down');
  const kb = mk('div', 'kb');
  const toggleables = [mk('p', '', 'sub toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel note toggleable'), mk('div', 'backup-panel', 'panel toggleable')]; mk('div', 'backup-slots'); mk('p', 'backup-msg');
  mk('button', 'btn-run'); mk('button', 'btn-step');
  const selSpeed = mk('select', 'sel-speed'); selSpeed.value = '400000';
  mk('pre', 'regs'); mk('pre', 'app-status');
  mk('button', 'btn-clear-errlog'); mk('pre', 'err-log');
  mk('button', 'btn-reset-address');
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
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    _map: map,
  };
}

// A minimal .prc (documented container format) whose code 1 calls the
// unimplemented trap $A346 (SysReserved1, reserved -- deliberately
// left unimplemented; was SerialDispatch $A367 until ToDo 593) three times, then RTSes into the loader's exit
// sentinel. (Was $A18F FrmSetCategoryLabel until that trap was
// implemented on 2026-11-24 for Address Book.)
function buildErrTestPrc() {
  const code = new Uint8Array([0xA3, 0x46, 0xA3, 0x46, 0xA3, 0x46, 0x4E, 0x75]);
  const name = 'ErrTest', creator = 'ERRT';
  const headerLen = 78 + 10;
  const out = new Uint8Array(headerLen + code.length);
  const w16 = (o, v) => { out[o] = (v >> 8) & 0xFF; out[o + 1] = v & 0xFF; };
  const w32 = (o, v) => { out[o] = (v >>> 24) & 0xFF; out[o + 1] = (v >>> 16) & 0xFF; out[o + 2] = (v >>> 8) & 0xFF; out[o + 3] = v & 0xFF; };
  for (let i = 0; i < name.length; i++) out[i] = name.charCodeAt(i);
  w16(0x20, 1); w16(0x22, 1);
  out.set([0x61, 0x70, 0x70, 0x6C], 0x3C); // type 'appl'
  for (let i = 0; i < 4; i++) out[0x40 + i] = creator.charCodeAt(i);
  w16(0x4C, 1);
  out.set([0x63, 0x6F, 0x64, 0x65], 78); // 'code'
  w16(78 + 4, 1);
  w32(78 + 6, headerLen);
  out.set(code, headerLen);
  return out;
}

(async () => {
  const storage = makeStorage();
  // ---------- page 1: fresh ----------
  let page = makePage(storage);
  page.pump(30);
  check('fresh boot: error badge hidden', page.byId['err-badge'].style.display === 'none',
    'display=' + page.byId['err-badge'].style.display);
  check('fresh boot: error log shows the empty message',
    page.byId['err-log'].textContent === 'エラーは記録されていません', page.byId['err-log'].textContent);

  // ---------- firmware runtime mode retired (2026-12-09) ----------
  check('built page has no firmware runtime items',
    !html.includes('id="mi-back-fw"') && !html.includes('id="mi-back-os"') &&
    !html.includes('id="btn-back-fw"') &&
    !html.includes('ファームウェア起動') && !html.includes('Parm OSに戻る'));
  check('boot goes straight to Parm OS (status shows the running app)',
    page.byId['app-status'].textContent.startsWith('アプリ: '),
    page.byId['app-status'].textContent.split('\n')[0]);

  // ---------- install the error-producing .prc ----------
  const bytes = buildErrTestPrc();
  const fakeFile = { name: 'ErrTest.prc', size: bytes.length, arrayBuffer: () => Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)) };
  page.prcFile.files = [fakeFile];
  page.prcFile.fire('change');
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  page.pump(40); // the app runs, hits the trap 3x, exits, back to launcher
  page.fireInterval(700); // debounced error-log flush
  page.pump(5);
  const raw = storage.getItem('parmos.errlog.v1');
  const stored = raw ? JSON.parse(raw) : null;
  check('error log persisted to localStorage', !!stored && stored.v === 1 && stored.entries.length === 1,
    raw ? raw.slice(0, 120) : 'none');
  const e0 = stored && stored.entries[0];
  check('stored entry is the deduped trap hit (count 3, creator ERRT)',
    !!e0 && e0.kind === 'trap' && e0.count === 3 && e0.creator === 'ERRT' && e0.trap === 0xA346,
    JSON.stringify(e0));
  check('badge visible with the entry count',
    page.byId['err-badge'].style.display !== 'none' && page.byId['err-badge'].textContent.includes('1'),
    page.byId['err-badge'].textContent);
  check('panel list shows the entry (kind label + detail)',
    page.byId['err-log'].textContent.includes('未実装トラップ') && !!e0 && page.byId['err-log'].textContent.includes(e0.detail),
    page.byId['err-log'].textContent.split('\n')[0]);

  // ---------- page 2: reload with the same storage ----------
  page = makePage(storage);
  page.pump(30);
  check('after reload: badge still visible', page.byId['err-badge'].style.display !== 'none',
    'display=' + page.byId['err-badge'].style.display);
  check('after reload: list still shows the entry',
    !!e0 && page.byId['err-log'].textContent.includes(e0.detail), page.byId['err-log'].textContent.split('\n')[0]);

  // ---------- clear ----------
  page.byId['btn-clear-errlog'].fire('click');
  page.pump(3);
  check('clear: badge hidden again', page.byId['err-badge'].style.display === 'none');
  check('clear: localStorage key removed', storage.getItem('parmos.errlog.v1') === null);
  check('clear: list back to the empty message',
    page.byId['err-log'].textContent === 'エラーは記録されていません', page.byId['err-log'].textContent);

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
