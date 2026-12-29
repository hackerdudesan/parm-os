'use strict';
/*
 * ToDo 599-6: first-launch language selection, Prefs language
 * change, language-specific initial-app acquisition.
 *
 * Page level (built index.html, DOM stub, mock fetch):
 *  1. Fresh storage: the language selection dialog shows first
 *     (names English / Japanese / Deutsch), the initial-app
 *     dialog does not. Choosing Japanese saves the language
 *     setting and proceeds to the initial-app dialog.
 *  2. Existing user (saved sysPrefs): no selection dialog.
 *  3. Deutsch with a mock deDE server (manifest + pack + PIM
 *     set): pack is fetched, hash-verified and registered; the
 *     initial-app dialog lists the manifest set; downloading
 *     fetches case-exact deDE/Date2.prc etc. and installs.
 *  4. Deutsch with the server down: the selection dialog stays
 *     open with a retry message, nothing is saved; retrying
 *     after the server recovers succeeds.
 *  5. Language change (host path, same as a Prefs change):
 *     pack fetch + initial-app reinstall dialog; PIM data
 *     snapshot (parmos.dbs.v1) is byte-identical afterwards.
 * OS level:
 *  6. Prefs Language panel lists English/Japanese/German and
 *     selecting German stores prefLanguage = lGerman (2) and
 *     seeds the trigger back to German on reopen.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

// ---------- page harness (after todo495-remote-apps-test) ----------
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
    documentElement: { lang: '' },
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
    TextEncoder, TextDecoder,
    crypto: crypto.webcrypto,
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
  return { byId, canvas, kb, pump, sandbox, intervals };
}
const settle = async () => {
  // WebCrypto digests resolve on a macrotask; give them real time.
  for (let i = 0; i < 10; i++) {
    await new Promise(r => setTimeout(r, 5));
    for (let j = 0; j < 20; j++) await Promise.resolve();
  }
};
const langShown = (p) => p.byId['lang-select-dialog'].style.display === 'flex';
const remoteShown = (p) => p.byId['remote-apps-dialog'].style.display === 'flex';
const langButtons = (p) => p.byId['lang-select-list'].children;
const savedLangType = (storage) => {
  const raw = storage.getItem('parmos.sysprefs.v1');
  return raw ? JSON.parse(raw)[10] : null;
};

// Mock deDE server: manifest + dummy pack (English fallback
// strings) + the four PIM files under case-exact names.
const PIM = [
  { file: 'Date2.prc', src: 'Datebook.prc', displayName: 'Kalender', creator: 'date' },
  { file: 'Memo2.prc', src: 'MemoPad.prc', displayName: 'Notizen', creator: 'memo' },
  { file: 'ToDo2.prc', src: 'ToDo.prc', displayName: 'Aufgaben', creator: 'todo' },
  { file: 'Address2.prc', src: 'AddressBook.prc', displayName: 'Adressen', creator: 'addr' },
];
function deServer() {
  const files = new Map();
  const pack = {
    format: 'parmos-i18n-pack/1', locale: 'deDE', lang: 'de',
    packVersion: 1, parmOs: { minInternal: null, maxInternal: null },
    localeRef: { language: 2, country: 8, encoding: 3 },
    keyboard: null,
    translationNotice: 'Diese Übersetzung wurde mit einem LLM erstellt.',
    strings: { 'host.dialog.cancel': 'Abbrechen' },
  };
  const packBytes = new TextEncoder().encode(JSON.stringify(pack));
  const manifest = {
    format: 'parmos-i18n-manifest/1', locale: 'deDE', lang: 'de',
    packVersion: 1,
    files: [{ role: 'pack', file: 'de.pack.json',
              size: packBytes.length, sha256: sha256(packBytes) }],
  };
  const base = 'https://tatsushi.com/parmos/apps/deDE/';
  files.set(base + 'de.pack.json', packBytes);
  for (const app of PIM) {
    const bytes = new Uint8Array(
      fs.readFileSync(path.join(ROOT, 'bundleApp', app.src)));
    files.set(base + app.file, bytes);
    manifest.files.push({
      role: 'initialApp', file: app.file,
      displayName: app.displayName, size: bytes.length,
      sha256: sha256(bytes), type: 'appl', creator: app.creator });
  }
  files.set(base + 'manifest.json',
    new TextEncoder().encode(JSON.stringify(manifest)));
  // Server language index (ToDo 599-25): de/fr/it/es are placed.
  files.set('https://tatsushi.com/parmos/apps/languages.json',
    new TextEncoder().encode(JSON.stringify({
      format: 'parmos-i18n-index/1',
      languages: [
        { locale: 'deDE', lang: 'de', nativeName: 'Deutsch', langType: 2 },
        { locale: 'frFR', lang: 'fr', nativeName: 'Fran\u00e7ais', langType: 1 },
        { locale: 'itIT', lang: 'it', nativeName: 'Italiano', langType: 3 },
        { locale: 'esES', lang: 'es', nativeName: 'Espa\u00f1ol', langType: 4 },
      ],
    })));
  return { files, down: false, urls: [] };
}
function fetchFrom(server) {
  return (url) => {
    server.urls.push(url);
    if (server.down) return Promise.reject(new Error('offline'));
    const bytes = server.files.get(url);
    if (!bytes) {
      // Base initial-app set (en/ja): serve from bundleApp.
      const dl = url.split('/').pop();
      const src = { 'date2.prc': 'Datebook.prc', 'memo2.prc': 'MemoPad.prc',
        'todo2.prc': 'ToDo.prc', 'address2.prc': 'AddressBook.prc' }[dl] || dl;
      try {
        const b = fs.readFileSync(path.join(ROOT, 'bundleApp', src));
        return Promise.resolve({ ok: true, status: 200,
          arrayBuffer: () => Promise.resolve(
            b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) });
      } catch (e) {
        return Promise.resolve({ ok: false, status: 404 });
      }
    }
    return Promise.resolve({ ok: true, status: 200,
      arrayBuffer: () => Promise.resolve(
        bytes.buffer.slice(bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength)) });
  };
}

(async () => {
  // ---- 1: fresh storage -> selection first, choose Japanese ----
  {
    const storage = makeStorage();
    const page = makePage(storage, fetchFrom(deServer()));
    page.pump(40); await settle(); page.pump(5);
    check('fresh boot shows the language selection dialog', langShown(page));
    check('initial-app dialog waits behind the selection',
      !remoteShown(page));
    check('languages are listed under their native names',
      JSON.stringify(langButtons(page).map(b => b.textContent)) ===
        JSON.stringify(['English', 'Japanese', 'Deutsch', 'Fran\u00e7ais', 'Italiano', 'Espa\u00f1ol']),
      langButtons(page).map(b => b.textContent).join(','));
    langButtons(page)[1].click(); // Japanese
    await settle(); page.pump(5); await settle();
    check('choosing Japanese closes the selection', !langShown(page));
    check('language setting is saved (lJapanese 6)',
      savedLangType(storage) === 6, String(savedLangType(storage)));
    check('initial-app dialog follows the selection', remoteShown(page));
  }

  // ---- 2: existing user -> no selection dialog ----
  {
    const storage = makeStorage();
    const img = new Array(78).fill(0); img[10] = 6; img[20] = 1;
    storage.setItem('parmos.sysprefs.v1', JSON.stringify(img));
    const page = makePage(storage, fetchFrom(deServer()));
    page.pump(40); await settle(); page.pump(5);
    check('existing user sees no language selection', !langShown(page));
  }

  // ---- 3: Deutsch success path ----
  const storage3 = makeStorage();
  const server3 = deServer();
  let page3 = makePage(storage3, fetchFrom(server3));
  page3.pump(40); await settle(); page3.pump(5);
  langButtons(page3)[2].click(); // Deutsch
  await settle(); page3.pump(5); await settle();
  check('Deutsch selection fetches manifest and pack',
    server3.urls.includes('https://tatsushi.com/parmos/apps/deDE/manifest.json') &&
    server3.urls.includes('https://tatsushi.com/parmos/apps/deDE/de.pack.json'),
    server3.urls.join(' '));
  check('German language setting is saved (lGerman 2)',
    savedLangType(storage3) === 2, String(savedLangType(storage3)));
  check('selection closes after the pack download', !langShown(page3));
  check('initial-app dialog lists the German set first',
    remoteShown(page3) &&
    page3.byId['remote-apps-list'].children.slice(0, 4)
      .map(r => r.children[1].textContent).join(',') ===
      'Kalender,Notizen,Aufgaben,Adressen',
    page3.byId['remote-apps-list'].children
      .map(r => r.children[1].textContent).join(','));
  // Download only the four PIM apps (uncheck the rest).
  const rows3 = page3.byId['remote-apps-list'].children;
  rows3.forEach((r, i) => { r.children[0].checked = i < 4; });
  page3.byId['remote-apps-download'].click();
  await settle(); page3.pump(10); await settle();
  check('PIM downloads use case-exact deDE names',
    ['Date2.prc', 'Memo2.prc', 'ToDo2.prc', 'Address2.prc'].every(f =>
      server3.urls.includes('https://tatsushi.com/parmos/apps/deDE/' + f)),
    server3.urls.join(' '));
  const state3 = JSON.parse(
    storage3.getItem('parmos.remoteApps.v1') || '{}').apps || {};
  check('German PIM set recorded installed',
    ['Date2.prc', 'Memo2.prc', 'ToDo2.prc', 'Address2.prc']
      .every(f => state3[f] === 'installed'), JSON.stringify(state3));

  // ---- 5: language change keeps PIM data byte-identical ----
  {
    // A data snapshot as the running OS would have saved it.
    const dbsBefore = storage3.getItem('parmos.dbs.v1');
    page3.sandbox.parmLangSelect.changeTo('en');
    await settle(); page3.pump(5); await settle();
    check('language change opens the reinstall dialog',
      remoteShown(page3));
    check('language setting switched to English',
      savedLangType(storage3) === 0, String(savedLangType(storage3)));
    const rows = page3.byId['remote-apps-list'].children;
    check('reinstall list is back to the base set',
      rows[0].children[1].textContent === 'Date2',
      rows.map(r => r.children[1].textContent).join(','));
    rows.forEach((r, i) => { r.children[0].checked = i < 4; });
    page3.byId['remote-apps-download'].click();
    await settle(); page3.pump(10); await settle();
    check('PIM data snapshot untouched by change + reinstall',
      storage3.getItem('parmos.dbs.v1') === dbsBefore);
  }

  // ---- 4: Deutsch failure, retry on the selection screen ----
  {
    const storage = makeStorage();
    const server = deServer();
    const page = makePage(storage, fetchFrom(server));
    page.pump(40); await settle(); page.pump(5);
    // The index was fetched while the server was up, so Deutsch
    // is offered; the pack download itself then fails (599-25:
    // with the index unreachable from the start, only embedded
    // languages would be offered at all).
    server.down = true;
    langButtons(page)[2].click(); // Deutsch, server down
    await settle(); page.pump(5); await settle();
    check('failed pack download keeps the selection open',
      langShown(page) &&
      page.byId['lang-select-msg'].textContent.length > 0,
      page.byId['lang-select-msg'].textContent);
    check('nothing is saved on failure',
      savedLangType(storage) === null);
    server.down = false;
    langButtons(page)[2].click(); // retry
    await settle(); page.pump(5); await settle();
    check('retry after recovery succeeds',
      !langShown(page) && savedLangType(storage) === 2 &&
      remoteShown(page));
  }

  // ---- 6: Prefs Language panel (OS level) ----
  {
    const { CPU68K } = require('../cpu68k.js');
    const { PalmOS } = require('../parmos.js');
    const { launchApp } = require('../prcloader.js');
    const { virtualRun } = require('./vclock.js');
    const systemBytes = new Uint8Array(
      fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc')));
    const prefsBytes = new Uint8Array(
      fs.readFileSync(path.join(ROOT, 'bundleApp/Preferences.prc')));
    const cpu = new CPU68K();
    const palm = new PalmOS(cpu);
    const vrun = virtualRun(cpu, palm);
    palm.evtRateLimit = false;
    launchApp(cpu, palm, prefsBytes, {
      systemBytes, installedApps: [prefsBytes] });
    const run = (n) => vrun(n || 400000);
    const PEN = 0xFF0000;
    const setPen = (x, y, down) => {
      cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
    };
    const tap = (x, y) => { setPen(x, y, true); run(); setPen(x, y, false); run(); };
    const objText = (formId, id) => {
      const f = palm._formById(formId);
      const o = f && f.objects.find(q => q.id === id);
      return o ? o.text : null;
    };
    run(2000000);
    tap(130, 6); tap(130, 6 + 11); run(500000); // category -> Language
    check('Language form (2000) opens',
      palm.activeForm && palm.activeForm.id === 2000,
      palm.activeForm && String(palm.activeForm.id));
    check('language trigger seeded to Japanese',
      objText(2000, 1200) === 'Japanese', String(objText(2000, 1200)));
    const langList = palm._formById(2000).objects.find(o => o.id === 1201);
    check('language list offers English/Japanese/German/French/Italian/Spanish',
      JSON.stringify(langList && langList.items) ===
        JSON.stringify(['English', 'Japanese', 'German', 'French', 'Italian', 'Spanish']),
      JSON.stringify(langList && langList.items));
    tap(115, 24); run(500000); // open language popup
    tap(115, 18 + 2 * 11 + 5); run(500000); // pick German (row 2)
    check('selecting German stores lGerman (2)',
      palm.getLangType() === 2, String(palm.getLangType()));
    check('trigger shows German after selection',
      objText(2000, 1200) === 'German', String(objText(2000, 1200)));
    check('no unimplemented traps in the panel',
      palm.trapLog.length === 0, JSON.stringify(palm.trapLog.slice(0, 3)));
    check('no cpu error in the panel', !cpu.error, cpu.error || '');
  }

  console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
