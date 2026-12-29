'use strict';
/* ToDo 495 (user instruction 2026-12-21 15:24 JST) and
 * ToDo 604 (user instruction 2026-12-26): the four PIM apps,
 * Amida de Go, J-DOC, Snakey and ClockHack (ToDo 648) are
 * not embedded in the HTML
 * (DA Launcher was in that set until the user decision of
 * 2026-12-24 to preinstall it again, internal 369). At startup
 * the user selects which to download from
 * https://tatsushi.com/parmos/apps/; after startup the ⋯ menu's
 * 初期アプリの再インストール item offers the whole set again.
 * Downloaded apps install like user-installed .prc files.
 * Pinned here on the BUILT page with a fetch stub:
 *   - the eight are catalogued remote, not in the embedded set
 *   - first boot shows the selection dialog with all eight;
 *     unchecking one and downloading fetches the other seven,
 *     records installed x7 / declined x1, closes the dialog
 *   - reload with the same storage: no dialog (installed apps
 *     come back from storage, declined stays declined)
 *   - a failed download keeps the dialog open, records
 *     'pending', and the app is offered again next startup
 *     (retry), then installs when the fetch succeeds
 *   - 「ダウンロードしない」 declines all; 「あとで」 records
 *     nothing and the dialog returns next startup
 *   - after startup, 初期アプリの再インストール lists all
 *     eight regardless of declined/installed state, unchecked
 *     items keep their state, and a failed overwrite keeps the
 *     existing installed copy
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const { collectBundleApps } = require('../tools/bundle-apps.js');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const bundle = collectBundleApps(path.join(ROOT, 'bundleApp'));
check('eight initial apps catalogued in legacy order',
  JSON.stringify(bundle.remote.map(a => a.displayName)) ===
    JSON.stringify(['Date2', 'Memo2', 'ToDo2', 'Address2',
      'Snakey', 'AmidaDeGo', 'J-DOC', 'ClockHack']),
  bundle.remote.map(a => a.displayName).join(','));
check('remote apps are not embedded',
  !bundle.entries.some(a =>
    bundle.remote.some(r => r.file === a.file)) &&
  bundle.entries.length === 4,
  bundle.entries.map(a => a.file).join(','));
const tpl = fs.readFileSync(path.join(ROOT, 'template.html'), 'utf8');
check('base is the placed initial-app directory (no fallback/override)',
  tpl.includes("REMOTE_APPS_BASE = 'https://tatsushi.com/parmos/apps/'") &&
  !tpl.includes("REMOTE_APPS_BASE = './apps/'") &&
  !tpl.includes('remoteAppsBase'));

// ---------- page harness ----------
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
  mk('div', 'remote-apps-dialog').style.display = 'none';
  mk('h2', 'remote-apps-title'); mk('p', 'remote-apps-note');
  mk('div', 'remote-apps-list'); mk('p', 'remote-apps-msg');
  mk('button', 'remote-apps-download');
  mk('button', 'remote-apps-later');
  mk('button', 'remote-apps-decline');
  mk('div', 'lang-select-dialog').style.display = 'none';
  mk('h2', 'lang-select-title'); mk('p', 'lang-select-note');
  mk('div', 'lang-select-list'); mk('p', 'lang-select-msg');
  mk('button', 'lang-select-retry');
  mk('button', 'lang-select-close');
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
// ToDo 599-6: a fresh boot asks for the language first; this
// test's subject is the initial-app dialog behind it, so pick
// Japanese (embedded pack) whenever the selection is shown.
const passLanguageSelection = async (page) => {
  if (page.byId['lang-select-dialog'].style.display === 'flex') {
    page.byId['lang-select-list'].children[1].click(); // Japanese
    await settle(); page.pump(5); await settle();
  }
};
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

// App (.prc) fetches only: the language index and the selected
// language's manifest are fetched before the dialog
// (599-25/599-28) and are not initial-app downloads.
const prcUrls = (urls) => urls.filter(u => u.endsWith('.prc'));

(async () => {
  // ---- first boot: select 7 of 8, download ----
  const storage = makeStorage();
  const urls = [];
  let page = makePage(storage, fetchOk(urls));
  page.pump(40); await settle(); page.pump(5);
  await passLanguageSelection(page);
  check('first boot shows the selection dialog', dialogShown(page));
  check('dialog lists the eight initial apps',
    rows(page).length === 8 &&
    JSON.stringify([0, 1, 2, 3, 4, 5, 6, 7].map(i => rowName(page, i))) ===
      JSON.stringify(['Date2', 'Memo2', 'ToDo2', 'Address2',
        'Snakey', 'AmidaDeGo', 'J-DOC', 'ClockHack']),
    [0, 1, 2, 3, 4, 5, 6, 7].map(i => rowName(page, i)).join(','));
  check('all eight start checked',
    [0, 1, 2, 3, 4, 5, 6, 7].every(i => rowBox(page, i).checked));
  rowBox(page, 4).checked = false; // decline Snakey
  page.byId['remote-apps-download'].click();
  await settle(); page.pump(10); await settle();
  check('download fetched the selected seven from the base URL',
    JSON.stringify(prcUrls(urls)) === JSON.stringify([
      'https://tatsushi.com/parmos/apps/Date2.prc',
      'https://tatsushi.com/parmos/apps/Memo2.prc',
      'https://tatsushi.com/parmos/apps/ToDo2.prc',
      'https://tatsushi.com/parmos/apps/Address2.prc',
      'https://tatsushi.com/parmos/apps/AmidaDeGoColor.prc',
      'https://tatsushi.com/parmos/apps/JDocReaderJ.prc',
      'https://tatsushi.com/parmos/apps/ClockHack.prc']),
    urls.join(' '));
  const st = stateOf(storage);
  check('state records installed x7 / declined x1',
    st['Date2.prc'] === 'installed' &&
    st['Memo2.prc'] === 'installed' &&
    st['ToDo2.prc'] === 'installed' &&
    st['Address2.prc'] === 'installed' &&
    st['AmidaDeGoColor.prc'] === 'installed' &&
    st['JDocReaderJ.prc'] === 'installed' &&
    st['ClockHack.prc'] === 'installed' &&
    st['Snakey.prc'] === 'declined', JSON.stringify(st));
  check('dialog closes after a successful download',
    !dialogShown(page));
  const storedApps = JSON.parse(storage.getItem('parmos.apps.v1') || '{}');
  check('downloaded apps persist as user-installed apps',
    storedApps.v === 1 && storedApps.apps.length === 7,
    'apps=' + (storedApps.apps || []).length);

  // ---- reload: no dialog ----
  page = makePage(storage, fetchOk([]));
  page.pump(40); await settle(); page.pump(5);
  check('reload does not offer installed/declined apps again',
    !dialogShown(page));

  // ---- failure: pending, offered again, retry succeeds ----
  const storage2 = makeStorage();
  page = makePage(storage2, () => Promise.reject(new Error('offline')));
  page.pump(40); await settle(); page.pump(5);
  await passLanguageSelection(page);
  check('failure case: dialog shown on first boot', dialogShown(page));
  page.byId['remote-apps-download'].click();
  await settle(); page.pump(5); await settle();
  check('failed download keeps the dialog open with a reason',
    dialogShown(page) &&
    page.byId['remote-apps-msg'].textContent.includes('ダウンロードできませんでした'),
    page.byId['remote-apps-msg'].textContent);
  check('failed apps are recorded pending',
    Object.values(stateOf(storage2)).every(v => v === 'pending') &&
    Object.keys(stateOf(storage2)).length === 8,
    JSON.stringify(stateOf(storage2)));
  const urls2 = [];
  page = makePage(storage2, fetchOk(urls2));
  page.pump(40); await settle(); page.pump(5);
  check('pending apps are offered again next startup (retry)',
    dialogShown(page) && rows(page).length === 8);
  page.byId['remote-apps-download'].click();
  await settle(); page.pump(10); await settle();
  check('retry installs all eight',
    prcUrls(urls2).length === 8 &&
    Object.values(stateOf(storage2)).every(v => v === 'installed') &&
    !dialogShown(page), JSON.stringify(stateOf(storage2)));

  // ---- placed directory unreachable: plain failure ----
  const storage4 = makeStorage();
  const urls4 = [];
  page = makePage(storage4, (url) => {
    urls4.push(url);
    return Promise.reject(new Error('file://'));
  });
  page.pump(40); await settle(); page.pump(5);
  await passLanguageSelection(page);
  page.byId['remote-apps-download'].click();
  await settle(); page.pump(5); await settle();
  check('unreachable placed directory fails with no fallback',
    prcUrls(urls4).length === 8 &&
    urls4.every(u => u.startsWith('https://tatsushi.com/parmos/apps/')) &&
    Object.values(stateOf(storage4)).every(v => v === 'pending') &&
    dialogShown(page), urls4.join(' '));

  // ---- decline all / later, then post-startup reinstall ----
  const storage3 = makeStorage();
  const urls3 = [];
  let failFetch = false;
  const fetch3 = (url) => failFetch
    ? (urls3.push(url), Promise.reject(new Error('offline')))
    : fetchOk(urls3)(url);
  page = makePage(storage3, fetch3);
  page.pump(40); await settle(); page.pump(5);
  await passLanguageSelection(page);
  page.byId['remote-apps-later'].click();
  check('あとで closes without recording a decision',
    !dialogShown(page) &&
    Object.keys(stateOf(storage3)).length === 0);
  page = makePage(storage3, fetch3);
  page.pump(40); await settle(); page.pump(5);
  check('dialog returns after あとで', dialogShown(page));
  page.byId['remote-apps-decline'].click();
  check('ダウンロードしない declines all eight',
    Object.values(stateOf(storage3)).every(v => v === 'declined') &&
    Object.keys(stateOf(storage3)).length === 8 &&
    !dialogShown(page), JSON.stringify(stateOf(storage3)));
  page = makePage(storage3, fetch3);
  page.pump(40); await settle(); page.pump(5);
  check('declined apps are not offered again at startup',
    !dialogShown(page));

  // ToDo 604: the ⋯ menu item reopens the dialog after startup
  // with the whole initial set, even though every item was
  // declined for the startup prompt.
  page.byId['mi-reinstall-initial'].click();
  await settle(); page.pump(5);
  check('reinstall menu opens the dialog after startup',
    dialogShown(page) && rows(page).length === 8 &&
    page.byId['remote-apps-title'].textContent ===
      '初期アプリの再インストール' &&
    page.byId['remote-apps-download'].textContent ===
      '再インストール' &&
    page.byId['remote-apps-decline'].style.display === 'none');
  for (let i = 1; i < 8; i++) rowBox(page, i).checked = false;
  page.byId['remote-apps-download'].click();
  await settle(); page.pump(10); await settle();
  const st3 = stateOf(storage3);
  check('reinstall downloads only the selected PIM app',
    JSON.stringify(prcUrls(urls3)) ===
      JSON.stringify(['https://tatsushi.com/parmos/apps/Date2.prc']) &&
    st3['Date2.prc'] === 'installed' &&
    st3['Memo2.prc'] === 'declined' &&
    st3['Snakey.prc'] === 'declined' &&
    !dialogShown(page), urls3.join(' ') + ' ' + JSON.stringify(st3));
  const stored3 = JSON.parse(storage3.getItem('parmos.apps.v1') || '{}');
  check('reinstalled PIM app persists as a user-installed app',
    stored3.v === 1 && stored3.apps.length === 1 &&
    stored3.apps[0].creator === 'date',
    JSON.stringify((stored3.apps || []).map(a => a.creator)));

  // Reopening lists installed and declined items alike; closing
  // with nothing selected changes no state and fetches nothing.
  page.byId['mi-reinstall-initial'].click();
  await settle(); page.pump(5);
  check('reinstall dialog lists installed and declined apps alike',
    dialogShown(page) && rows(page).length === 8 &&
    [0, 1, 2, 3, 4, 5, 6, 7].every(i => rowBox(page, i).checked));
  for (let i = 0; i < 8; i++) rowBox(page, i).checked = false;
  page.byId['remote-apps-download'].click();
  await settle(); page.pump(5);
  check('reinstall with no selection closes and changes nothing',
    !dialogShown(page) && prcUrls(urls3).length === 1 &&
    stateOf(storage3)['Date2.prc'] === 'installed' &&
    stateOf(storage3)['Memo2.prc'] === 'declined');

  // A failed overwrite keeps the existing installed copy and
  // its installed state; the dialog stays open for retry.
  failFetch = true;
  page.byId['mi-reinstall-initial'].click();
  await settle(); page.pump(5);
  for (let i = 1; i < 8; i++) rowBox(page, i).checked = false;
  page.byId['remote-apps-download'].click();
  await settle(); page.pump(5); await settle();
  check('failed reinstall keeps the existing installed copy',
    dialogShown(page) &&
    page.byId['remote-apps-msg'].textContent.includes(
      '初期アプリの再インストール') &&
    stateOf(storage3)['Date2.prc'] === 'installed' &&
    rowBox(page, 0).checked && !rowBox(page, 0).disabled &&
    rowBox(page, 1).disabled,
    page.byId['remote-apps-msg'].textContent);
  failFetch = false;
  page.byId['remote-apps-download'].click();
  await settle(); page.pump(10); await settle();
  check('reinstall retry overwrites and closes',
    !dialogShown(page) &&
    urls3[urls3.length - 1] === 'https://tatsushi.com/parmos/apps/Date2.prc' &&
    stateOf(storage3)['Date2.prc'] === 'installed');

  console.log(failures ? 'FAILURES: ' + failures : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.log('FAIL harness error — ' + (e && e.stack || e));
  process.exit(1);
});
