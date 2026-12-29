#!/usr/bin/env node
// Language-pack manifest builder + placement list + exact-URL
// verification (ToDo 599-13, server placement).
//
// The per-locale server directory (599-5 layout) is
//   https://tatsushi.com/parmos/apps/<locale>/
// holding manifest.json, the language pack and that locale's
// initial-app set. This tool builds the manifest from the
// generated files themselves (i18n/out/<locale>/, gitignored):
// type/creator/displayName are read from each PRC's real header
// and tAIN resource, never guessed (a guessed creator leaves the
// install pending forever; found in the 599-12 test).
//
//   node tools/i18n-manifest.js build --locale deDE [--dir DIR]
//       Scan DIR (default i18n/out/<locale>/), write
//       DIR/manifest.json (parmos-i18n-manifest/1) and print the
//       placement list. Exactly one *.pack.json and at least one
//       .prc must be present; the pack must validate (599-5) and
//       its locale must match --locale.
//   node tools/i18n-manifest.js verify --locale deDE [--dir DIR]
//       Re-check DIR against its manifest.json: every listed
//       file exists with the recorded size and SHA-256, PRC
//       type/creator/displayName still match the real header,
//       and no unlisted file sits in the directory (a stray file
//       would be uploaded unnoticed). Exit 1 on any mismatch.
//   node tools/i18n-manifest.js list --locale deDE [--dir DIR]
//       [--base URL] [--out FILE]
//       Print (or write) the placement list: every file with its
//       case-exact name, size, SHA-256 and placement URL.
//   node tools/i18n-manifest.js index --locales deDE,frFR,itIT
//       [--out FILE]
//       Write the server language index (languages.json,
//       parmos-i18n-index/1, ToDo 599-25) for the placed locales,
//       from the OS language table (parmos.js LANG_TABLE).
//       Place it at the base directory next to the per-locale
//       directories; without it only embedded/cached languages
//       are offered.
//   node tools/i18n-manifest.js verify-urls --locale deDE
//       [--dir DIR] [--base URL]
//       After placement: GET every exact URL the page will
//       fetch (manifest.json plus each manifest file, case
//       preserved, ToDo 610) and compare status, byte length
//       and SHA-256 against the manifest. (GET, not HEAD: the
//       development VM's proxy gzips responses and drops
//       Content-Length, so the received bytes are the only
//       trustworthy measure; the hash check is stronger
//       anyway.) A same-name file in different case does NOT
//       count as verified. Exit 1 on any mismatch. Also
//       reports whether the response carries
//       Access-Control-Allow-Origin (needed for cross-origin
//       fetch from another site / a downloaded HTML file).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  PARM_I18N_MANIFEST_FORMAT, PARM_I18N_INDEX_FORMAT, PARM_I18N_BASE,
  parmValidateLangPack, parmValidateManifest, parmValidateLangIndex,
  parmLangPackFileUrl,
} = require('../i18n/langpack.js');
const { LANG_TABLE } = require('../parmos.js');
const { prcDisplayName } = require('./bundle-apps.js');
const { APPS, decodePalmLatin } = require('./i18n-prc.js');

const ROOT = path.join(__dirname, '..');
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

// Real header identity of a PRC: database name (bytes 0..31),
// type (0x3C) and creator (0x40), plus the tAIN display name.
// The tAIN bytes are in the locale's encoding: Shift_JIS for
// Japanese (LANG_TABLE sjis), Palm Latin otherwise. Decoding
// Japanese names as Palm Latin garbled them in the reinstall
// dialog (user report 2026-12-28, ToDo 599-33: 予定表2 showed
// as mojibake), so the locale decides the decoder.
function prcIdentity(bytes, locale) {
  if (!bytes || bytes.length < 78) throw new Error('prc too short');
  const cstr = (off, max) => {
    let s = '';
    for (let i = 0; i < max && bytes[off + i] !== 0; i++)
      s += String.fromCharCode(bytes[off + i]);
    return s;
  };
  const rawDisplay = prcDisplayName(bytes);
  let displayName = rawDisplay;
  if (rawDisplay) {
    const rawBytes = [...rawDisplay].map((c) => c.charCodeAt(0) & 0xFF);
    const lang = LANG_TABLE.find((e) => e.localeCode === locale);
    try {
      displayName = lang && lang.sjis
        ? new TextDecoder('shift_jis').decode(Uint8Array.from(rawBytes))
        : decodePalmLatin(rawBytes);
    } catch (e) { /* keep the raw byte string */ }
  }
  return {
    dbName: cstr(0, 32),
    type: cstr(0x3C, 4),
    creator: cstr(0x40, 4),
    displayName,
  };
}

// Order initial apps as in i18n-prc APPS (PIM, Prefs, Launcher,
// System), unknown files after, by name.
const APP_ORDER = APPS.map((a) => a.out);
function appRank(file) {
  const i = APP_ORDER.indexOf(file);
  return i < 0 ? APP_ORDER.length : i;
}

function scanDir(dir) {
  const names = fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile()).map((e) => e.name);
  return {
    packs: names.filter((n) => n.endsWith('.pack.json')),
    prcs: names.filter((n) => /\.prc$/i.test(n))
      .sort((a, b) => appRank(a) - appRank(b) ||
        (a < b ? -1 : a > b ? 1 : 0)),
    others: names.filter((n) => !n.endsWith('.pack.json') &&
      !/\.prc$/i.test(n) && n !== 'manifest.json'),
  };
}

function buildManifest(dir, locale) {
  const scan = scanDir(dir);
  if (scan.packs.length !== 1)
    throw new Error('expected exactly one *.pack.json in ' + dir +
      ', found ' + scan.packs.length +
      (scan.packs.length ? ': ' + scan.packs.join(', ') : ''));
  if (!scan.prcs.length)
    throw new Error('no .prc initial apps in ' + dir);
  if (scan.others.length)
    throw new Error('unlisted files in ' + dir + ' (remove before ' +
      'placement): ' + scan.others.join(', '));
  const packFile = scan.packs[0];
  const packBytes = fs.readFileSync(path.join(dir, packFile));
  const pack = JSON.parse(packBytes.toString('utf8'));
  const pv = parmValidateLangPack(pack, {});
  if (!pv.ok)
    throw new Error('pack invalid: ' + pv.errors.join(', '));
  if (pack.locale !== locale)
    throw new Error('pack locale ' + pack.locale +
      ' does not match --locale ' + locale);
  const files = [{
    role: 'pack', file: packFile,
    size: packBytes.length, sha256: sha256(packBytes),
  }];
  for (const file of scan.prcs) {
    const bytes = fs.readFileSync(path.join(dir, file));
    const id = prcIdentity(bytes, locale);
    files.push({
      role: 'initialApp', file,
      displayName: id.displayName,
      size: bytes.length, sha256: sha256(bytes),
      type: id.type, creator: id.creator,
    });
  }
  const manifest = {
    format: PARM_I18N_MANIFEST_FORMAT,
    locale: pack.locale, lang: pack.lang,
    packVersion: pack.packVersion,
    files,
  };
  const mv = parmValidateManifest(manifest);
  if (!mv.ok)
    throw new Error('built manifest invalid: ' + mv.errors.join(', '));
  return manifest;
}

// Compare a directory against its manifest. Returns a list of
// problem strings (empty = exact match).
function verifyDir(dir, manifest) {
  const problems = [];
  const mv = parmValidateManifest(manifest);
  if (!mv.ok) problems.push('manifest invalid: ' + mv.errors.join(', '));
  const listed = new Set();
  for (const f of manifest.files || []) {
    listed.add(f.file);
    const p = path.join(dir, f.file);
    if (!fs.existsSync(p)) {
      problems.push('missing file: ' + f.file);
      continue;
    }
    const bytes = fs.readFileSync(p);
    if (bytes.length !== f.size)
      problems.push('size mismatch: ' + f.file + ' manifest ' +
        f.size + ' actual ' + bytes.length);
    if (sha256(bytes) !== f.sha256)
      problems.push('sha256 mismatch: ' + f.file);
    if (f.role === 'initialApp') {
      const id = prcIdentity(bytes, manifest.locale);
      if (id.type !== f.type || id.creator !== f.creator)
        problems.push('identity mismatch: ' + f.file + ' manifest ' +
          f.type + '/' + f.creator + ' actual ' +
          id.type + '/' + id.creator);
      if (id.displayName !== f.displayName)
        problems.push('displayName mismatch: ' + f.file +
          ' manifest ' + JSON.stringify(f.displayName) +
          ' actual ' + JSON.stringify(id.displayName));
    }
    if (f.role === 'pack') {
      let pack = null;
      try { pack = JSON.parse(bytes.toString('utf8')); } catch (e) {}
      if (!pack) problems.push('pack is not JSON: ' + f.file);
      else {
        if (pack.locale !== manifest.locale ||
            pack.lang !== manifest.lang ||
            pack.packVersion !== manifest.packVersion)
          problems.push('pack/manifest locale or version mismatch: ' +
            f.file);
        const pv = parmValidateLangPack(pack, {});
        if (!pv.ok)
          problems.push('pack invalid: ' + pv.errors.join(', '));
      }
    }
  }
  for (const name of fs.readdirSync(dir)) {
    if (name !== 'manifest.json' && !listed.has(name))
      problems.push('unlisted file in directory: ' + name);
  }
  return problems;
}

function placementList(manifest, base) {
  const lines = [];
  lines.push('# Placement list: ' + manifest.locale +
    ' (packVersion ' + manifest.packVersion + ')');
  lines.push('');
  lines.push('Base: ' + base + manifest.locale + '/');
  lines.push('');
  lines.push('| file | role | displayName | type/creator | size | sha256 | URL |');
  lines.push('|---|---|---|---|---|---|---|');
  const row = (file, role, displayName, tc, size, hash) => {
    lines.push('| ' + file + ' | ' + role + ' | ' +
      (displayName || '-') + ' | ' + (tc || '-') + ' | ' + size +
      ' | ' + (hash || '-') + ' | ' +
      parmLangPackFileUrl(base, manifest.locale, file) + ' |');
  };
  // manifest.json itself is placed too; its size/hash are not in
  // the manifest (it cannot contain its own hash).
  row('manifest.json', 'manifest', null, null, '(see file)', null);
  for (const f of manifest.files)
    row(f.file, f.role, f.displayName,
      f.type ? f.type + '/' + f.creator : null, f.size, f.sha256);
  lines.push('');
  return lines.join('\n');
}

// GET one exact URL (no redirect following: a redirect means
// the placed name is not what the page asked for).
async function getExact(url) {
  try {
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(30000),
    });
    const bytes = Buffer.from(await res.arrayBuffer());
    return {
      status: res.status,
      bytes,
      contentLength: res.headers.get('content-length') !== null
        ? parseInt(res.headers.get('content-length'), 10) : null,
      contentType: res.headers.get('content-type'),
      acao: res.headers.get('access-control-allow-origin'),
    };
  } catch (e) {
    return { status: 0, bytes: null, error: e.message };
  }
}

// GET the exact URLs the page fetches and compare against the
// manifest. Returns [{file,url,status,received,expectedSize,
// sha256Ok,acao,ok,problem}]. manifest.json has no recorded
// size/hash, so only its status (and JSON shape) is checked.
async function verifyUrls(manifest, base) {
  const targets = [{ file: 'manifest.json', size: null, sha256: null }]
    .concat(manifest.files.map((f) =>
      ({ file: f.file, size: f.size, sha256: f.sha256 })));
  const results = [];
  for (const t of targets) {
    const url = parmLangPackFileUrl(base, manifest.locale, t.file);
    const r = await getExact(url);
    let problem = null;
    if (r.status !== 200)
      problem = 'HTTP ' + r.status + (r.error ? ' ' + r.error : '');
    else if (t.size !== null && r.bytes.length !== t.size)
      problem = 'received ' + r.bytes.length +
        ' bytes != manifest size ' + t.size;
    else if (t.sha256 !== null && sha256(r.bytes) !== t.sha256)
      problem = 'sha256 mismatch';
    else if (t.file === 'manifest.json') {
      try {
        const m = JSON.parse(r.bytes.toString('utf8'));
        if (m.locale !== manifest.locale ||
            m.packVersion !== manifest.packVersion)
          problem = 'placed manifest locale/version differs';
      } catch (e) { problem = 'placed manifest is not JSON'; }
    }
    results.push({
      file: t.file, url, status: r.status,
      received: r.bytes ? r.bytes.length : null,
      contentLength: r.contentLength, expectedSize: t.size,
      contentType: r.contentType, acao: r.acao,
      ok: !problem, problem,
    });
  }
  return results;
}

// Server language index for the given placed locales, in
// LANG_TABLE order. nativeName is decoded from its Palm byte
// string (Palm Latin locales; the index lists download locales).
function buildLangIndex(locales) {
  const wanted = new Set(locales);
  const languages = LANG_TABLE
    .filter((e) => wanted.has(e.localeCode))
    .map((e) => ({
      locale: e.localeCode,
      lang: e.code,
      nativeName: decodePalmLatin(
        [...e.nativeName].map((c) => c.charCodeAt(0) & 0xFF)),
      langType: e.language,
    }));
  const missing = locales.filter(
    (loc) => !languages.some((l) => l.locale === loc));
  if (missing.length)
    throw new Error('unknown locale(s): ' + missing.join(', '));
  const index = { format: PARM_I18N_INDEX_FORMAT, languages };
  const v = parmValidateLangIndex(index);
  if (!v.ok) throw new Error('index invalid: ' + v.errors.join(', '));
  return index;
}

function argValue(args, name, dflt) {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : dflt;
}

async function main(argv) {
  const cmd = argv[2];
  const locale = argValue(argv, '--locale', null);
  if (cmd === 'index') {
    const locales = (argValue(argv, '--locales', '') || '')
      .split(',').map((x) => x.trim()).filter(Boolean);
    if (!locales.length) {
      console.error('usage: i18n-manifest.js index ' +
        '--locales deDE,frFR,itIT [--out FILE]');
      process.exit(2);
    }
    const text = JSON.stringify(buildLangIndex(locales), null, 2) + '\n';
    const out = argValue(argv, '--out', null);
    if (out) {
      fs.writeFileSync(out, text);
      console.log('wrote ' + out);
    } else process.stdout.write(text);
    return;
  }
  if (!cmd || !locale) {
    console.error('usage: i18n-manifest.js ' +
      'build|verify|list|verify-urls --locale deDE [--dir DIR] ' +
      '[--base URL] [--out FILE]');
    process.exit(2);
  }
  const dir = argValue(argv, '--dir',
    path.join(ROOT, 'i18n/out', locale));
  const base = argValue(argv, '--base', PARM_I18N_BASE);
  if (cmd === 'build') {
    const manifest = buildManifest(dir, locale);
    const out = path.join(dir, 'manifest.json');
    fs.writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n');
    console.log('wrote ' + out + ' (' + manifest.files.length +
      ' files, packVersion ' + manifest.packVersion + ')');
    console.log(placementList(manifest, base));
    return;
  }
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    console.error('no manifest.json in ' + dir +
      ' (run build first)');
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.locale !== locale) {
    console.error('manifest locale ' + manifest.locale +
      ' does not match --locale ' + locale);
    process.exit(1);
  }
  if (cmd === 'verify') {
    const problems = verifyDir(dir, manifest);
    if (problems.length) {
      console.error('verify FAILED:\n' + problems.join('\n'));
      process.exit(1);
    }
    console.log('verify OK (' + manifest.files.length +
      ' files match manifest)');
    return;
  }
  if (cmd === 'list') {
    const text = placementList(manifest, base);
    const out = argValue(argv, '--out', null);
    if (out) {
      fs.writeFileSync(out, text);
      console.log('wrote ' + out);
    } else console.log(text);
    return;
  }
  if (cmd === 'verify-urls') {
    const results = await verifyUrls(manifest, base);
    let bad = 0;
    for (const r of results) {
      console.log((r.ok ? 'OK   ' : 'FAIL ') + r.url +
        ' status=' + r.status +
        ' received=' + r.received +
        ' content-length=' + r.contentLength +
        (r.expectedSize !== null
          ? ' expected=' + r.expectedSize : '') +
        ' acao=' + (r.acao || '(none)') +
        (r.problem ? ' -- ' + r.problem : ''));
      if (!r.ok) bad++;
    }
    if (bad) {
      console.error(bad + ' of ' + results.length +
        ' URLs do not match the manifest');
      process.exit(1);
    }
    console.log('all ' + results.length + ' URLs match the manifest');
    return;
  }
  console.error('unknown command: ' + cmd);
  process.exit(2);
}

if (require.main === module)
  main(process.argv).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });

module.exports = {
  prcIdentity, buildManifest, verifyDir, placementList, verifyUrls,
  buildLangIndex,
};
