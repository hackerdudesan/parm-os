'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/doc-ascii24.prc', 'testapp/doc-mplug-bbs.prc');
/*
 * §4-118 (ToDo 67), host-page half: installing DATA files (.pdb).
 *
 * The ⋯-menu install registry used to key every installed file by
 * CREATOR and replace any entry with a matching creator. That is
 * right for applications (a newer copy replaces the installed app)
 * but wrong for data files: every DOC document carries creator
 * 'REAd', so installing a second document silently replaced the
 * first in parmos.apps.v1 -- after installing two documents, only
 * one was on the device (the user's "1件しか表示されない").
 * The handler also tried to LAUNCH every installed file, so a data
 * database produced a spurious "no code resource" launch error in
 * the error log (part of the user's ⚠ badge) and left a dead
 * instance on screen; on a real device installing a database just
 * adds it to storage.
 *
 * Pins, on the built page (same DOM-stub harness as
 * launcher-page-test):
 *   1. Installing the two genuine DOC files (creator 'REAd' both)
 *      keeps BOTH in parmos.apps.v1, under their own names.
 *   2. Each install reports "データベースをインストールしました"
 *      and writes no launch error to parmos.errlog.v1.
 *   3. Installing an application afterwards still registers and
 *      launches it (the appl path is unchanged).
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

// ---------- DOM / browser stubs (mirrors launcher-page-test) ----------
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
  return { byId, canvas, kb, pump, prcFile };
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

const status = (page) => page.byId['app-status'].textContent;
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r)); };
function stubFile(bytes, name) {
  const u8 = new Uint8Array(bytes);
  return { name, size: u8.length, arrayBuffer: () => Promise.resolve(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength)) };
}
// Returns the status line as the install handler left it. The
// frame loop only refreshes that line every 20 frames, so it is
// read here BEFORE any pump: what the handler set is what the
// user sees.
async function install(page, bytes, name) {
  page.prcFile.files = [stubFile(bytes, name)];
  page.prcFile.fire('change');
  await flush();
  return status(page);
}

(async () => {
  const storage = makeStorage();
  const page = makePage(storage);
  page.pump(40);
  check('boot: Launcher auto-started', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);

  const doc1 = fs.readFileSync(BASE + 'testapp/doc-mplug-bbs.prc');
  const doc2 = fs.readFileSync(BASE + 'testapp/doc-ascii24.prc');

  const st1 = await install(page, doc1, 'doc-mplug-bbs.prc');
  check('DOC 1 install reports a database install (no launch attempt)',
    st1.startsWith('データベースをインストールしました: m-plug BBS'), st1);
  let apps = JSON.parse(storage.getItem('parmos.apps.v1') || '{"apps":[]}');
  check('DOC 1 persisted in parmos.apps.v1', apps.apps.some(a => a.name === 'm-plug BBS'),
    apps.apps.map(a => a.name).join(','));

  const st2 = await install(page, doc2, 'doc-ascii24.prc');
  check('DOC 2 install reports a database install', st2.startsWith('データベースをインストールしました: ASCII24'),
    st2);
  apps = JSON.parse(storage.getItem('parmos.apps.v1') || '{"apps":[]}');
  check('BOTH documents persist (the second no longer replaces the first)',
    apps.apps.some(a => a.name === 'm-plug BBS') && apps.apps.some(a => a.name.startsWith('ASCII24')),
    apps.apps.map(a => a.name).join(' | '));

  const errRaw = storage.getItem('parmos.errlog.v1') || '';
  check('no launch error was logged for the data files', !errRaw.includes('アプリ起動エラー'),
    errRaw.slice(0, 120));

  const jdoc = fs.readFileSync(BASE + 'testapp/JDocReader.prc');
  await install(page, jdoc, 'JDocReader.prc');
  page.pump(30);
  check('installing an application still launches it', status(page).startsWith('アプリ: J-DOC Reader'),
    status(page).split('\n')[0]);
  apps = JSON.parse(storage.getItem('parmos.apps.v1') || '{"apps":[]}');
  check('registry now holds both documents and the app',
    apps.apps.length === 3 && apps.apps.some(a => a.creator === 'JDoc'),
    apps.apps.map(a => a.name).join(' | '));

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
