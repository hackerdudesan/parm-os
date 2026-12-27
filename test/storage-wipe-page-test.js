'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/PiledCard.prc');
/*
 * Page-level pin test for the storage wipe (§4-119, user request
 * 2026-12-02): the wipe -- since ToDo 3 the 開発メニュー dialog's
 * "ハードリセット" item (formerly the ⋯ menu's "ストレージ初期化
 * （バックアップは残ります）") -- is a recovery path for a device
 * whose saved storage is so corrupt that nothing launches anymore.
 *
 * Design under test (see template.html):
 *   - The wipe is PAGE-ONLY: it never reads the emulator's state
 *     and never parses the saved values, so it works even when
 *     parmos.dbs.v1 / parmos.apps.v1 are unparseable garbage.
 *   - It removes EVERY localStorage key with the "parmos." prefix
 *     (dbs, apps, errlog, evt60, depth, sysprefs) and nothing else;
 *     unrelated keys survive.
 *   - The IndexedDB backup slots ("parmos-backups") are a separate
 *     storage engine and are NOT touched: after the wipe a slot can
 *     still be restored.
 *   - Confirmation is the shared in-page modal dialog (ToDo 3;
 *     confirm() is blocked in the sandboxed iframe): the item --
 *     ハードリセット in the 開発メニュー dialog -- opens the
 *     dialog (whose message notes the backups survive and can be
 *     restored afterwards); キャンセル changes nothing, only
 *     実行する executes.
 *   - Execution freezes every saver (restorePending for saveDbs,
 *     wipePending for the error log / sysprefs / user-apps savers)
 *     BEFORE reloading, so the outgoing instance's pagehide /
 *     autosave flushes cannot resurrect the deleted keys.
 *
 * Harness mirrors backup-restore-page-test (built index.html in a
 * vm with a DOM stub, Map-backed localStorage with key()/length,
 * in-memory fake IndexedDB, location stub counting reloads).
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

// ---------- DOM / browser stubs (mirrors backup-restore-page-test) ----------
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
  fire(t, ev) { ev = ev || {}; ev.preventDefault = ev.preventDefault || (() => {}); const origStop = ev.stopPropagation; ev.stopPropagation = () => { ev._stopped = true; if (origStop) origStop(); }; ev.target = this; (this.listeners[t] || []).slice().forEach(fn => fn(ev)); return ev; }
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

// ---------- in-memory fake IndexedDB (mirrors backup-restore-page-test) ----------
function makeFakeIdb() {
  const stores = new Map();
  const newReq = () => ({ result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null });
  const complete = (r, value) => { Promise.resolve().then(() => { r.result = value; if (r.onsuccess) r.onsuccess(); }); };
  const db = {
    objectStoreNames: { contains: (n) => stores.has(n) },
    createObjectStore: (n) => { if (!stores.has(n)) stores.set(n, new Map()); },
    transaction: (name) => ({
      objectStore: (n) => ({
        getAll: () => { const r = newReq(); complete(r, [...stores.get(n).values()]); return r; },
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
  mk('button', 'mi-wipe-pim'); mk('button', 'mi-backup'); mk('button', 'mi-wipe'); mk('button', 'mi-dev');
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
  const confirmCalls = [];
  let reloadCount = 0;
  const sandbox = {
    // Synthetic performance clock: without one, cpu.run ignores the
    // page's 25 ms frame budget and every pump() runs the full
    // 400,000-step ceiling. Advancing 1 ms per now() call runs a
    // deterministic 25 blocks x 512 steps per frame (the budget path
    // a real browser takes); assertions are unchanged.
    console, performance: (() => { let t = 0; return { now: () => (t += 1) }; })(), atob, btoa, JSON, Math, Date, Promise, Uint8Array, Array, Object, String, Number, Boolean, RegExp, Error, TypeError, Map, Set, Symbol, parseInt, parseFloat, isNaN, isFinite, undefined,
    document: documentStub,
    localStorage: storage,
    indexedDB: idb,
    confirm: (msg) => { confirmCalls.push(String(msg)); return true; },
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
  const fireDocClick = () => { (docListeners['click'] || []).slice().forEach(fn => fn({ preventDefault: () => {}, stopPropagation: () => {} })); };
  return { byId, canvas, kb, pump, fireInterval, fireDocClick, prcFile, confirmCalls, reloads: () => reloadCount };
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

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
function strBytes(s) { const out = []; for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xFF); return out; }
function dbsSnapshot(marker) {
  const db = {
    name: 'GameDB', type: 'DATA', creator: 'GAME', resourceDb: false, appInfo: null, sortInfo: null,
    records: [{ attr: 0, uniqueID: 50, data: b64(strBytes(marker + '\0')) }],
  };
  return JSON.stringify({ v: 1, dbs: [db], prefs: {} });
}
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const clickReal = (page, btn) => { const ev = btn.click(); if (!ev._stopped) page.fireDocClick(); };
const status = (page) => page.byId['app-status'].textContent;
const WIPE_LABEL = 'ハードリセット';
const confirmVisible = (page) => page.byId['confirm-dialog'].style.display !== 'none';
const confirmMsg = (page) => page.byId['confirm-msg'].textContent;
// The full hard-reset path through the dialogs: 開発メニュー item
// in the dev dialog, then 実行する in the confirmation dialog.
const wipeViaDialog = (page) => { clickReal(page, page.byId['mi-wipe']); clickReal(page, page.byId['confirm-ok']); };
const PARMOS_KEYS = ['parmos.dbs.v1', 'parmos.apps.v1', 'parmos.errlog.v1', 'parmos.evt60.v1', 'parmos.depth.v1', 'parmos.sysprefs.v1'];
function penDown(page, x, y) { page.canvas.fire('pointerdown', { clientX: x, clientY: y }); }
function penUp(page, x, y) { page.canvas.fire('pointerup', { clientX: x, clientY: y }); }
function tapAt(page, x, y) { penDown(page, x, y); page.pump(3); penUp(page, x, y); page.pump(5); }
const rows = (page) => page.byId['backup-slots'].children;
const rowLabel = (page, n) => rows(page)[n - 1].children[0].textContent;
const backupBtn = (page, n) => rows(page)[n - 1].children[1];
const restoreBtn = (page, n) => rows(page)[n - 1].children[2];

(async () => {
  check('built page has the storage-wipe menu item',
    html.includes('id="mi-wipe"') && html.includes(WIPE_LABEL));

  // ---------- scenario A: completely corrupt saved storage ----------
  const storage = makeStorage();
  storage.setItem('parmos.dbs.v1', '## not json at all ##');
  storage.setItem('parmos.apps.v1', '{{{broken');
  storage.setItem('parmos.errlog.v1', 'junk');
  storage.setItem('parmos.evt60.v1', '0');
  storage.setItem('parmos.depth.v1', '1');
  storage.setItem('parmos.sysprefs.v1', 'junk');
  storage.setItem('unrelated.key', 'keep-me');
  const idbA = makeFakeIdb();
  const pageA = makePage(storage, idbA);
  pageA.pump(40);
  check('A: page boots to the Launcher despite corrupt storage',
    status(pageA).startsWith('アプリ: Launcher'), status(pageA).split('\n')[0]);
  clickReal(pageA, pageA.byId['mi-dev']);
  check('A: 開発メニュー item opens the developer dialog',
    pageA.byId['dev-dialog'].style.display !== 'none');
  clickReal(pageA, pageA.byId['mi-wipe']);
  check('A: ハードリセット opens the confirmation dialog',
    confirmVisible(pageA) && confirmMsg(pageA).includes('ハードリセットしますか'), confirmMsg(pageA));
  check('A: the dialog promises the backups survive and can be restored',
    confirmMsg(pageA).includes('バックアップは残り') &&
    confirmMsg(pageA).includes('復元できます'), confirmMsg(pageA));
  check('A: dialog-open wipe changed nothing and did not reload',
    storage.getItem('parmos.dbs.v1') === '## not json at all ##' && pageA.reloads() === 0);
  clickReal(pageA, pageA.byId['confirm-cancel']);
  check('A: cancelling closes the dialog and still changes nothing',
    !confirmVisible(pageA) && pageA.reloads() === 0 &&
    storage.getItem('parmos.dbs.v1') === '## not json at all ##');

  wipeViaDialog(pageA);
  await flush(); // the IndexedDB apps-record delete lands first (ToDo 222)
  check('A: confirmed wipe executes exactly one reload', pageA.reloads() === 1, pageA.reloads() + ' reloads');
  check('A: every parmos.* key is gone',
    PARMOS_KEYS.every(k => storage.getItem(k) === null),
    PARMOS_KEYS.filter(k => storage.getItem(k) !== null).join(','));
  check('A: unrelated keys survive', storage.getItem('unrelated.key') === 'keep-me');
  pageA.fireInterval(700);
  pageA.fireInterval(60000);
  check('A: the outgoing instance cannot resurrect keys (savers frozen)',
    PARMOS_KEYS.every(k => storage.getItem(k) === null),
    PARMOS_KEYS.filter(k => storage.getItem(k) !== null).join(','));
  check('A: no confirm() used', pageA.confirmCalls.length === 0);

  const pageA2 = makePage(storage, idbA);
  pageA2.pump(40);
  check('A: after the wipe the page boots clean to the Launcher',
    status(pageA2).startsWith('アプリ: Launcher') && !status(pageA2).startsWith('読み込みエラー'),
    status(pageA2).split('\n')[0]);

  // ---------- scenario B: a backup slot survives the wipe ----------
  const storageB = makeStorage();
  storageB.setItem('parmos.dbs.v1', dbsSnapshot('KEEP-ME'));
  storageB.setItem('parmos.evt60.v1', '0');
  const idbB = makeFakeIdb();
  const pageB = makePage(storageB, idbB);
  pageB.pump(60);
  pageB.byId['mi-backup'].click();
  await flush();
  clickReal(pageB, backupBtn(pageB, 1));
  await flush();
  const slot1 = idbB._stores.get('slots') && idbB._stores.get('slots').get(1);
  // The backup captures the live export of the seeded snapshot, so
  // compare against the record's own bytes (and the marker payload),
  // not against the seed string byte-for-byte.
  check('B: backup to slot 1 stored', !!slot1 && typeof slot1.dbs === 'string' &&
    slot1.dbs.includes(b64(strBytes('KEEP-ME\0'))), slot1 && String(slot1.dbs).slice(0, 120));
  // Later state drifts (and partially corrupts) before the wipe.
  storageB.setItem('parmos.dbs.v1', dbsSnapshot('CHANGED'));
  storageB.setItem('parmos.apps.v1', JSON.stringify({ v: 1, apps: [] }));

  wipeViaDialog(pageB);
  await flush();
  check('B: wipe executed with one reload', pageB.reloads() === 1);
  check('B: live keys are gone after the wipe',
    storageB.getItem('parmos.dbs.v1') === null && storageB.getItem('parmos.apps.v1') === null);
  const slot1After = idbB._stores.get('slots').get(1);
  check('B: backup slot 1 survived the wipe untouched',
    !!slot1After && slot1After.savedAt === slot1.savedAt && slot1After.dbs === slot1.dbs);

  const pageB2 = makePage(storageB, idbB);
  pageB2.pump(60);
  pageB2.byId['mi-backup'].click();
  await flush();
  check('B: after the wipe the panel still lists slot 1 as occupied',
    rows(pageB2).length === 5 && !rowLabel(pageB2, 1).includes('（空き）'), rowLabel(pageB2, 1));
  clickReal(pageB2, restoreBtn(pageB2, 1));
  await flush();
  clickReal(pageB2, pageB2.byId['confirm-ok']);
  await flush();
  check('B: the surviving backup restores after the wipe',
    storageB.getItem('parmos.dbs.v1') === slot1.dbs && pageB2.reloads() === 1);

  // ---------- scenario C: normal state, installed app removed ----------
  const storageC = makeStorage();
  const piled = fs.readFileSync(BASE + 'testapp/PiledCard.prc');
  storageC.setItem('parmos.apps.v1', JSON.stringify({
    v: 1,
    apps: [{ name: 'PiledCard', creator: 'PILD', b64: piled.toString('base64') }],
  }));
  const idbC = makeFakeIdb();
  const pageC = makePage(storageC, idbC);
  pageC.pump(40);
  tapAt(pageC, 79, 37); // PiledCard grid entry 1 (DALauncher, PiledCard, Prefs; PIM download apps, ToDo 604)
  pageC.pump(20);
  check('C: installed app launches before the wipe',
    status(pageC).startsWith('アプリ: PiledCard'), status(pageC).split('\n')[0]);
  pageC.byId['btn-home'].fire('pointerdown');
  pageC.pump(20);
  await flush(); // boot migration: legacy key -> IndexedDB record
  check('C: boot migrated the installed app to IndexedDB and removed the legacy key',
    storageC.getItem('parmos.apps.v1') === null &&
    !!(idbC._stores.get('apps') && idbC._stores.get('apps').get('userApps')));
  wipeViaDialog(pageC);
  await flush();
  check('C: wipe removed the installed-apps record from IndexedDB',
    !(idbC._stores.get('apps') && idbC._stores.get('apps').get('userApps')) &&
    storageC.getItem('parmos.apps.v1') === null);
  const pageC2 = makePage(storageC, idbC);
  pageC2.pump(40);
  check('C: after the wipe the Launcher boots with bundled apps only',
    status(pageC2).startsWith('アプリ: Launcher'), status(pageC2).split('\n')[0]);

  console.log(failures === 0 ? '\nALL PASS' : '\n' + failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('ERROR', e); process.exit(1); });
