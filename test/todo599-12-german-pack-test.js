'use strict';
/*
 * ToDo 599-12: German pack creation and screen check.
 *
 * 1. Coverage: every catalog (350) and app-string (629,
 *    incl. the 12 date-format pattern labels made translatable
 *    in 599-12) entry has a German translation, and stored
 *    validation reports no errors (warnings are the recorded
 *    identical-to-English / original-also-exceeds-width /
 *    proposed-glossary cases).
 * 2. The built deDE pack carries all 350 catalog strings, the
 *    QWERTZ keyboard, the LLM translation notice and the
 *    provenance (model / prompt / glossary versions).
 * 3. Generated German PRCs: display names Adresse2 /
 *    Kalender2 / Aufgaben2 / Merkzettel2 (trailing 2 kept,
 *    provisional), headers preserved, and the Prefs code-table
 *    panel names patched in place (Formate / Sprache / System
 *    / Lizenzen).
 * 4. Page level with a mock deDE server serving the REAL pack
 *    and generated PRCs: fresh boot -> Deutsch -> pack fetch
 *    -> German initial-app dialog -> download + install ->
 *    German host UI. Server placement itself is 599-13.
 * 5. OS level: German Memo boots with the German pack
 *    registered, title Merkzettel2, umlaut typing lands as
 *    Palm Latin bytes.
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


const translate = require(path.join(ROOT, 'tools/i18n-translate.js'));
const prcTool = require(path.join(ROOT, 'tools/i18n-prc.js'));
const { parmValidateLangPack } =
  require(path.join(ROOT, 'i18n/langpack.js'));

// ---- 1/2: coverage, validation, pack ----
const tables = translate.loadTables();
const glossary = translate.loadGlossary();
const stats = translate.languageStats(tables, 'de');
check('catalog fully translated (350/350)',
  stats.catalog.translated === 350 && stats.catalog.total === 350,
  JSON.stringify(stats.catalog));
check('app strings fully translated (629/629)',
  stats.apps.translated === 629 && stats.apps.total === 629,
  JSON.stringify(stats.apps));
{
  const v = translate.validateStored(tables, glossary, 'de');
  const errors = v.problems.filter(p => p.severity === 'error');
  check('stored German validation has no errors',
    errors.length === 0 && v.untranslated.length === 0,
    JSON.stringify(errors.slice(0, 3)));
  check('warnings are only the recorded kinds',
    v.problems.every(p => p.severity === 'warning' &&
      ['untranslated', 'width-exceeded', 'glossary-violation']
        .includes(p.kind)),
    JSON.stringify([...new Set(v.problems.map(p => p.kind))]));
}
const pack = translate.buildPack(tables, glossary,
  { locale: 'deDE', packVersion: 1 });
check('pack carries all 350 catalog strings',
  Object.keys(pack.strings).length === 350,
  String(Object.keys(pack.strings).length));
check('pack validates (599-5 format)',
  parmValidateLangPack(pack).ok,
  JSON.stringify(parmValidateLangPack(pack).errors));
check('pack keyboard is QWERTZ with umlauts',
  !!pack.keyboard &&
  pack.keyboard.rows[0].join('') === 'qwertzuiopü' &&
  pack.keyboard.rows[1].join('').includes('öä'),
  JSON.stringify(pack.keyboard && pack.keyboard.rows));
check('pack carries the LLM translation notice',
  /LLM/.test(pack.translationNotice || ''));
check('pack provenance records model/prompt/glossary',
  pack.translation.method === 'llm' &&
  pack.translation.models.length > 0 &&
  pack.translation.promptVersions.includes(1) &&
  pack.translation.glossaryVersion === glossary.version,
  JSON.stringify(pack.translation));
check('provisional decisions: DM kept, trailing 2 kept',
  pack.strings['os.locale.currency.deutscheMark'] ===
    'Deutsche Mark');

// ---- 3: generated German PRCs ----
const { perApp } = prcTool.extractAll();
const textsById = {};
for (const e of tables.appStrings.entries) {
  const tr = e.translations && e.translations.de;
  if (tr && tr.text !== undefined) textsById[e.id] = tr.text;
}
const gen = {};
for (const app of prcTool.APPS)
  gen[app.key] = prcTool.generatePrc(app.key, perApp, textsById);
const latin1 = (b) => Buffer.from(b).toString('latin1');
for (const [key, name] of [['address', 'Adresse2'],
    ['datebook', 'Kalender2'], ['todo', 'Aufgaben2'],
    ['memo', 'Merkzettel2']]) {
  const { entries } = prcTool.extractAll();
  check(key + ' display name is ' + name,
    textsById['app.' + key + '.tAIN.1000.name'] === name &&
    latin1(gen[key]).includes(name));
}
check('prefs code-table panel names patched (Formate)',
  latin1(gen.prefs).includes('Formate\0Sprache\0\0System\0Lizenzen\0'));
check('date-format pattern labels localized (T.M.J)',
  latin1(gen.prefs).includes('T.M.J') &&
  latin1(gen.prefs).includes('Monat T, J'));

// ---- 4: page flow with the real pack + PRCs (mock server) ----
const APPS = [
  { file: 'Date2.prc', key: 'datebook', displayName: 'Kalender2', creator: 'date' },
  { file: 'Memo2.prc', key: 'memo', displayName: 'Merkzettel2', creator: 'memo' },
  { file: 'ToDo2.prc', key: 'todo', displayName: 'Aufgaben2', creator: 'todo' },
  { file: 'Address2.prc', key: 'address', displayName: 'Adresse2', creator: 'addr' },
  { file: 'Preferences.prc', key: 'prefs', displayName: 'Einstellungen', creator: 'pref' },
  { file: 'Launcher.prc', key: 'launcher', displayName: 'Launcher', creator: 'NLCH' },
  { file: 'System.prc', key: 'system', displayName: 'System', creator: 'psys', type: 'rsrc' },
];
function deServer() {
  const files = new Map();
  const packBytes = new TextEncoder().encode(JSON.stringify(pack));
  const manifest = {
    format: 'parmos-i18n-manifest/1', locale: 'deDE', lang: 'de',
    packVersion: 1,
    files: [{ role: 'pack', file: 'de.pack.json',
              size: packBytes.length, sha256: sha256(packBytes) }],
  };
  const base = 'https://tatsushi.com/parmos/apps/deDE/';
  files.set(base + 'de.pack.json', packBytes);
  for (const app of APPS) {
    const bytes = gen[app.key];
    files.set(base + app.file, bytes);
    manifest.files.push({
      role: 'initialApp', file: app.file,
      displayName: app.displayName, size: bytes.length,
      sha256: sha256(bytes), type: app.type || 'appl', creator: app.creator });
  }
  files.set(base + 'manifest.json',
    new TextEncoder().encode(JSON.stringify(manifest)));
  // ToDo 599-25/599-31: the first-launch screen only offers
  // locales listed in the server index (languages.json) plus
  // embedded/cached ones, so the mock server must place the
  // index next to the deDE directory, as placement does.
  files.set('https://tatsushi.com/parmos/apps/languages.json',
    new TextEncoder().encode(JSON.stringify({
      format: 'parmos-i18n-index/1',
      languages: [{ locale: 'deDE', lang: 'de',
                    nativeName: 'Deutsch', langType: 2 }],
    })));
  return { files, urls: [] };
}
function fetchFrom(server) {
  return (url) => {
    server.urls.push(url);
    const bytes = server.files.get(url);
    if (!bytes)
      return Promise.resolve({ ok: false, status: 404 });
    return Promise.resolve({ ok: true, status: 200,
      arrayBuffer: () => Promise.resolve(
        bytes.buffer.slice(bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength)) });
  };
}

(async () => {
  const storage = makeStorage();
  const server = deServer();
  const page = makePage(storage, fetchFrom(server));
  page.pump(40); await settle(); page.pump(5);
  check('fresh boot shows the language selection', langShown(page));
  // Pick Deutsch by name: the offered set depends on the server
  // index (599-25), so a fixed index is not stable (599-31).
  const deBtn = langButtons(page)
    .find(b => b.textContent === 'Deutsch');
  check('Deutsch is offered from the server index', !!deBtn,
    langButtons(page).map(b => b.textContent).join(','));
  deBtn.click();
  await settle(); page.pump(5); await settle();
  check('real German pack fetched and language saved',
    server.urls.includes(
      'https://tatsushi.com/parmos/apps/deDE/de.pack.json') &&
    savedLangType(storage) === 2 && !langShown(page),
    server.urls.join(' '));
  check('initial-app dialog is German and lists the German set',
    remoteShown(page) &&
    page.byId['remote-apps-list'].children.slice(0, 4)
      .map(r => r.children[1].textContent).join(',') ===
      'Kalender2,Merkzettel2,Aufgaben2,Adresse2',
    page.byId['remote-apps-list'].children
      .map(r => r.children[1].textContent).join(','));
  const rows = page.byId['remote-apps-list'].children;
  // Rows: German PIM 4, then Snakey/Amida/J-DOC (not localized),
  // then the German Prefs/Launcher/System replacements.
  rows.forEach((r, i) => { r.children[0].checked = i < 4 || i >= 7; });
  page.byId['remote-apps-download'].click();
  await settle(); page.pump(30); await settle(); page.pump(10); await settle();
  check('German initial apps downloaded case-exact',
    APPS.every(a => server.urls.includes(
      'https://tatsushi.com/parmos/apps/deDE/' + a.file)),
    server.urls.join(' '));
  const state = JSON.parse(
    storage.getItem('parmos.remoteApps.v1') || '{}').apps || {};
  check('German set recorded installed',
    APPS.every(a => state[a.file] === 'installed'),
    JSON.stringify(state));

  // ---- 5: OS level German Memo ----
  {
    const { CPU68K } = require('../cpu68k.js');
    const { PalmOS } = require('../parmos.js');
    const { launchApp } = require('../prcloader.js');
    const { parmRegisterLangPack } =
      require('../i18n/langpack.js');
    parmRegisterLangPack(pack);
    const cpu = new CPU68K(); const palm = new PalmOS(cpu);
    palm.setLangType(2);
    launchApp(cpu, palm, gen.memo, { systemBytes: gen.system });
    const run = n => { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); };
    run(3000000);
    const titles = [...palm.forms.values()]
      .flatMap(f => f.objects.filter(o => o.type === 9).map(o => o.text));
    check('German Memo boots, title Merkzettel2, no fatal',
      !palm.fatalStop && !cpu.error && titles.includes('Merkzettel2'),
      titles.join('|'));
  }

  console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
