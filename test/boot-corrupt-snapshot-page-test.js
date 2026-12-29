'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/PiledCard.prc');
/*
 * Page-level pin test for the boot isolation hardening (follow-up
 * to §4-118): the saved snapshot parmos.dbs.v1 contains one database
 * whose record data is no longer valid base64 (a partially written
 * or corrupted localStorage value is enough -- atob throws on it).
 * Before the fix, PalmOS.importDataDbs threw inside the page's
 * startApp, the catch reported a load error, and the device booted
 * NOTHING -- no Launcher, no apps. Now the corrupt database is
 * skipped and logged, the good databases restore, and the Launcher
 * boots and launches apps normally.
 *
 * Harness mirrors launcher-page-test (built index.html in a vm with
 * a DOM stub and Map-backed localStorage).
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

// ---------- DOM / browser stubs (mirrors errlog-page-test) ----------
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
    // Synthetic performance clock (2026-12-10, ToDo 183/185):
    // without one, cpu.run ignores the page's 25 ms frame budget
    // and every pump() runs the full 400,000-step ceiling, making
    // frames take hundreds of ms of wall time under parallel load
    // -- long-press/drag timing then misfires and seeded-app taps
    // miss. Advancing 1 ms per now() call runs a deterministic
    // 25 blocks x 512 steps per frame (the budget path a real
    // browser takes); assertions are unchanged.
    console, performance: (() => { let t = 0; return { now: () => (t += 1) }; })(),
    atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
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
  const pumpWall = (ms) => { const end = Date.now() + ms; while (Date.now() < end) pump(1); };
  const fireInterval = (ms) => { intervals.filter(i => i.ms === ms).forEach(i => i.fn()); };
  return { byId, canvas, kb, pump, pumpWall, fireInterval, prcFile };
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

function penDown(page, x, y) { page.canvas.fire('pointerdown', { clientX: x, clientY: y }); }
function penUp(page, x, y) { page.canvas.fire('pointerup', { clientX: x, clientY: y }); }
function tapAt(page, x, y) { penDown(page, x, y); page.pump(3); penUp(page, x, y); page.pump(5); }
const status = (page) => page.byId['app-status'].textContent;

(async () => {
  const storage = makeStorage();
  const piled = fs.readFileSync(BASE + 'testapp/PiledCard.prc');
  storage.setItem('parmos.apps.v1', JSON.stringify({
    v: 1,
    apps: [{ name: 'PiledCard', creator: 'PILD', b64: piled.toString('base64') }],
  }));
  const b64 = (s) => Buffer.from(s, 'latin1').toString('base64');
  storage.setItem('parmos.dbs.v1', JSON.stringify({
    v: 1,
    dbs: [
      { name: 'GoodA', type: 'DATA', creator: 'TEST', resourceDb: false, appInfo: null, sortInfo: null,
        records: [{ attr: 0, uniqueID: 11, data: b64('hello') }] },
      { name: 'BadB', type: 'DATA', creator: 'TEST', resourceDb: false, appInfo: null, sortInfo: null,
        records: [{ attr: 0, uniqueID: 12, data: '!!!not-base64!!!' }] },
      { name: 'GoodC', type: 'DATA', creator: 'TEST', resourceDb: false, appInfo: null, sortInfo: null,
        records: [{ attr: 0, uniqueID: 13, data: b64('world') }] },
    ],
    prefs: {},
  }));

  const page = makePage(storage);
  page.pump(40);
  check('boot: Launcher auto-started despite the corrupt snapshot entry',
    status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);
  check('boot: no load error reported',
    !status(page).startsWith('読み込みエラー'), status(page).split('\n')[0]);

  // Launch the seeded user app (PiledCard is grid entry 2 in
  // display-name order (ToDo 508): DALauncher, Prefs, PiledCard;
  // the PIM apps are download apps since ToDo 604), then HOME: the
  // app switch flushes the
  // error log to localStorage, where the restore failure must be
  // visible.
  tapAt(page, 79, 37);
  page.pump(20);
  check('seeded user app still launches', status(page).startsWith('アプリ: PiledCard'), status(page).split('\n')[0]);
  page.byId['btn-home'].fire('pointerdown');
  page.pump(20);
  check('HOME returns to the Launcher', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);

  const errRaw = storage.getItem('parmos.errlog.v1') || '';
  // ToDo 599-7: the saved detail is a catalog template (ja text
  // 「保存データの復元に失敗 ({name}): {detail}」), not rendered text.
  check('restore failure was recorded in the saved error log',
    errRaw.includes('"id":"os.errorLog.restoreFailed"') && errRaw.includes('"name":"BadB"'),
    errRaw.slice(0, 200));
  const dbsRaw = storage.getItem('parmos.dbs.v1') || '';
  check('good databases survived the round trip',
    dbsRaw.includes('GoodA') && dbsRaw.includes('GoodC'), dbsRaw.slice(0, 120));

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
