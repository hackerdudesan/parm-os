'use strict';
/*
 * Page-level test for the Reset fix (§4-73, user report 2026-11-28:
 * "Reset機能がちゃんと動作していない").
 *
 * Requirements: (1) a reset must never destroy the stored snapshot
 * (parmos.dbs.v1 / parmos.apps.v1 stay byte-identical); (2) after a
 * reset Parm OS must reliably boot to the Launcher, from every
 * state.
 *
 * The old doReset relaunched the SAME app (lastPrc) through
 * startApp -- whose first step flushes the outgoing instance's
 * in-memory databases over the stored snapshot. So resetting a
 * halted app (fatal stop) re-ran it into the same wall, and
 * the flush could overwrite the last good snapshot with a hung
 * app's state. The fix: doReset drops the instance with NO flush
 * (startApp's skipFlush) and boots the Launcher from the stored
 * snapshot. Unsaved in-memory changes are lost, as on hardware.
 *
 * Scenario (black-box through the real page, like the other page
 * tests):
 *   1. From the Launcher: reset -> still the Launcher, storage
 *      byte-identical across the click.
 *   2. From a HALTED app (the synthetic FatalTest app calls
 *      SysFatalAlert at boot and fatal-stops, §4-60; until §4-97
 *      MiniGolf filled this role via the §4-61 SysGetTrapAddress
 *      stop, but $A093 is implemented now and MiniGolf boots
 *      normally): the stored snapshot is then replaced
 *      behind the page's back (diverged); reset -> the diverged
 *      bytes survive the click exactly (the old flush would have
 *      overwritten them with the halted instance's export) and the
 *      Launcher boots (the old code relaunched the halted app).
 *   3. From a running app (Memo Pad): reset -> Launcher, storage
 *      untouched.
 *   4. From a modal alert (To Do "Select Item" FrmAlert, §4-52):
 *      reset -> Launcher, storage untouched. (The modal lives
 *      entirely inside the dropped PalmOS instance.)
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

// ---------- DOM / browser stubs (mirrors pim-wipe-page-test) ----------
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
  mk('button', 'mi-reset'); mk('button', 'mi-panel'); mk('button', 'mi-evt60'); mk('button', 'mi-depth'); mk('button', 'mi-install');
  mk('button', 'mi-wipe-pim'); mk('button', 'mi-backup'); mk('button', 'mi-dev');
  mk('div', 'dev-dialog'); mk('button', 'dev-close');
  mk('div', 'backup-dialog'); mk('button', 'backup-close');
  mk('div', 'confirm-dialog'); mk('p', 'confirm-msg'); mk('button', 'confirm-ok'); mk('button', 'confirm-cancel');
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
  let reloadCount = 0;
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
    confirm: () => true,
    location: { reload: () => { reloadCount++; } },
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
  return { byId, canvas, kb, pump, fireInterval, reloads: () => reloadCount };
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

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
function strBytes(s) { const out = []; for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xFF); return out; }
function dbsSnapshot(marker) {
  const db = {
    name: 'GameDB', type: 'DATA', creator: 'GAME', resourceDb: false, appInfo: null, sortInfo: null,
    records: [{ attr: 0, uniqueID: 50, data: b64(strBytes(marker + '\0')) }],
  };
  return JSON.stringify({ v: 1, dbs: [db], prefs: {} });
}

const status = (page) => page.byId['app-status'].textContent;
const errLog = (page) => page.byId['err-log'].textContent;
function tapAt(page, x, y) {
  page.canvas.fire('pointerdown', { clientX: x, clientY: y });
  page.pump(3);
  page.canvas.fire('pointerup', { clientX: x, clientY: y });
  page.pump(5);
}
function regionInk(page, x0, y0, x1, y1) {
  const img = page.canvas._lastImage;
  if (!img) return 0;
  let ink = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * 160 + x) * 4;
    if (img.data[i] < 100 && img.data[i + 1] < 100 && img.data[i + 2] < 100) ink++;
  }
  return ink;
}
// Click ソフトリセット: since ToDo 3 the reset confirms through
// the modal dialog first. Assert the dialog opens with storage
// untouched, that cancelling leaves the current state running,
// and that confirming runs the reset with the stored snapshot
// byte-identical (the reset itself must not write storage at
// all), then that the Launcher is up.
function resetAndCheck(page, storage, label) {
  const dbsBefore = storage.getItem('parmos.dbs.v1');
  const appsBefore = storage.getItem('parmos.apps.v1');
  const statusBefore = status(page);
  page.byId['mi-reset'].click();
  check(label + ': reset click opens the confirmation dialog',
    page.byId['confirm-dialog'].style.display !== 'none' &&
    page.byId['confirm-msg'].textContent.includes('ソフトリセットしますか'),
    page.byId['confirm-msg'].textContent);
  check(label + ': storage byte-identical with the dialog open',
    storage.getItem('parmos.dbs.v1') === dbsBefore && storage.getItem('parmos.apps.v1') === appsBefore);
  page.byId['confirm-cancel'].click();
  page.pump(10);
  check(label + ': cancelling the reset keeps the current state',
    status(page).split('\n')[0] === statusBefore.split('\n')[0], status(page).split('\n')[0]);
  page.byId['mi-reset'].click();
  page.byId['confirm-ok'].click();
  check(label + ': storage byte-identical across the confirmed reset',
    storage.getItem('parmos.dbs.v1') === dbsBefore && storage.getItem('parmos.apps.v1') === appsBefore);
  page.pump(60);
  check(label + ': Launcher is running after reset',
    status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);
}

(async () => {
  const storage = makeStorage();
  // The halted-app fixture: a synthetic app that SysFatalAlerts at
  // boot (testapp/fataltest.asm, assembled here like the other
  // synthetic apps). Until §4-97 this role was MiniGolf's, via the
  // §4-61 SysGetTrapAddress stop; $A093 is implemented now.
  const { assembleWithSymbols } = require(BASE + 'asm68k.js');
  const { wrapPrc } = require(BASE + 'testapp/make-prc.js');
  const { APP_BASE } = require(BASE + 'prcloader.js');
  const ftAsm = assembleWithSymbols(fs.readFileSync(BASE + 'testapp/fataltest.asm', 'utf8'));
  const fatalPrc = wrapPrc('FatalTest', 'FTST', [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: ftAsm.bytes.slice(APP_BASE) },
  ]);
  // ToDo 604: Memo2/ToDo2 are initial download apps, so seed
  // them as already-downloaded user apps for the PIM-button
  // scenarios below.
  const downloadedPim = [
    ['MemoPad', 'memo', 'MemoPad.prc'],
    ['ToDoList', 'todo', 'ToDo.prc'],
  ].map(([name, creator, file]) => ({
    name, creator,
    b64: fs.readFileSync(BASE + 'bundleApp/' + file).toString('base64'),
  }));
  storage.setItem('parmos.apps.v1', JSON.stringify({
    v: 1, apps: [
      { name: 'FatalTest', creator: 'FTST', b64: Buffer.from(fatalPrc).toString('base64') },
      ...downloadedPim,
    ],
  }));
  storage.setItem('parmos.dbs.v1', dbsSnapshot('BASE'));
  storage.setItem('parmos.evt60.v1', '1');

  const page = makePage(storage);
  page.pump(60);
  page.fireInterval(700); // flush any boot autosave before measuring
  check('boot: Launcher auto-started', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);

  // ---------- 1. reset from the Launcher ----------
  resetAndCheck(page, storage, 'from Launcher');

  // ---------- 2. reset from a halted app (§4-60 fatal stop) ----------
  tapAt(page, 79, 37); // FatalTest cell (only user app; entry 1 = row 0, col 1; PIM download apps, ToDo 604)
  let halted = false;
  for (let i = 0; i < 60 && !halted; i++) { page.pump(10); halted = errLog(page).includes('FatalTest deliberate fatal alert'); }
  check('FatalTest launched', status(page).startsWith('アプリ: FatalTest'), status(page).split('\n')[0]);
  check('FatalTest fatal-stopped on its own SysFatalAlert (§4-60)', halted, errLog(page).split('\n')[0] || '(no log)');
  // Diverge the stored snapshot behind the halted instance's back:
  // the stored bytes are now the "last good" ones and the instance's
  // in-memory export differs. The old reset flushed the instance
  // over them; the fix must leave them exactly as they are.
  storage.setItem('parmos.dbs.v1', dbsSnapshot('DIVERGED'));
  resetAndCheck(page, storage, 'from halted FatalTest');
  check('diverged snapshot survived the reset byte-for-byte',
    storage.getItem('parmos.dbs.v1') === dbsSnapshot('DIVERGED'));

  // ---------- 3. reset from a running app (Memo Pad) ----------
  page.byId['pim-memo'].fire('pointerdown');
  page.byId['pim-memo'].fire('pointerup'); // the launch fires on pointerup
  page.pump(40);
  check('Memo Pad launched', status(page).startsWith('アプリ: MemoPad'), status(page).split('\n')[0]); // §4-87: replacement app name
  resetAndCheck(page, storage, 'from Memo Pad');

  // ---------- 4. reset from a modal alert (To Do, §4-52) ----------
  page.byId['pim-todo'].fire('pointerdown');
  page.byId['pim-todo'].fire('pointerup');
  page.pump(40);
  check('To Do launched', status(page).startsWith('アプリ: ToDoList'), status(page).split('\n')[0]); // §4-87: replacement app name
  const inkBefore = regionInk(page, 10, 50, 150, 120);
  tapAt(page, 54, 153); // Details... with no record selected -> FrmAlert "Select Item"
  page.pump(20);
  const inkAfter = regionInk(page, 10, 50, 150, 120);
  check('modal alert is up (ink jump in the alert region)', inkAfter > inkBefore + 300, inkBefore + ' -> ' + inkAfter);
  resetAndCheck(page, storage, 'from modal alert');

  check('no page reload was used anywhere', page.reloads() === 0);

  console.log(failures === 0 ? '\nALL PASS' : '\n' + failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('ERROR', e); process.exit(1); });
