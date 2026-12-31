'use strict';
/*
 * Page-level test: Memo Pad state restoration across app switches
 * (user report 2026-11-24: "MemoPadを再起動すると、前に何をやって
 * いても同じメモが開きます").
 *
 * Root cause: Memo Pad writes its preferences (which memo was open)
 * ONLY from its stop routine, i.e. when it receives appStopEvent.
 * The page's PIM hardware buttons switched apps by calling startApp()
 * directly, which dropped the running app's PalmOS instance without
 * delivering appStopEvent -- so on that path the prefs were never
 * written and every relaunch restored the state of the last
 * HOME/Launcher exit, forever. The OS layer itself was fine (the
 * HOME path restored correctly all along).
 *
 * Fix: PIM-button switches now go through requestAppSwitch(), which
 * gives the running app its appStopEvent first (HOME-register edge)
 * and performs the switch in the frame loop once the app has exited,
 * exactly like the hardware application buttons.
 *
 * Scenario (all through the real page UI):
 *   1. Launcher -> [Memo PIM] -> create Jumpin/Kotlin/QQQQQQ.
 *   2. Open Bravo -> HOME -> Launcher -> [Memo PIM]: Bravo is back
 *      (the HOME path, regression anchor). Record Bravo-era prefs.
 *   3. Back to list, open Charlie -> [Date PIM] (NO HOME): the prefs
 *      flushed to localStorage must now describe Charlie, not Bravo
 *      (this is the assertion the old page failed).
 *   4. [Memo PIM]: Charlie's edit screen is back (pixel-compared
 *      against reference frames captured in this run).
 *   5. Done -> list -> [To Do PIM] -> [Memo PIM]: the LIST is back.
 *   6. Date Book / To Do / Address Book also launch via PIM buttons.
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

// ---------- DOM / browser stubs (mirrors address-reset-page-test) ----------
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
    // Synthetic performance clock (2026-12-10): without one, cpu.run
    // ignores the page's 25 ms frame budget and every pump() runs the
    // full 400,000-step ceiling; this scenario pumps ~850 frames, so
    // it took 186 s solo and timed out at the 180 s regression cap.
    // Advancing 1 ms per now() call makes each frame run a
    // deterministic 25 blocks x 512 steps (the budget path a real
    // browser takes), which is ample for every settle below and
    // brings the test to ~9 s. Assertions are unchanged.
    console, performance: (() => { let t = 0; return { now: () => (t += 1) }; })(),
    atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
    document: documentStub,
    localStorage: storage,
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
  const fireKey = (ch) => { (docListeners['keydown'] || []).slice().forEach(fn => fn({ key: ch, target: { tagName: 'BODY' }, preventDefault: () => {} })); };
  return { byId, canvas, kb, pump, fireInterval, fireKey, prcFile };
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

// ---------- driving helpers ----------
const status = (page) => page.byId['app-status'].textContent;
function pumpUntil(page, pred, max) {
  for (let i = 0; i < (max || 400); i++) { if (pred()) return true; page.pump(1); }
  return pred();
}
function tapAt(page, x, y, settle) {
  page.canvas.fire('pointerdown', { clientX: x, clientY: y });
  page.pump(8);
  page.canvas.fire('pointerup', { clientX: x, clientY: y });
  page.pump(settle || 30);
}
function pim(page, id) {
  page.byId[id].fire('pointerdown');
  page.byId[id].fire('pointerup');
}
function frameCopy(page) {
  const img = page.canvas._lastImage;
  return img ? new Uint8ClampedArray(img.data) : null;
}
function frameDiff(a, b) {
  if (!a || !b) return -1;
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
    if (d > 40) n++;
  }
  return n;
}
const MEMO_PREF_KEY = '1835363695/0'; // fourcc 'memo', id 0
function memoPrefsData(storage) {
  try {
    const s = JSON.parse(storage.getItem('parmos.dbs.v1'));
    const key = Object.keys(s.prefs || {}).find(k => k.indexOf(MEMO_PREF_KEY) === 0);
    return key ? s.prefs[key].data : null;
  } catch (e) { return null; }
}
function createMemo(page, title) {
  tapAt(page, 14, 153, 40);            // New
  tapAt(page, 30, 30, 10);             // focus the field
  for (const ch of title) { page.fireKey(ch); page.pump(4); }
  tapAt(page, 16, 153, 40);            // Done
}

(async () => {
  const storage = makeStorage();
  require('./downloaded-pim-seed').seedDownloadedPim(storage); // ToDo 604
  const page = makePage(storage);
  page.pump(40);
  check('boot: Launcher running', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);

  // ---- 1. open Memo Pad, create three memos ----
  pim(page, 'pim-memo');
  check('Memo Pad launches via PIM button', pumpUntil(page, () => status(page).includes('Memo'), 600), status(page).split('\n')[0]);
  page.pump(30);
  createMemo(page, 'Jumpin'); // ToDo 651: titles avoid default hard-key letters (a/s/d/f/e/x)
  createMemo(page, 'Kotlin');
  createMemo(page, 'QQQQQQ');
  const fList0 = frameCopy(page);

  // ---- 2. open Bravo, leave via HOME, return: Bravo restored ----
  tapAt(page, 40, 34, 50);             // row 1 = Bravo
  const fBravo = frameCopy(page);
  page.byId['btn-home'].fire('pointerdown');
  page.byId['btn-home'].fire('pointerup');
  check('HOME returns to the Launcher', pumpUntil(page, () => status(page).startsWith('アプリ: Launcher'), 600), status(page).split('\n')[0]);
  const prefsBravo = memoPrefsData(storage);
  check('prefs were written at HOME exit', !!prefsBravo);
  pim(page, 'pim-memo');
  check('Memo Pad re-opens', pumpUntil(page, () => status(page).includes('Memo'), 600));
  page.pump(30);
  const fBack1 = frameCopy(page);
  check('HOME round trip restores Bravo', frameDiff(fBack1, fBravo) <= 400, 'diff=' + frameDiff(fBack1, fBravo));
  check('... and it is not the list', frameDiff(fBack1, fList0) > 600, 'diff=' + frameDiff(fBack1, fList0));

  // ---- 3. open Charlie, leave via PIM button (no HOME) ----
  tapAt(page, 16, 153, 40);            // Done -> list
  tapAt(page, 40, 45, 50);             // row 2 = Charlie
  const fCharlie = frameCopy(page);
  // Measured calibration: same-screen re-renders differ by <= ~10 px
  // (caret), different memos' edit screens by ~170 px (title + text
  // glyphs), list-vs-edit by > 1600 px.
  check('reference frames differ (Bravo vs Charlie)', frameDiff(fBravo, fCharlie) > 100, 'diff=' + frameDiff(fBravo, fCharlie));
  pim(page, 'pim-date');
  check('Date Book launches via PIM button', pumpUntil(page, () => status(page).includes('Date'), 600), status(page).split('\n')[0]);
  check('Date Book running', status(page).includes('実行中'));
  const prefsCharlie = memoPrefsData(storage);
  check('prefs advanced to Charlie after PIM switch (no HOME)', !!prefsCharlie && prefsCharlie !== prefsBravo,
    'bravo=' + prefsBravo + ' charlie=' + prefsCharlie);

  // ---- 4. back to Memo Pad: Charlie restored ----
  pim(page, 'pim-memo');
  check('Memo Pad re-opens after PIM round trip', pumpUntil(page, () => status(page).includes('Memo'), 600));
  page.pump(30);
  const fBack2 = frameCopy(page);
  check('PIM round trip restores Charlie', frameDiff(fBack2, fCharlie) <= 400, 'diff=' + frameDiff(fBack2, fCharlie));
  check('... not Bravo', frameDiff(fBack2, fBravo) > 100 && frameDiff(fBack2, fBravo) > frameDiff(fBack2, fCharlie) * 4,
    'toBravo=' + frameDiff(fBack2, fBravo) + ' toCharlie=' + frameDiff(fBack2, fCharlie));

  // ---- 5. exit from the list: the list comes back ----
  tapAt(page, 16, 153, 40);            // Done -> list
  const fList1 = frameCopy(page);
  pim(page, 'pim-todo');
  check('To Do launches via PIM button', pumpUntil(page, () => status(page).includes('ToDoList'), 600), status(page).split('\n')[0]); // §4-87: replacement app name
  check('To Do running', status(page).includes('実行中'));
  pim(page, 'pim-memo');
  check('Memo Pad re-opens (list case)', pumpUntil(page, () => status(page).includes('Memo'), 600));
  page.pump(30);
  const fBack3 = frameCopy(page);
  check('list state restores after PIM round trip', frameDiff(fBack3, fList1) <= 400, 'diff=' + frameDiff(fBack3, fList1));

  // ---- 6. Address Book via PIM button still works ----
  pim(page, 'pim-addr');
  check('Address Book launches via PIM button', pumpUntil(page, () => status(page).includes('Address'), 600), status(page).split('\n')[0]);
  check('Address Book running', status(page).includes('実行中'));
  check('no page-level error in status', !status(page).includes('エラー'), status(page).split('\n')[2] || '');

  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
