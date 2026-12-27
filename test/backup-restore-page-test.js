'use strict';
/*
 * Page-level test for backup / restore (§4-72, user request
 * 2026-11-28: five selectable slots for the whole Parm storage).
 *
 * Design under test (see template.html):
 *   - A slot snapshot is the RAW localStorage strings of
 *     parmos.dbs.v1 + parmos.evt60.v1 plus the installed .prc
 *     files in the legacy parmos.apps.v1 JSON/Base64 shape (their
 *     live home is IndexedDB since ToDo 222; restore writes them
 *     back there and removes the legacy key). The error log is
 *     deliberately NOT included
 *     (diagnostics, not user data).
 *   - Slots live in IndexedDB (db "parmos-backups", store "slots"):
 *     one snapshot is ~3.5 MB with the user's apps, so five slots
 *     cannot fit the ~5 MB localStorage quota.
 *   - UI: ⋯ menu "バックアップ..." opens the backup dialog (ToDo 3;
 *     it was a page panel before) listing 5 slots (saved date +
 *     approx size). Backing up onto an occupied slot, a restore
 *     and a slot delete all confirm through the shared modal
 *     dialog (the overwrite since ToDo 87, the other two since
 *     ToDo 3; confirm() is blocked in the sandboxed iframe). A
 *     restore freezes saveDbs (restorePending) and reloads, so
 *     the outgoing instance cannot overwrite the restored keys.
 *
 * The harness mirrors pim-wipe-page-test.js and adds an in-memory
 * fake IndexedDB whose requests complete via Promise microtasks
 * (the sandbox's setTimeout is a no-op, so event-loop timers cannot
 * be used). Scenario:
 *   1. Page 1 (storage = state A, no parmos.apps.v1): all 5 slots
 *      render empty with restore disabled; backing up to slots 2
 *      and 4 captures A's raw strings (apps side = null).
 *   2. Overwriting slot 2 goes through the confirmation dialog
 *      (ToDo 87): the click opens the dialog (slot record
 *      untouched, button label unchanged), cancelling changes
 *      nothing, and confirming executes the overwrite.
 *   3. Storage is then changed to state B and page 2 boots from B:
 *      restoring an empty slot does nothing; restoring slot 2 opens
 *      the confirmation dialog first (storage untouched, no
 *      reload), cancelling changes nothing, and confirming
 *      executes -- storage returns to the backed-up bytes exactly,
 *      the missing apps key is removed, one reload is requested,
 *      and the outgoing instance's autosave flushes cannot undo it
 *      (restorePending freeze).
 *   4. Page 3 boots from the restored state: slot 4 is untouched,
 *      and restoring it (whose apps side is null) removes a later
 *      parmos.apps.v1 again.
 *   5. Deleting an occupied slot (ToDo 3) asks through the same
 *      dialog: cancel keeps the record, confirm removes only that
 *      record and the row renders empty again.
 *   6. With IndexedDB unavailable the dialog shows an error and
 *      nothing changes.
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

// ---------- in-memory fake IndexedDB ----------
function makeFakeIdb() {
  const stores = new Map(); // store name -> Map(key -> record)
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
  mk('button', 'mi-wipe-pim'); mk('button', 'mi-backup'); mk('button', 'mi-dev');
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
const APPS_B = JSON.stringify({ v: 1, apps: [{ name: 'LaterApp', creator: 'LATR', b64: b64([1, 2, 3, 4]) }] });

const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
// A real browser click BUBBLES: after the target's own handlers, the
// document-level listener runs (closeMore) unless the handler
// stopped propagation. The slot buttons' handlers must stop it, or
// the click that opens the backup dialog would immediately close
// the ⋯ menu over it (the plain .click() used elsewhere in this
// harness does not bubble and did not catch the original §4-72
// instance of this). clickReal models the bubbling.
const clickReal = (page, btn) => { const ev = btn.click(); if (!ev._stopped) page.fireDocClick(); };
const rows = (page) => page.byId['backup-slots'].children;
const rowLabel = (page, n) => rows(page)[n - 1].children[0].textContent;
const backupBtn = (page, n) => rows(page)[n - 1].children[1];
const restoreBtn = (page, n) => rows(page)[n - 1].children[2];
const deleteBtn = (page, n) => rows(page)[n - 1].children[3];
const confirmVisible = (page) => page.byId['confirm-dialog'].style.display !== 'none';
const confirmMsg = (page) => page.byId['confirm-msg'].textContent;

(async () => {
  check('built page has the backup menu item and dialog',
    html.includes('id="mi-backup"') && html.includes('バックアップ...') &&
    html.includes('id="backup-dialog"') && html.includes('id="backup-slots"') && html.includes('id="backup-msg"'));

  // ---------- page 1: state A, back up slots 2 and 4 ----------
  const storage = makeStorage();
  storage.setItem('parmos.dbs.v1', dbsSnapshot('STATE-A'));
  storage.setItem('parmos.evt60.v1', '0');
  // no parmos.apps.v1: the snapshot's apps side must be null
  const idb = makeFakeIdb();
  const page1 = makePage(storage, idb);
  page1.pump(60);
  page1.byId['mi-backup'].click();
  await flush();
  check('menu item opens the backup dialog', page1.byId['backup-dialog'].style.display !== 'none');
  check('dialog lists 5 slots', rows(page1).length === 5, rows(page1).length + ' rows');
  check('all slots start empty', [1, 2, 3, 4, 5].every(n => rowLabel(page1, n).includes('（空き）')));
  check('restore is disabled on empty slots', [1, 2, 3, 4, 5].every(n => restoreBtn(page1, n).disabled === true));
  check('delete is disabled on empty slots', [1, 2, 3, 4, 5].every(n => deleteBtn(page1, n).disabled === true));

  clickReal(page1, backupBtn(page1, 2));
  await flush();
  const slot2 = idb._stores.get('slots').get(2);
  check('backup to empty slot 2 executes on the first click', !!slot2);
  check('slot 2 captured the dbs content', !!slot2 && JSON.parse(slot2.dbs).dbs[0].records[0].data === b64(strBytes('STATE-A\0')));
  check('slot 2 captured evt60', !!slot2 && slot2.evt60 === '0', slot2 && String(slot2.evt60));
  check('slot 2 apps side is null (no apps key at backup time)', !!slot2 && slot2.apps === null);
  check('slot 2 row now shows a date and size', !rowLabel(page1, 2).includes('（空き）') && rowLabel(page1, 2).includes('KB'), rowLabel(page1, 2));
  check('backup message shown', page1.byId['backup-msg'].textContent.includes('バックアップしました'), page1.byId['backup-msg'].textContent);
  check('no confirm() used', page1.confirmCalls.length === 0);
  check('no reload on backup', page1.reloads() === 0);

  clickReal(page1, backupBtn(page1, 4));
  await flush();
  const slot4 = idb._stores.get('slots').get(4);
  check('backup to slot 4 stored', !!slot4 && slot4.apps === null);

  // ---------- overwrite of an occupied slot confirms (ToDo 87) ----------
  const savedAt2 = slot2.savedAt;
  clickReal(page1, backupBtn(page1, 2));
  await flush();
  check('click on occupied slot opens the confirmation dialog',
    confirmVisible(page1) && confirmMsg(page1).includes('上書きしますか'), confirmMsg(page1));
  check('dialog-open overwrite did not touch the slot record', idb._stores.get('slots').get(2).savedAt === savedAt2);
  check('button label stays バックアップ (no arm)', backupBtn(page1, 2).textContent === 'バックアップ');
  clickReal(page1, page1.byId['confirm-cancel']);
  await flush();
  check('cancelling the overwrite closes the dialog and changes nothing',
    !confirmVisible(page1) && idb._stores.get('slots').get(2).savedAt === savedAt2);
  clickReal(page1, backupBtn(page1, 2));
  await flush();
  clickReal(page1, page1.byId['confirm-ok']);
  await flush();
  check('confirmed overwrite executes', backupBtn(page1, 2).textContent === 'バックアップ' &&
    page1.byId['backup-msg'].textContent.includes('バックアップしました'));
  const slot2b = idb._stores.get('slots').get(2);

  // ---------- state B, page 2: restore ----------
  storage.setItem('parmos.dbs.v1', dbsSnapshot('STATE-B'));
  storage.setItem('parmos.apps.v1', APPS_B);
  storage.setItem('parmos.evt60.v1', '1');
  const page2 = makePage(storage, idb);
  page2.pump(60);
  page2.byId['mi-backup'].click();
  await flush();
  check('page 2 sees slot 2 occupied and slot 1 empty',
    !rowLabel(page2, 2).includes('（空き）') && rowLabel(page2, 1).includes('（空き）'));

  clickReal(page2, restoreBtn(page2, 1)); // empty slot: must be a no-op even when clicked synthetically
  await flush();
  check('restore of an empty slot does nothing', page2.reloads() === 0 &&
    storage.getItem('parmos.dbs.v1') === dbsSnapshot('STATE-B'));

  clickReal(page2, restoreBtn(page2, 2));
  await flush();
  check('restore click opens the confirmation dialog', confirmVisible(page2) && confirmMsg(page2).includes('リストアしますか'), confirmMsg(page2));
  check('dialog-open restore left storage untouched', storage.getItem('parmos.dbs.v1') === dbsSnapshot('STATE-B') && page2.reloads() === 0);
  clickReal(page2, page2.byId['confirm-cancel']);
  await flush();
  check('cancelling the restore closes the dialog and changes nothing',
    !confirmVisible(page2) && storage.getItem('parmos.dbs.v1') === dbsSnapshot('STATE-B') && page2.reloads() === 0);
  clickReal(page2, restoreBtn(page2, 2));
  await flush();
  clickReal(page2, page2.byId['confirm-ok']);
  await flush();
  check('restore wrote the backed-up dbs bytes exactly', storage.getItem('parmos.dbs.v1') === slot2b.dbs);
  check('restore removed the apps key (snapshot side was null)', storage.getItem('parmos.apps.v1') === null);
  check('restore wrote evt60 back', storage.getItem('parmos.evt60.v1') === slot2b.evt60);
  check('restore requested exactly one reload', page2.reloads() === 1, page2.reloads() + ' reloads');
  page2.fireInterval(700);
  page2.fireInterval(60000);
  check('outgoing autosave cannot undo the restore (freeze)', storage.getItem('parmos.dbs.v1') === slot2b.dbs);

  // ---------- page 3: other slots untouched; slot 4 restore ----------
  const page3 = makePage(storage, idb);
  page3.pump(60);
  page3.byId['mi-backup'].click();
  await flush();
  check('slot 4 survived the slot-2 restore untouched',
    idb._stores.get('slots').get(4).savedAt === slot4.savedAt && !rowLabel(page3, 4).includes('（空き）'));
  storage.setItem('parmos.apps.v1', APPS_B);
  clickReal(page3, restoreBtn(page3, 4));
  await flush();
  clickReal(page3, page3.byId['confirm-ok']);
  await flush();
  check('restoring slot 4 removes the later apps key again', storage.getItem('parmos.apps.v1') === null && page3.reloads() === 1);
  check('restoring slot 4 wrote its dbs bytes', storage.getItem('parmos.dbs.v1') === slot4.dbs);

  // ---------- delete an occupied slot (ToDo 3) ----------
  check('delete is enabled on the occupied slot 2', deleteBtn(page3, 2).disabled !== true);
  clickReal(page3, deleteBtn(page3, 2));
  await flush();
  check('delete click opens the confirmation dialog', confirmVisible(page3) && confirmMsg(page3).includes('削除しますか'), confirmMsg(page3));
  check('slot 2 record untouched while the dialog is open', !!idb._stores.get('slots').get(2));
  clickReal(page3, page3.byId['confirm-cancel']);
  await flush();
  check('cancelling the delete keeps the slot record', !!idb._stores.get('slots').get(2) && !confirmVisible(page3));
  clickReal(page3, deleteBtn(page3, 2));
  await flush();
  clickReal(page3, page3.byId['confirm-ok']);
  await flush();
  check('confirmed delete removes the slot record', !idb._stores.get('slots').get(2));
  check('slot 4 record survives the slot-2 delete', !!idb._stores.get('slots').get(4));
  check('row renders slot 2 empty after the delete', rowLabel(page3, 2).includes('（空き）'), rowLabel(page3, 2));
  check('delete message shown', page3.byId['backup-msg'].textContent.includes('削除しました'), page3.byId['backup-msg'].textContent);
  check('delete caused no extra reload', page3.reloads() === 1, page3.reloads() + ' reloads');

  // ---------- IndexedDB unavailable: error shown, nothing changes ----------
  const storage5 = makeStorage();
  storage5.setItem('parmos.dbs.v1', dbsSnapshot('STATE-A'));
  const page5 = makePage(storage5, undefined);
  page5.pump(60);
  page5.byId['mi-backup'].click();
  await flush();
  check('missing IndexedDB shows an error in the dialog',
    page5.byId['backup-msg'].textContent.includes('開けませんでした'), page5.byId['backup-msg'].textContent);
  check('missing IndexedDB changed nothing', storage5.getItem('parmos.dbs.v1') === dbsSnapshot('STATE-A') && page5.reloads() === 0);

  console.log(failures === 0 ? '\nALL PASS' : '\n' + failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('ERROR', e); process.exit(1); });
