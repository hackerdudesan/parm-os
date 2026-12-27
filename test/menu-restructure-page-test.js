'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/PiledCard.prc');
/*
 * Page-level pin test for the ⋯-menu restructure (ToDo 3, user
 * spec finalized 2026-12-04, execution ordered the same day).
 *
 * Design under test (see template.html):
 *   - The main ⋯ menu keeps ONLY, in this order: ソフトリセット
 *     (mi-reset, ex "Reset"), 画面色変更 (mi-depth), インストール
 *     (mi-install, ex ".prcをインストール"), バックアップ...
 *     (mi-backup), a separator, 初期アプリの再インストール
 *     (mi-reinstall-initial, ToDo 604), and 開発メニュー
 *     (mi-dev).
 *     (ToDo 102, 2026-12-06: 速度変更 (mi-speed) was added after
 *     画面色変更 when the speed control moved out of the details
 *     panel into this menu; its behaviour is pinned by
 *     speed-menu-page-test.)
 *   - 開発メニュー opens an in-page dialog listing: ハードリセット
 *     (mi-wipe, ex ストレージ初期化), ストレージをExport（PCのみ）
 *     (mi-export; the three split/copy display items that used to
 *     sit next to it were deleted in ToDo 94 and the survivor was
 *     renamed), 詳細情報表示 (mi-panel, ex 操作パネル -- only
 *     its entry point moved; the panels still appear below the
 *     simulator screen). (The firmware items were removed with
 *     the firmware runtime mode, user decision 2026-12-09.)
 *   - バックアップ... opens the §4-72 slot UI as a dialog (it was
 *     a page panel), with the new per-slot 削除 action.
 *   - A shared in-page confirmation dialog (confirm() is blocked
 *     in the sandboxed iframe) guards ソフトリセット, ハード
 *     リセット, バックアップのリストア, バックアップの削除 and
 *     (ToDo 87) バックアップの上書き:
 *     it appears BEFORE the action, キャンセル leaves every
 *     state untouched, 実行する executes. The deep flows are
 *     pinned by reset-page-test (soft reset), storage-wipe-page-
 *     test (hard reset) and backup-restore-page-test (restore /
 *     delete); this test pins the structure and the dialog wiring.
 *
 * Harness mirrors storage-wipe-page-test (built index.html in a
 * vm with a DOM stub, Map-backed localStorage, fake IndexedDB).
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

// ---------- structure of the built page ----------
function sliceBetween(startMark, endMark) {
  const a = html.indexOf(startMark);
  const b = html.indexOf(endMark, a + 1);
  return (a < 0 || b < 0) ? '' : html.slice(a, b);
}
function idOrder(slice, ids) {
  const pos = ids.map(id => slice.indexOf('id="' + id + '"'));
  return pos.every(p => p >= 0) && pos.every((p, i) => i === 0 || pos[i - 1] < p);
}
const menuSlice = sliceBetween('id="more-menu"', 'id="dev-dialog"');
check('main ⋯ menu holds exactly the specified entries in order (mi-speed ToDo 102, reinstall ToDo 604)',
  idOrder(menuSlice, ['mi-reset', 'mi-depth', 'mi-speed', 'mi-install', 'mi-backup', 'mi-reinstall-initial', 'mi-dev']) &&
  menuSlice.indexOf('menu-sep') > menuSlice.indexOf('id="mi-backup"') &&
  menuSlice.indexOf('menu-sep') < menuSlice.indexOf('id="mi-reinstall-initial"'));
check('main menu labels are the renamed ones',
  />ソフトリセット</.test(menuSlice) && />画面色: /.test(menuSlice) && />速度: /.test(menuSlice) &&
  />インストール</.test(menuSlice) && />バックアップ\.\.\.</.test(menuSlice) &&
  />初期アプリの再インストール</.test(menuSlice) &&
  />開発メニュー</.test(menuSlice));
check('main menu no longer holds the moved items',
  ['mi-wipe', 'mi-export', 'mi-panel', 'mi-back-fw', 'mi-back-os']
    .every(id => !menuSlice.includes('id="' + id + '"')));
check('the three split/copy Export items are gone from the whole page (ToDo 94)',
  ['mi-export-copy', 'mi-export-scoped', 'mi-export-small']
    .every(id => !html.includes('id="' + id + '"')));
const devSlice = sliceBetween('id="dev-dialog"', 'id="backup-dialog"');
check('developer dialog lists its items in order (Export/Import moved to backup, ToDo 470)',
  idOrder(devSlice, ['mi-wipe', 'mi-panel']) &&
  !devSlice.includes('id="mi-export"') && !devSlice.includes('id="mi-import"'));
check('developer dialog labels are the renamed ones',
  />ハードリセット</.test(devSlice) && />詳細情報表示</.test(devSlice));
check('firmware runtime items are gone from the whole page',
  ['mi-back-fw', 'mi-back-os', 'btn-back-fw']
    .every(id => !html.includes('id="' + id + '"')) &&
  !html.includes('ファームウェア起動') && !html.includes('Parm OSに戻る'));
const bkSlice = sliceBetween('id="backup-dialog"', 'id="confirm-dialog"');
check('backup dialog carries the slot UI',
  bkSlice.includes('id="backup-slots"') && bkSlice.includes('id="backup-msg"') &&
  bkSlice.includes('バックアップ／リストア') && bkSlice.includes('id="backup-close"'));
check('backup dialog carries Export/Import side by side (ToDo 470)',
  idOrder(bkSlice, ['mi-export', 'mi-import', 'backup-close']) &&
  />ストレージをExport（PCのみ）</.test(bkSlice) && />ストレージをImport</.test(bkSlice));
check('confirmation dialog has message and both buttons',
  html.includes('id="confirm-dialog"') && html.includes('id="confirm-msg"') &&
  /id="confirm-ok"[^>]*>実行する</.test(html) && /id="confirm-cancel"[^>]*>キャンセル</.test(html));
check('old menu names are gone from the page',
  !html.includes('ストレージ初期化（バックアップは残ります）') && !html.includes('操作パネル') &&
  !html.includes('.prcをインストール') && !/>Reset</.test(html));

// ---------- DOM / browser stubs (mirrors storage-wipe-page-test) ----------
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

// ---------- in-memory fake IndexedDB (with delete, for bkDelete) ----------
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
  mk('button', 'mi-reset'); mk('button', 'mi-panel'); mk('button', 'mi-depth'); mk('button', 'mi-speed'); mk('button', 'mi-install');
  mk('button', 'mi-backup'); mk('button', 'mi-wipe');
  mk('button', 'mi-reinstall-initial'); mk('button', 'mi-dev');
  mk('button', 'mi-export');
  mk('div', 'dev-dialog'); mk('button', 'dev-close');
  mk('div', 'backup-dialog'); mk('button', 'backup-close');
  mk('div', 'confirm-dialog'); mk('p', 'confirm-msg'); mk('button', 'confirm-ok'); mk('button', 'confirm-cancel');
  mk('button', 'err-badge', 'err-badge');
  mk('button', 'pim-date'); mk('button', 'pim-addr'); mk('button', 'pim-todo'); mk('button', 'pim-memo');
  mk('button', 'rocker-up'); mk('button', 'rocker-down');
  const kb = mk('div', 'kb');
  const toggleables = [mk('p', '', 'sub toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable'), mk('div', '', 'panel note toggleable')];
  mk('div', 'backup-slots'); mk('p', 'backup-msg');
  mk('button', 'btn-run'); mk('button', 'btn-step');
  const selSpeed = mk('select', 'sel-speed'); selSpeed.value = '400000';
  mk('pre', 'regs'); mk('pre', 'app-status');
  mk('button', 'btn-clear-errlog'); mk('pre', 'err-log');
  mk('div', 'export-panel'); mk('button', 'export-prev'); mk('button', 'export-next'); mk('button', 'export-copy'); mk('button', 'export-close');
  mk('span', 'export-part-label'); mk('textarea', 'export-text'); mk('p', 'export-copy-msg');
  const prcFile = mk('input', 'prc-file');
  const intervals = [];
  let rafCb = null;
  const docListeners = {};
  const documentStub = {
    visibilityState: 'visible',
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new El(tag),
    querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : (sel === '.device' ? [mk('div', '', 'device')] : []),
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
  };
  const confirmCalls = [];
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
  const fireDocClick = () => { (docListeners['click'] || []).slice().forEach(fn => fn({ preventDefault: () => {}, stopPropagation: () => {} })); };
  return { byId, canvas, kb, pump, fireDocClick, prcFile, confirmCalls, reloads: () => reloadCount, toggleables };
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

const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const clickReal = (page, btn) => { const ev = btn.click(); if (!ev._stopped) page.fireDocClick(); };
const status = (page) => page.byId['app-status'].textContent;
const shown = (el) => el.style.display !== 'none';
function tapAt(page, x, y) {
  page.canvas.fire('pointerdown', { clientX: x, clientY: y });
  page.pump(3);
  page.canvas.fire('pointerup', { clientX: x, clientY: y });
  page.pump(5);
}

(async () => {
  const storage = makeStorage();
  const piled = fs.readFileSync(BASE + 'testapp/PiledCard.prc');
  storage.setItem('parmos.apps.v1', JSON.stringify({
    v: 1,
    apps: [{ name: 'PiledCard', creator: 'PILD', b64: piled.toString('base64') }],
  }));
  const idb = makeFakeIdb();
  const page = makePage(storage, idb);
  page.pump(40);
  check('page boots to the Launcher', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);
  check('all three dialogs start hidden',
    !shown(page.byId['dev-dialog']) && !shown(page.byId['backup-dialog']) && !shown(page.byId['confirm-dialog']));
  check('panels start OFF and the toggle reads 詳細情報表示: OFF',
    page.toggleables.every(el => el.style.display === 'none') &&
    page.byId['mi-panel'].textContent === '詳細情報表示: OFF', page.byId['mi-panel'].textContent);

  // ---------- developer dialog open / close ----------
  page.byId['btn-more'].click();
  check('⋯ button opens the dropdown', page.byId['more-menu'].classList.contains('open'));
  clickReal(page, page.byId['mi-dev']);
  check('開発メニュー opens the developer dialog', shown(page.byId['dev-dialog']));
  check('opening the developer dialog closed the dropdown', !page.byId['more-menu'].classList.contains('open'));
  page.byId['dev-close'].click();
  check('閉じる closes the developer dialog', !shown(page.byId['dev-dialog']));

  // ---------- 詳細情報表示 toggles the panels below the screen ----------
  clickReal(page, page.byId['mi-dev']);
  clickReal(page, page.byId['mi-panel']);
  check('詳細情報表示 turns the panels ON and closes the dialog',
    page.toggleables.every(el => el.style.display !== 'none') && !shown(page.byId['dev-dialog']));
  check('toggle label follows (詳細情報表示: ON)', page.byId['mi-panel'].textContent === '詳細情報表示: ON');
  clickReal(page, page.byId['mi-panel']);
  check('toggling again turns the panels OFF',
    page.toggleables.every(el => el.style.display === 'none') &&
    page.byId['mi-panel'].textContent === '詳細情報表示: OFF');

  // ---------- backup dialog ----------
  clickReal(page, page.byId['mi-backup']);
  await flush();
  check('バックアップ... opens the backup dialog with 5 slot rows',
    shown(page.byId['backup-dialog']) && page.byId['backup-slots'].children.length === 5,
    page.byId['backup-slots'].children.length + ' rows');
  check('each row has バックアップ / リストア / 削除 buttons',
    page.byId['backup-slots'].children.every(r => r.children.length === 4 &&
      r.children[1].textContent === 'バックアップ' && r.children[2].textContent === 'リストア' &&
      r.children[3].textContent === '削除'));
  page.byId['backup-close'].click();
  check('閉じる closes the backup dialog', !shown(page.byId['backup-dialog']));

  // ---------- soft reset through the confirmation dialog ----------
  tapAt(page, 79, 37); // PiledCard grid entry 1 (DALauncher, PiledCard, Prefs; PIM are download apps, ToDo 604)
  page.pump(20);
  check('PiledCard launched', status(page).startsWith('アプリ: PiledCard'), status(page).split('\n')[0]);
  clickReal(page, page.byId['mi-reset']);
  check('ソフトリセット opens the confirmation dialog before acting',
    shown(page.byId['confirm-dialog']) && page.byId['confirm-msg'].textContent.includes('ソフトリセットしますか'));
  page.pump(10);
  check('with the dialog open the app is still running', status(page).startsWith('アプリ: PiledCard'));
  clickReal(page, page.byId['confirm-cancel']);
  page.pump(10);
  check('キャンセル leaves the app running and the dialog closed',
    status(page).startsWith('アプリ: PiledCard') && !shown(page.byId['confirm-dialog']));
  clickReal(page, page.byId['mi-reset']);
  clickReal(page, page.byId['confirm-ok']);
  page.pump(60);
  check('実行する performs the soft reset to the Launcher',
    status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);
  check('no native confirm() was used anywhere', page.confirmCalls.length === 0);
  check('no page reload was used', page.reloads() === 0);

  console.log(failures === 0 ? '\nALL PASS' : '\n' + failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('ERROR', e); process.exit(1); });
