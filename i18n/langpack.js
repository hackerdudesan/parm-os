// Language-pack format, manifest, download and cache (ToDo 599-5).
//
// A language pack is one JSON file per locale, pre-generated and
// placed on the server next to that locale's initial-app set
// (spec decision 2026-12-26: pre-generated packs + PIM apps,
// loaded when the language is selected; en/ja packs are embedded
// in the HTML in this same shape, see i18n/packs.js). The server
// layout itself is 599-13; this module owns the formats and the
// fetch/store machinery the selection UI (599-6) will drive.
//
// Pack format "parmos-i18n-pack/1" (one pack object):
//   format           'parmos-i18n-pack/1'
//   locale           locale code, e.g. 'deDE' (language+country)
//   lang             pack code used by parmT, e.g. 'de'
//   packVersion      integer, bumped on every pack revision
//   parmOs           { minInternal, maxInternal } supported Parm
//                    OS internal range; null = unbounded
//   localeRef        { language, country, encoding } SDK values
//                    referencing the LANG_TABLE definition (599-4);
//                    the definition itself stays in the OS
//   keyboard         on-screen keyboard layout (599-9), or
//                    null for the page's built-in layout:
//                    { rows: [[key,...],...]   letter rows
//                      symbols: {key: symbol}  symbol layer
//                      shift: {key: text} }    shift overrides
//                    Keys are single characters; symbol/shift
//                    values are 1-2 characters (German shift-ß
//                    is 'SS': capital ẞ has no Palm Latin byte).
//                    Source definitions live in
//                    i18n/keyboards.json; the pack builder
//                    copies one locale's entry in here.
//   translationNotice  LLM-translation disclosure text shown for
//                    this pack, or null (original/human packs)
//   strings          catalog ID -> text (UTF-8 in the file).
//                    Layer A ids (os.*, except os.loader.* and
//                    os.errorLog.*) are
//                    converted to Palm byte strings on register,
//                    exactly as the embedded packs carry them;
//                    host.*, os.loader.* and os.errorLog.* stay
//                    Unicode.
//
// Manifest format "parmos-i18n-manifest/1" (one per locale dir):
//   format, locale, lang, packVersion
//   files: [{ role: 'pack'|'initialApp', file, size, sha256,
//             type?, creator?, displayName? }]
//   File names are bare names, case-exact (ToDo 610: the server
//   is case-sensitive); paths and '..' are rejected. URLs are
//   base + locale + '/' + file with the case preserved.
//
// Failure rule: nothing here may make the OS unbootable. A failed
// download, a hash mismatch or an out-of-range pack leaves the
// previous state (embedded en/ja, or the cached pack) in place
// and reports a retryable result for the selection UI.
//
// Server language index (ToDo 599-25): one file at the base
// directory, languages.json, listing the locales whose pack +
// initial-app set is placed on the server:
//   { format: 'parmos-i18n-index/1',
//     languages: [{ locale, lang, nativeName, langType }] }
// The host fetches it at boot and offers, in the first-launch
// selection and in Prefs, the union of embedded, cached, and
// indexed locales (intersected with the OS language table in
// parmos.js). If the index cannot be fetched or validated, only
// embedded and cached locales are offered -- that is the spec,
// not a silent fallback: a language whose pack cannot be
// downloaded must not be selectable. Placement must therefore
// include languages.json next to the per-locale directories
// (599-13).
'use strict';

var PARM_I18N_PACK_FORMAT = 'parmos-i18n-pack/1';
var PARM_I18N_MANIFEST_FORMAT = 'parmos-i18n-manifest/1';
var PARM_I18N_INDEX_FORMAT = 'parmos-i18n-index/1';
var PARM_I18N_INDEX_FILE = 'languages.json';
// Placed initial-app / language-pack directory (same base as the
// ToDo 604 initial apps; per-locale subdirectories under it).
var PARM_I18N_BASE = 'https://tatsushi.com/parmos/apps/';

function _parmI18nPacksRoot() {
  if (typeof PARM_I18N_PACKS !== 'undefined') return PARM_I18N_PACKS;
  if (typeof require !== 'undefined') return require('./packs.js').PARM_I18N_PACKS;
  return null;
}

// Unicode -> Palm Latin byte string. Palm Latin is the Palm OS
// variant of CP1252: ASCII and U+00A0..U+00FF map to the same
// byte; the printable CP1252 punctuation in 0x80..0x9F maps back
// to those bytes (ellipsis is 0x85, as in the embedded en pack).
// Z-caron (CP1252 0x8E/0x9E, added to CP1252 in 1997) is NOT in
// the repertoire: the text-font metrics mark those slots absent
// (ToDo 599-8; see tools/latin1-repertoire.js, the build-side
// copy of this table — keep the two in sync).
// Returns null when a character has no Palm Latin byte.
var _PALM_LATIN_SPECIALS = {
  '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85,
  '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8A,
  '‹': 0x8B, 'Œ': 0x8C, '‘': 0x91, '’': 0x92,
  '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97,
  '˜': 0x98, '™': 0x99, 'š': 0x9A, '›': 0x9B, 'œ': 0x9C,
  'Ÿ': 0x9F
};
function parmUnicodeToPalmLatin(text) {
  var out = '';
  for (var i = 0; i < text.length; i++) {
    var ch = text[i], code = text.charCodeAt(i);
    if (code < 0x80 || (code >= 0xA0 && code <= 0xFF)) { out += ch; continue; }
    var b = _PALM_LATIN_SPECIALS[ch];
    if (b === undefined) return null;
    out += String.fromCharCode(b);
  }
  return out;
}

function _isInt(v) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v; }

// Validate one pack object. opts.internal (current Parm OS
// internal) checks the supported range when given. Returns
// { ok, errors: [code,...] } with stable machine-readable codes;
// display text is the selection UI's job (599-6).
function parmValidateLangPack(pack, opts) {
  var errors = [];
  if (!pack || typeof pack !== 'object') return { ok: false, errors: ['not-an-object'] };
  if (pack.format !== PARM_I18N_PACK_FORMAT) errors.push('bad-format');
  if (!/^[a-z]{2}[A-Z]{2}$/.test(pack.locale || '')) errors.push('bad-locale');
  if (!/^[a-z]{2}$/.test(pack.lang || '')) errors.push('bad-lang');
  if (pack.locale && pack.lang && pack.locale.slice(0, 2) !== pack.lang)
    errors.push('locale-lang-mismatch');
  if (!_isInt(pack.packVersion) || pack.packVersion < 1) errors.push('bad-pack-version');
  var range = pack.parmOs || {};
  if (range.minInternal !== null && range.minInternal !== undefined &&
      !_isInt(range.minInternal)) errors.push('bad-min-internal');
  if (range.maxInternal !== null && range.maxInternal !== undefined &&
      !_isInt(range.maxInternal)) errors.push('bad-max-internal');
  if (opts && _isInt(opts.internal)) {
    if (_isInt(range.minInternal) && opts.internal < range.minInternal)
      errors.push('parm-os-too-old');
    if (_isInt(range.maxInternal) && opts.internal > range.maxInternal)
      errors.push('parm-os-too-new');
  }
  var ref = pack.localeRef || {};
  if (!_isInt(ref.language) || !_isInt(ref.country) || !_isInt(ref.encoding))
    errors.push('bad-locale-ref');
  if (pack.keyboard !== null && pack.keyboard !== undefined) {
    // 599-9: rows of single-character keys (at most 12 per row:
    // the page's flex keys shrink, but beyond that they stop
    // being tappable), optional symbol-layer and shift-override
    // maps. Every key/symbol/shift text must be encodable in
    // the pack's encoding, so a layout can never offer a key
    // whose character cannot reach the app.
    var kb = pack.keyboard;
    var kbBad = !kb || typeof kb !== 'object' || !Array.isArray(kb.rows) ||
      kb.rows.length < 1 || kb.rows.length > 5;
    var kbKeys = {};
    if (!kbBad) {
      kb.rows.forEach(function (r) {
        if (!Array.isArray(r) || r.length < 1 || r.length > 12) kbBad = true;
        else r.forEach(function (k) {
          if (typeof k !== 'string' || k.length !== 1 || kbKeys[k]) kbBad = true;
          kbKeys[k] = true;
        });
      });
    }
    if (!kbBad) {
      ['symbols', 'shift'].forEach(function (field) {
        var map = kb[field];
        if (map === null || map === undefined) return;
        if (typeof map !== 'object' || Array.isArray(map)) { kbBad = true; return; }
        for (var k in map) {
          if (!kbKeys[k] || typeof map[k] !== 'string' ||
              map[k].length < 1 || map[k].length > 2) kbBad = true;
        }
      });
    }
    if (!kbBad && ref.encoding === 3) {
      var texts = Object.keys(kbKeys);
      ['symbols', 'shift'].forEach(function (field) {
        if (kb[field]) for (var k in kb[field]) texts.push(kb[field][k]);
      });
      if (texts.some(function (t) {
        return parmUnicodeToPalmLatin(t) === null;
      })) kbBad = true;
    }
    if (kbBad) errors.push('bad-keyboard');
  }
  if (pack.translationNotice !== null && pack.translationNotice !== undefined &&
      typeof pack.translationNotice !== 'string') errors.push('bad-translation-notice');
  if (!pack.strings || typeof pack.strings !== 'object') errors.push('bad-strings');
  else {
    for (var id in pack.strings)
      if (typeof pack.strings[id] !== 'string') { errors.push('bad-string-value'); break; }
  }
  return { ok: errors.length === 0, errors: errors };
}

// A manifest file entry name must be a bare, case-exact file
// name: no directories, no traversal, no leading dot.
function parmValidPackFileName(name) {
  return typeof name === 'string' && name.length > 0 &&
    name.indexOf('/') < 0 && name.indexOf('\\') < 0 &&
    name !== '.' && name !== '..' && name[0] !== '.';
}

function parmValidateManifest(manifest) {
  var errors = [];
  if (!manifest || typeof manifest !== 'object')
    return { ok: false, errors: ['not-an-object'] };
  if (manifest.format !== PARM_I18N_MANIFEST_FORMAT) errors.push('bad-format');
  if (!/^[a-z]{2}[A-Z]{2}$/.test(manifest.locale || '')) errors.push('bad-locale');
  if (!/^[a-z]{2}$/.test(manifest.lang || '')) errors.push('bad-lang');
  if (!_isInt(manifest.packVersion) || manifest.packVersion < 1)
    errors.push('bad-pack-version');
  if (!Array.isArray(manifest.files) || !manifest.files.length) {
    errors.push('bad-files');
  } else {
    var packs = 0, seen = {};
    manifest.files.forEach(function (f) {
      if (!f || (f.role !== 'pack' && f.role !== 'initialApp')) {
        errors.push('bad-file-role'); return;
      }
      if (f.role === 'pack') packs++;
      if (!parmValidPackFileName(f.file)) errors.push('bad-file-name');
      else if (seen[f.file]) errors.push('duplicate-file');
      else seen[f.file] = true;
      if (!_isInt(f.size) || f.size < 0) errors.push('bad-file-size');
      if (!/^[0-9a-f]{64}$/.test(f.sha256 || '')) errors.push('bad-file-sha256');
      if (f.role === 'initialApp' &&
          (typeof f.type !== 'string' || f.type.length !== 4 ||
           typeof f.creator !== 'string' || f.creator.length !== 4))
        errors.push('bad-initial-app-identity');
    });
    if (packs !== 1) errors.push('pack-file-count');
  }
  return { ok: errors.length === 0, errors: errors };
}

function parmValidateLangIndex(index) {
  var errors = [];
  if (!index || typeof index !== 'object')
    return { ok: false, errors: ['not-an-object'] };
  if (index.format !== PARM_I18N_INDEX_FORMAT) errors.push('bad-format');
  if (!Array.isArray(index.languages)) {
    errors.push('bad-languages');
  } else {
    var seen = {};
    index.languages.forEach(function (l) {
      if (!l || !/^[a-z]{2}[A-Z]{2}$/.test(l.locale || '')) {
        errors.push('bad-locale'); return;
      }
      if (seen[l.locale]) errors.push('duplicate-locale');
      seen[l.locale] = true;
      if (!/^[a-z]{2}$/.test(l.lang || '') ||
          l.locale.slice(0, 2) !== l.lang) errors.push('bad-lang');
      if (typeof l.nativeName !== 'string' || !l.nativeName)
        errors.push('bad-native-name');
      if (!_isInt(l.langType) || l.langType < 0 || l.langType > 255)
        errors.push('bad-lang-type');
    });
  }
  return { ok: errors.length === 0, errors: errors };
}

// Case-exact URL for one manifest file (ToDo 610).
function parmLangPackFileUrl(base, locale, file) {
  return base + locale + '/' + encodeURIComponent(file);
}

// SHA-256 hex of a Uint8Array, via WebCrypto (browser and
// Node >= 19 both provide crypto.subtle).
function parmSha256Hex(bytes) {
  var subtle = (typeof crypto !== 'undefined' && crypto.subtle) || null;
  if (!subtle) return Promise.reject(new Error('sha256-unavailable'));
  return subtle.digest('SHA-256', bytes).then(function (buf) {
    var out = '', view = new Uint8Array(buf);
    for (var i = 0; i < view.length; i++)
      out += ('0' + view[i].toString(16)).slice(-2);
    return out;
  });
}

// Install a validated pack into the parmT registry. Layer A
// strings become Palm byte strings for Palm Latin packs
// (encoding 3); other encodings are expected to arrive already
// in byte-string form (the embedded ja pack does). A string
// with no Palm Latin byte rejects the whole pack: a partially
// converted pack must never reach the display.
function parmRegisterLangPack(pack) {
  var root = _parmI18nPacksRoot();
  if (!root) return { ok: false, errors: ['no-pack-registry'] };
  var strings = {};
  var palmLatin = pack.localeRef && pack.localeRef.encoding === 3;
  for (var id in pack.strings) {
    var s = pack.strings[id];
    var isByteString = id.indexOf('os.') === 0 &&
      id.indexOf('os.loader.') !== 0 && id.indexOf('os.errorLog.') !== 0;
    if (palmLatin && isByteString) {
      s = parmUnicodeToPalmLatin(s);
      if (s === null) return { ok: false, errors: ['unencodable-string:' + id] };
    }
    strings[id] = s;
  }
  root.packs[pack.lang] = {
    format: pack.format, locale: pack.locale, lang: pack.lang,
    packVersion: pack.packVersion, parmOs: pack.parmOs || null,
    localeRef: pack.localeRef, keyboard: pack.keyboard || null,
    translationNotice: pack.translationNotice || null,
    strings: strings
  };
  return { ok: true, errors: [] };
}

// The download/cache store. Dependencies are injected so the
// page wires fetch + IndexedDB and tests wire mocks:
//   fetchFn(url) -> Promise<{ ok, status, arrayBuffer() }>
//   storage: { get(locale)->Promise<record|null>,
//              put(record)->Promise, list()->Promise<[record]> }
//   base: directory URL ending in '/'
//   internal: current Parm OS internal number
// A stored record is { id: locale, v: 1, locale, packVersion,
// manifest, pack, packSha256, storedAt }.
function parmCreateLangPackStore(deps) {
  var fetchFn = deps.fetchFn;
  var storage = deps.storage;
  var base = deps.base || PARM_I18N_BASE;
  var internal = deps.internal;

  function fetchBytes(url) {
    // A fetch implementation that throws synchronously must
    // follow the same failure path as a rejected promise
    // (599-28: it otherwise aborted boot in the page harness).
    var pending;
    try { pending = fetchFn(url); }
    catch (e) { return Promise.reject(e); }
    return pending.then(function (res) {
      if (!res || !res.ok) throw new Error('http-' + (res ? res.status : 'no-response'));
      return res.arrayBuffer();
    }).then(function (buf) { return new Uint8Array(buf); });
  }
  function fetchJson(url) {
    return fetchBytes(url).then(function (bytes) {
      return JSON.parse(new TextDecoder('utf-8').decode(bytes));
    });
  }
  function verifyFile(bytes, entry) {
    if (bytes.length !== entry.size)
      return Promise.resolve({ ok: false, errors: ['size-mismatch:' + entry.file] });
    return parmSha256Hex(bytes).then(function (hex) {
      return hex === entry.sha256
        ? { ok: true, errors: [] }
        : { ok: false, errors: ['sha256-mismatch:' + entry.file] };
    });
  }

  // Register every cached pack without touching the network
  // (boot path: offline reuse). Invalid or out-of-range cached
  // packs are skipped, never fatal.
  function loadCached() {
    return storage.list().then(function (records) {
      var loaded = [];
      (records || []).forEach(function (rec) {
        if (!rec || !rec.pack) return;
        if (!parmValidateLangPack(rec.pack, { internal: internal }).ok) return;
        if (parmRegisterLangPack(rec.pack).ok) loaded.push(rec.locale);
      });
      return { ok: true, loaded: loaded };
    }, function () { return { ok: false, loaded: [] }; });
  }

  // Make sure the pack for `locale` is present and registered.
  // Cache-first with a manifest check: when the network answers,
  // a newer packVersion (or a changed hash at the same version)
  // re-downloads; when it does not, a valid cache is used as-is.
  // With no cache and no network the result is a retryable
  // failure and nothing changes.
  function ensurePack(locale) {
    return storage.get(locale).then(function (cached) {
      var cachedOk = cached && cached.pack &&
        parmValidateLangPack(cached.pack, { internal: internal }).ok;
      return fetchJson(parmLangPackFileUrl(base, locale, 'manifest.json'))
        .then(function (manifest) {
          var mv = parmValidateManifest(manifest);
          if (!mv.ok) return { ok: false, errors: mv.errors, retryable: false };
          if (manifest.locale !== locale)
            return { ok: false, errors: ['manifest-locale-mismatch'], retryable: false };
          var packEntry = manifest.files.filter(function (f) {
            return f.role === 'pack';
          })[0];
          if (cachedOk && cached.packVersion === manifest.packVersion &&
              cached.packSha256 === packEntry.sha256) {
            parmRegisterLangPack(cached.pack);
            return { ok: true, source: 'cache', manifest: manifest,
                     packVersion: manifest.packVersion };
          }
          return fetchBytes(parmLangPackFileUrl(base, locale, packEntry.file))
            .then(function (bytes) {
              return verifyFile(bytes, packEntry).then(function (v) {
                if (!v.ok) return { ok: false, errors: v.errors, retryable: true };
                var pack;
                try {
                  pack = JSON.parse(new TextDecoder('utf-8').decode(bytes));
                } catch (e) {
                  return { ok: false, errors: ['pack-not-json'], retryable: true };
                }
                var pv = parmValidateLangPack(pack, { internal: internal });
                if (!pv.ok) return { ok: false, errors: pv.errors, retryable: false };
                if (pack.locale !== locale || pack.lang !== manifest.lang)
                  return { ok: false, errors: ['pack-locale-mismatch'], retryable: false };
                if (pack.packVersion !== manifest.packVersion)
                  return { ok: false, errors: ['pack-version-mismatch'], retryable: false };
                var reg = parmRegisterLangPack(pack);
                if (!reg.ok) return { ok: false, errors: reg.errors, retryable: false };
                var record = {
                  id: locale, v: 1, locale: locale,
                  packVersion: pack.packVersion, manifest: manifest,
                  pack: pack, packSha256: packEntry.sha256,
                  storedAt: Date.now()
                };
                return storage.put(record).then(function () {
                  return { ok: true, source: 'download', manifest: manifest,
                           packVersion: pack.packVersion };
                }, function () {
                  // Registered for this session even if persisting
                  // failed; the next boot simply re-downloads.
                  return { ok: true, source: 'download-unstored',
                           manifest: manifest, packVersion: pack.packVersion };
                });
              });
            });
        })
        .catch(function (e) {
          if (cachedOk) {
            parmRegisterLangPack(cached.pack);
            return { ok: true, source: 'cache-offline',
                     manifest: cached.manifest || null,
                     packVersion: cached.packVersion };
          }
          return { ok: false, errors: ['fetch-failed:' + (e && e.message || e)],
                   retryable: true };
        });
    });
  }

  // Initial-app catalog entries for a locale, in the shape the
  // existing initial-app download path (ToDo 604) consumes,
  // with the language-specific URL and hash attached. The
  // caller swaps these into the catalog by type+creator.
  function initialAppEntries(manifest) {
    return manifest.files.filter(function (f) {
      return f.role === 'initialApp';
    }).map(function (f) {
      return {
        file: f.file,
        displayName: f.displayName || f.file,
        size: f.size, type: f.type, creator: f.creator,
        url: parmLangPackFileUrl(base, manifest.locale, f.file),
        sha256: f.sha256
      };
    });
  }

  // Locales with a valid cached pack (offline-available).
  function cachedLocales() {
    return storage.list().then(function (records) {
      var out = [];
      (records || []).forEach(function (rec) {
        if (rec && rec.pack && rec.locale &&
            parmValidateLangPack(rec.pack, { internal: internal }).ok)
          out.push(rec.locale);
      });
      return out;
    }, function () { return []; });
  }

  // Fetch and validate the server language index (599-25).
  // Resolves { ok, languages } or { ok: false, errors }; never
  // rejects, so the caller can apply the embedded+cached rule.
  function fetchIndex() {
    return fetchJson(base + PARM_I18N_INDEX_FILE).then(function (index) {
      var v = parmValidateLangIndex(index);
      if (!v.ok) return { ok: false, errors: v.errors, languages: [] };
      return { ok: true, errors: [], languages: index.languages };
    }).catch(function (e) {
      return { ok: false, languages: [],
               errors: ['fetch-failed:' + (e && e.message || e)] };
    });
  }

  return {
    loadCached: loadCached,
    cachedLocales: cachedLocales,
    fetchIndex: fetchIndex,
    ensurePack: ensurePack,
    initialAppEntries: initialAppEntries,
    verifyFile: verifyFile
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    PARM_I18N_PACK_FORMAT: PARM_I18N_PACK_FORMAT,
    PARM_I18N_MANIFEST_FORMAT: PARM_I18N_MANIFEST_FORMAT,
    PARM_I18N_INDEX_FORMAT: PARM_I18N_INDEX_FORMAT,
    PARM_I18N_INDEX_FILE: PARM_I18N_INDEX_FILE,
    PARM_I18N_BASE: PARM_I18N_BASE,
    parmUnicodeToPalmLatin: parmUnicodeToPalmLatin,
    parmValidateLangPack: parmValidateLangPack,
    parmValidateManifest: parmValidateManifest,
    parmValidateLangIndex: parmValidateLangIndex,
    parmValidPackFileName: parmValidPackFileName,
    parmLangPackFileUrl: parmLangPackFileUrl,
    parmSha256Hex: parmSha256Hex,
    parmRegisterLangPack: parmRegisterLangPack,
    parmCreateLangPackStore: parmCreateLangPackStore
  };
}
