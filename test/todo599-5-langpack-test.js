'use strict';
/*
 * ToDo 599-5: language-pack format, manifest, download + cache.
 *
 * Pins, with a dummy German pack (English fallback strings) and
 * a mock fetch + in-memory storage standing in for the server
 * and IndexedDB:
 *  1. Pack/manifest validation (shape, locale/lang agreement,
 *     supported Parm OS internal range, case-exact bare file
 *     names, exactly one pack file, hash format).
 *  2. Embedded en/ja packs carry the same pack shape.
 *  3. ensurePack downloads manifest + pack, verifies size and
 *     SHA-256, stores the record and registers the pack so
 *     parmT serves it (layer A converted to Palm Latin bytes).
 *  4. A fresh store over the same storage (restart) registers
 *     the cached pack with no network (offline reuse), and a
 *     manifest check against an unchanged server uses the cache.
 *  5. A newer packVersion re-downloads; a hash mismatch and an
 *     out-of-range pack are rejected and the previous cache /
 *     registration stays in place.
 *  6. Fetch failure with no cache is a retryable failure and
 *     changes nothing (boot stays possible on embedded packs).
 *  7. Initial-app manifest entries keep file-name case in the
 *     URL and carry type/creator/hash for the 604 download path.
 */
const crypto = require('crypto');
const { PARM_I18N_PACKS, parmT, parmI18nSetLang, parmI18nGetLang } =
  require('../i18n/packs.js');
const LP = require('../i18n/langpack.js');

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
}
const sha256 = (bytes) =>
  crypto.createHash('sha256').update(bytes).digest('hex');
const enc = (s) => new TextEncoder().encode(s);

// Dummy German pack: English fallback strings, one umlaut string
// to pin the Palm Latin conversion, QWERTZ keyboard container,
// LLM-translation notice.
function dummyDePack(packVersion, extra) {
  return Object.assign({
    format: 'parmos-i18n-pack/1',
    locale: 'deDE', lang: 'de', packVersion: packVersion,
    parmOs: { minInternal: 384, maxInternal: null },
    localeRef: { language: 2, country: 8, encoding: 3 },
    keyboard: { rows: [['q', 'w', 'e', 'r', 't', 'z'],
                       ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'ö', 'ä'],
                       ['y', 'x', 'c', 'v', 'b', 'n', 'm', 'ü', 'ß']] },
    translationNotice: 'Diese Übersetzung wurde mit einem LLM erstellt.',
    strings: {
      'os.button.cancel': 'Abbrechen',
      'os.test.umlaut': 'Grüße…',
      'host.dialog.cancel': 'Abbrechen'
    }
  }, extra || {});
}
function manifestFor(pack, packBytes, appBytes) {
  return {
    format: 'parmos-i18n-manifest/1',
    locale: 'deDE', lang: 'de', packVersion: pack.packVersion,
    files: [
      { role: 'pack', file: 'de.pack.json',
        size: packBytes.length, sha256: sha256(packBytes) },
      { role: 'initialApp', file: 'Date2.prc', displayName: 'Kalender',
        size: appBytes.length, sha256: sha256(appBytes),
        type: 'appl', creator: 'date' }
    ]
  };
}
// Mock server: Map of URL -> Uint8Array. Missing URL = HTTP 404,
// serverDown = fetch rejects (offline).
function mockFetch(server) {
  return (url) => {
    if (server.down) return Promise.reject(new Error('offline'));
    const bytes = server.files.get(url);
    if (!bytes) return Promise.resolve({ ok: false, status: 404 });
    return Promise.resolve({
      ok: true, status: 200,
      arrayBuffer: () => Promise.resolve(
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
    });
  };
}
function memoryStorage() {
  const map = new Map();
  return {
    map,
    get: (locale) => Promise.resolve(map.get(locale) || null),
    put: (rec) => { map.set(rec.id, rec); return Promise.resolve(); },
    list: () => Promise.resolve([...map.values()])
  };
}
const BASE = 'https://example.invalid/parmos/apps/';
function serve(server, pack, appBytes) {
  const packBytes = enc(JSON.stringify(pack));
  const manifest = manifestFor(pack, packBytes, appBytes);
  server.files.set(BASE + 'deDE/manifest.json', enc(JSON.stringify(manifest)));
  server.files.set(BASE + 'deDE/de.pack.json', packBytes);
  server.files.set(BASE + 'deDE/Date2.prc', appBytes);
  return manifest;
}

async function main() {
  // ---------- 1: validation ----------
  {
    const pack = dummyDePack(1);
    check('dummy de pack validates',
      LP.parmValidateLangPack(pack, { internal: 384 }).ok);
    check('pack for a newer Parm OS is rejected as too-old host',
      LP.parmValidateLangPack(
        dummyDePack(1, { parmOs: { minInternal: 999, maxInternal: null } }),
        { internal: 384 }).errors.includes('parm-os-too-old'));
    check('pack past its maxInternal is rejected',
      LP.parmValidateLangPack(
        dummyDePack(1, { parmOs: { minInternal: null, maxInternal: 383 } }),
        { internal: 384 }).errors.includes('parm-os-too-new'));
    check('locale/lang mismatch is rejected',
      LP.parmValidateLangPack(dummyDePack(1, { lang: 'fr' }), {})
        .errors.includes('locale-lang-mismatch'));
    const appBytes = enc('dummy-prc');
    const manifest = manifestFor(pack, enc(JSON.stringify(pack)), appBytes);
    check('manifest validates', LP.parmValidateManifest(manifest).ok);
    const traversal = JSON.parse(JSON.stringify(manifest));
    traversal.files[1].file = '../Date2.prc';
    check('path traversal file name is rejected',
      LP.parmValidateManifest(traversal).errors.includes('bad-file-name'));
    const noHash = JSON.parse(JSON.stringify(manifest));
    noHash.files[0].sha256 = 'xyz';
    check('malformed hash is rejected',
      LP.parmValidateManifest(noHash).errors.includes('bad-file-sha256'));
    check('file URL preserves case',
      LP.parmLangPackFileUrl(BASE, 'deDE', 'Date2.prc') ===
        BASE + 'deDE/Date2.prc');
  }

  // ---------- 2: embedded packs share the shape ----------
  for (const lang of ['en', 'ja']) {
    const pack = PARM_I18N_PACKS.packs[lang];
    check('embedded ' + lang + ' pack has the 599-5 shape',
      LP.parmValidateLangPack(pack, { internal: 384 }).ok,
      JSON.stringify(LP.parmValidateLangPack(pack, { internal: 384 }).errors));
  }
  check('embedded ja pack carries the LLM notice, en does not',
    typeof PARM_I18N_PACKS.packs.ja.translationNotice === 'string' &&
    PARM_I18N_PACKS.packs.en.translationNotice === null);

  // ---------- 3: download, store, register ----------
  const storage = memoryStorage();
  const server = { files: new Map(), down: false };
  const appBytes = enc('dummy-date2-prc-bytes');
  serve(server, dummyDePack(1), appBytes);
  const store = LP.parmCreateLangPackStore({
    fetchFn: mockFetch(server), storage, base: BASE, internal: 384 });
  {
    const r = await store.ensurePack('deDE');
    check('ensurePack downloads and registers', r.ok && r.source === 'download',
      JSON.stringify(r.errors || r.source));
    check('record stored under the locale',
      storage.map.has('deDE') && storage.map.get('deDE').packVersion === 1);
    parmI18nSetLang('de');
    check('parmT serves the downloaded pack',
      parmT('os.button.cancel') === 'Abbrechen');
    check('layer A umlauts became Palm Latin bytes',
      parmT('os.test.umlaut') === 'Gr\xfc\xdfe\x85',
      JSON.stringify(parmT('os.test.umlaut')));
    check('missing ids still fall back to English',
      parmT('os.button.ok') === PARM_I18N_PACKS.packs.en.strings['os.button.ok']);
    const entries = store.initialAppEntries(r.manifest);
    check('initial-app entry keeps case, identity and hash',
      entries.length === 1 && entries[0].file === 'Date2.prc' &&
      entries[0].url === BASE + 'deDE/Date2.prc' &&
      entries[0].type === 'appl' && entries[0].creator === 'date' &&
      entries[0].sha256 === sha256(appBytes) &&
      entries[0].displayName === 'Kalender');
  }

  // ---------- 4: restart / offline reuse ----------
  {
    delete PARM_I18N_PACKS.packs.de;
    parmI18nSetLang('de');
    check('without the pack, de falls back to English',
      parmI18nGetLang() === 'en');
    const store2 = LP.parmCreateLangPackStore({
      fetchFn: mockFetch({ files: new Map(), down: true }),
      storage, base: BASE, internal: 384 });
    const loaded = await store2.loadCached();
    check('restart registers the cached pack offline',
      loaded.ok && loaded.loaded.includes('deDE'));
    parmI18nSetLang('de');
    check('cached pack serves strings after restart',
      parmT('os.button.cancel') === 'Abbrechen');
    const r = await store2.ensurePack('deDE');
    check('ensurePack offline falls back to the cache',
      r.ok && r.source === 'cache-offline');
    const r2 = await store.ensurePack('deDE');
    check('unchanged server version uses the cache',
      r2.ok && r2.source === 'cache');
  }

  // ---------- 5: update, hash mismatch, range rejection ----------
  {
    serve(server, dummyDePack(2, {
      strings: { 'os.button.cancel': 'Abbrechen v2' } }), appBytes);
    const r = await store.ensurePack('deDE');
    check('newer packVersion re-downloads',
      r.ok && r.source === 'download' && r.packVersion === 2);
    parmI18nSetLang('de');
    check('updated strings are served',
      parmT('os.button.cancel') === 'Abbrechen v2');

    // Corrupt the served pack bytes without updating the manifest.
    const good = server.files.get(BASE + 'deDE/de.pack.json');
    const bad = new Uint8Array(good); bad[10] ^= 0xFF;
    const manifest3 = manifestFor(dummyDePack(3), good, appBytes);
    server.files.set(BASE + 'deDE/manifest.json', enc(JSON.stringify(manifest3)));
    server.files.set(BASE + 'deDE/de.pack.json', bad);
    const rBad = await store.ensurePack('deDE');
    check('hash mismatch is rejected',
      !rBad.ok && rBad.errors.some((e) => e.startsWith('sha256-mismatch')),
      JSON.stringify(rBad.errors));
    check('previous cache and registration survive the mismatch',
      storage.map.get('deDE').packVersion === 2 &&
      parmT('os.button.cancel') === 'Abbrechen v2');

    serve(server, dummyDePack(4, {
      parmOs: { minInternal: 999, maxInternal: null } }), appBytes);
    const rRange = await store.ensurePack('deDE');
    check('out-of-range pack is rejected',
      !rRange.ok && rRange.errors.includes('parm-os-too-old'));
    check('cache still holds v2 after range rejection',
      storage.map.get('deDE').packVersion === 2);
  }

  // ---------- 6: no cache + no network ----------
  {
    const empty = memoryStorage();
    const store3 = LP.parmCreateLangPackStore({
      fetchFn: mockFetch({ files: new Map(), down: true }),
      storage: empty, base: BASE, internal: 384 });
    const r = await store3.ensurePack('frFR');
    check('fetch failure with no cache is retryable',
      !r.ok && r.retryable === true);
    check('nothing was stored on failure', empty.map.size === 0);
    const r404 = await LP.parmCreateLangPackStore({
      fetchFn: mockFetch({ files: new Map(), down: false }),
      storage: empty, base: BASE, internal: 384 }).ensurePack('frFR');
    check('missing manifest (404) is also a retryable failure',
      !r404.ok && r404.retryable === true);
  }

  parmI18nSetLang('ja');
  console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
