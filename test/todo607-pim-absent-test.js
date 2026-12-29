'use strict';
/* ToDo 607: PIM-absent state (initial download not done).
 * The four PIM apps are initial-download apps (ToDo 604), so
 * before the user downloads them they are simply absent:
 * the startup dialog offers them (manual download guidance),
 * the PIM hardware buttons must not launch anything or log
 * errors, the Launcher grid lists only the embedded apps,
 * and the post-startup reinstall menu item brings the offer
 * back. Contrast: with the PIM apps seeded as downloaded
 * (test/downloaded-pim-seed.js), no PIM offer appears, the
 * grid gains the four PIM apps in display-name order, and
 * the Memo PIM button launches Memo Pad. Product spec
 * (absent until manual download) is pinned, not changed. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .map(m => m[1]);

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
    this.checked = false;
    this.disabled = false;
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
  fire(t, ev) {
    ev = ev || {};
    ev.preventDefault = ev.preventDefault || (() => {});
    ev.stopPropagation = ev.stopPropagation || (() => {});
    ev.target = this;
    (this.listeners[t] || []).slice().forEach(fn => fn(ev));
  }
  click() { if (this.onclick) this.onclick(); this.fire('click'); }
  appendChild(c) { this.children.push(c); return c; }
  set innerHTML(v) { if (v === '') this.children = []; this._html = v; }
  get innerHTML() { return this._html || ''; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 160, height: 160 }; }
  setPointerCapture() {}
  getContext() {
    if (!this._ctx) {
      const self = this;
      this._ctx = {
        createImageData: (w, h) =>
          ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: (img) => { self._lastImage = img; },
      };
    }
    return this._ctx;
  }
}

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    key: (i) => [...map.keys()][i] || null,
    get length() { return map.size; },
    _map: map,
  };
}

function makePage(storage, fetchImpl) {
  const byId = {};
  const mk = (tag, id, cls) => {
    const e = new El(tag, id);
    if (cls) cls.split(' ').forEach(c => e.classList.add(c));
    if (id) byId[id] = e;
    return e;
  };
  const canvas = mk('canvas', 'lcd');
  mk('div', 'boot-screen');
  mk('button', 'btn-home'); mk('button', 'btn-menu');
  mk('button', 'btn-more');
  mk('div', 'more-menu', 'dropdown');
  mk('button', 'mi-reset'); mk('button', 'mi-panel');
  mk('button', 'mi-evt60'); mk('button', 'mi-depth');
  mk('button', 'mi-install'); mk('button', 'mi-wipe-pim');
  mk('button', 'mi-backup'); mk('button', 'mi-reset-address');
  mk('button', 'mi-reinstall-initial'); mk('button', 'mi-dev');
  mk('button', 'err-badge', 'err-badge');
  mk('button', 'pim-date'); mk('button', 'pim-addr');
  mk('button', 'pim-todo'); mk('button', 'pim-memo');
  mk('button', 'rocker-up'); mk('button', 'rocker-down');
  const kb = mk('div', 'kb');
  const toggleables = [mk('p', '', 'sub toggleable'),
    mk('div', '', 'panel toggleable'), mk('div', '', 'panel toggleable'),
    mk('div', '', 'panel toggleable'),
    mk('div', '', 'panel toggleable')];
  mk('div', 'backup-slots'); mk('p', 'backup-msg');
  mk('button', 'btn-run'); mk('button', 'btn-step');
  const selSpeed = mk('select', 'sel-speed'); selSpeed.value = '400000';
  mk('pre', 'regs'); mk('pre', 'app-status');
  mk('button', 'btn-clear-errlog'); mk('pre', 'err-log');
  mk('button', 'btn-reset-address');
  mk('input', 'prc-file'); mk('input', 'import-file');
  mk('div', 'lang-select-dialog').style.display = 'none';
  mk('h2', 'lang-select-title'); mk('p', 'lang-select-note');
  mk('div', 'lang-select-list'); mk('p', 'lang-select-msg');
  mk('button', 'lang-select-retry');
  mk('button', 'lang-select-close');
  mk('div', 'remote-apps-dialog').style.display = 'none';
  mk('h2', 'remote-apps-title'); mk('p', 'remote-apps-note');
  mk('div', 'remote-apps-list'); mk('p', 'remote-apps-msg');
  mk('button', 'remote-apps-download');
  mk('button', 'remote-apps-later');
  mk('button', 'remote-apps-decline');
  const intervals = [];
  let rafCb = null;
  const docListeners = {};
  const documentStub = {
    visibilityState: 'visible',
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new El(tag),
    querySelectorAll: (sel) => sel === '.toggleable' ? toggleables : [],
    addEventListener: (t, fn) => {
      (docListeners[t] = docListeners[t] || []).push(fn);
    },
  };
  const sandbox = {
    console, performance, atob, btoa, JSON, Math, Date, Promise,
    Uint8Array, Array, Object, String, Number, Boolean, RegExp,
    Error, TypeError, Map, Set, Symbol, parseInt, parseFloat,
    isNaN, isFinite, undefined, URLSearchParams,
    document: documentStub,
    localStorage: storage,
    location: { search: '' },
    fetch: fetchImpl,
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
  const pump = (n) => {
    for (let i = 0; i < n; i++) {
      const cb = rafCb; rafCb = null;
      if (!cb) break;
      cb();
    }
  };
  return { byId, canvas, kb, pump };
}

const settle = async () => {
  for (let i = 0; i < 60; i++) await Promise.resolve();
};
const stateOf = (storage) => {
  const raw = storage.getItem('parmos.remoteApps.v1');
  return raw ? JSON.parse(raw).apps : {};
};
const dialogShown = (page) =>
  page.byId['remote-apps-dialog'].style.display === 'flex';
const langShown = (page) =>
  page.byId['lang-select-dialog'].style.display === 'flex';
// Fresh storage: language selection first (599-6); choosing
// Japanese (embedded pack, no fetch) then brings the
// initial-app download offer.
async function chooseJapaneseIfShown(page) {
  if (!langShown(page)) return false;
  const btns = page.byId['lang-select-list'].children;
  const ja = btns.find(b => b.textContent === 'Japanese') || btns[1];
  ja.click();
  await settle(); page.pump(5);
  return true;
}
const rows = (page) => page.byId['remote-apps-list'].children;
const rowBox = (page, i) => rows(page)[i].children[0];
const rowName = (page, i) => rows(page)[i].children[1].textContent;

function fetchOk(urls) {
  return (url) => {
    urls.push(url);
    const dl = url.split('/').pop();
    const file = { 'Date2.prc': 'Datebook.prc', 'Memo2.prc': 'MemoPad.prc',
      'ToDo2.prc': 'ToDo.prc', 'Address2.prc': 'AddressBook.prc' }[dl] || dl;
    const bytes = fs.readFileSync(path.join(ROOT, 'bundleApp', file));
    return Promise.resolve({
      ok: true, status: 200,
      arrayBuffer: () => Promise.resolve(
        bytes.buffer.slice(bytes.byteOffset,
          bytes.byteOffset + bytes.length)),
    });
  };
}


const status = (page) => page.byId['app-status'].textContent;
const errLog = (page) => page.byId['err-log'].textContent;
function pumpUntil(page, pred, max) {
  for (let i = 0; i < (max || 400); i++) { if (pred()) return true; page.pump(1); }
  return pred();
}
function tapCell(page, idx) {
  const x = (idx % 3) * 53 + 26, y = 20 + Math.floor(idx / 3) * 35 + 17;
  page.canvas.fire('pointerdown', { clientX: x, clientY: y });
  page.pump(8);
  page.canvas.fire('pointerup', { clientX: x, clientY: y });
  page.pump(40);
}
function home(page) {
  page.byId['btn-home'].fire('pointerdown');
  page.byId['btn-home'].fire('pointerup');
  pumpUntil(page, () => status(page).startsWith('アプリ: Launcher'), 400);
  page.pump(10);
}
function pim(page, id) {
  page.byId[id].fire('pointerdown');
  page.pump(5);
  page.byId[id].fire('pointerup');
  page.pump(40);
}
const PIM_IDS = ['pim-date', 'pim-addr', 'pim-todo', 'pim-memo'];

(async () => {
  // ---- absent: fresh storage, download not done ----
  const storage = makeStorage();
  // Count app (.prc) fetches only: the language index and the
  // selected language's manifest are fetched before the dialog
  // (599-25/599-28), but no app bytes move before the choice.
  let fetches = 0;
  let page = makePage(storage, (url) => {
    if (String(url).endsWith('.prc')) fetches++;
    return Promise.reject(new Error('offline'));
  });
  page.pump(40); await settle(); page.pump(5);
  check('absent: boot reaches Launcher', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);
  check('absent: language selection precedes the download offer',
    langShown(page) && !dialogShown(page));
  await chooseJapaneseIfShown(page);
  check('absent: startup dialog offers manual download', dialogShown(page));
  check('absent: dialog lists the four PIM apps among the eight',
    rows(page).length === 8 &&
    ['Date2', 'Memo2', 'ToDo2', 'Address2'].every(n =>
      [0,1,2,3,4,5,6,7].some(i => rowName(page, i) === n)),
    [0,1,2,3,4,5,6,7].map(i => rowName(page, i)).join(','));
  check('absent: dialog note explains manual download choice',
    page.byId['remote-apps-note'].textContent.includes('同梱されていません') &&
    page.byId['remote-apps-note'].textContent.includes('ダウンロードするものを選んでください'),
    page.byId['remote-apps-note'].textContent);
  check('absent: no app fetched before the user chooses', fetches === 0, 'fetches=' + fetches);
  page.byId['remote-apps-later'].click();
  check('absent: あとで closes and records no decision',
    !dialogShown(page) && Object.keys(stateOf(storage)).length === 0);

  for (const id of PIM_IDS) {
    pim(page, id);
    check('absent: ' + id + ' button launches nothing, stays on Launcher',
      status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);
  }
  check('absent: PIM buttons log no callback/cpu error',
    !/callback|cpu/.test(errLog(page)), errLog(page).slice(0, 120));

  // Grid: only embedded apps (Launcher itself excluded).
  const absentGrid = [];
  for (let idx = 0; idx < 3; idx++) {
    tapCell(page, idx);
    absentGrid.push(status(page).split('\n')[0]);
    home(page);
  }
  check('absent: grid is DA Launcher, Prefs, then empty (no PIM cells)',
    JSON.stringify(absentGrid) === JSON.stringify([
      'アプリ: DA Launcher (type=appl, creator=JDal)',
      'アプリ: Prefs (type=appl, creator=pref)',
      'アプリ: Launcher (type=appl, creator=NLCH)']),
    absentGrid.join(' | '));

  // ---- declined: no startup offer, reinstall menu brings it back ----
  page = makePage(storage, () => Promise.reject(new Error('offline')));
  page.pump(40); await settle(); page.pump(5);
  check('absent: dialog returns next startup after あとで', dialogShown(page));
  page.byId['remote-apps-decline'].click();
  page = makePage(storage, () => Promise.reject(new Error('offline')));
  page.pump(40); await settle(); page.pump(5);
  check('declined: no startup dialog', !dialogShown(page));
  page.byId['mi-reinstall-initial'].click();
  await settle(); page.pump(5);
  check('declined: reinstall menu offers all eight again with guidance',
    dialogShown(page) && rows(page).length === 8 &&
    page.byId['remote-apps-title'].textContent === '初期アプリの再インストール' &&
    page.byId['remote-apps-note'].textContent.includes('再インストールする初期アプリを選んでください'));
  page.byId['remote-apps-later'].click(); // 閉じる in reinstall mode
  check('declined: reinstall dialog closes', !dialogShown(page));

  // ---- seeded contrast: PIM downloaded ----
  const storage2 = makeStorage();
  require('./downloaded-pim-seed').seedDownloadedPim(storage2);
  page = makePage(storage2, () => Promise.reject(new Error('offline')));
  page.pump(40); await settle(); page.pump(5);
  await chooseJapaneseIfShown(page);
  check('seeded: boot reaches Launcher', status(page).startsWith('アプリ: Launcher'), status(page).split('\n')[0]);
  check('seeded: PIM apps are not offered again (only the other four)',
    dialogShown(page) && rows(page).length === 4 &&
    [0,1,2,3].every(i => !['Date2','Memo2','ToDo2','Address2'].includes(rowName(page, i))),
    rows(page).map((_, i) => rowName(page, i)).join(','));
  page.byId['remote-apps-later'].click();
  pim(page, 'pim-memo');
  check('seeded: Memo PIM button launches Memo Pad',
    pumpUntil(page, () => status(page).includes('Memo'), 600),
    status(page).split('\n')[0]);
  home(page);
  const seededGrid = [];
  for (let idx = 0; idx < 7; idx++) {
    tapCell(page, idx);
    seededGrid.push(status(page).split('\n')[0]);
    home(page);
  }
  check('seeded: grid gains the PIM apps in display-name order',
    JSON.stringify(seededGrid) === JSON.stringify([
      'アプリ: Address (type=appl, creator=addr)',
      'アプリ: DA Launcher (type=appl, creator=JDal)',
      'アプリ: Datebook (type=appl, creator=date)',
      'アプリ: MemoPad (type=appl, creator=memo)',
      'アプリ: Prefs (type=appl, creator=pref)',
      'アプリ: ToDoList (type=appl, creator=todo)',
      'アプリ: Launcher (type=appl, creator=NLCH)']),
    seededGrid.join(' | '));

  console.log(failures ? 'FAILURES: ' + failures : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.log('FAIL harness error — ' + (e && e.stack || e));
  process.exit(1);
});
