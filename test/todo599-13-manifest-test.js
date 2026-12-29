'use strict';
/*
 * ToDo 599-13: manifest generation, placement list and exact-URL
 * verification (server placement preparation; the upload itself
 * is the user's step).
 *
 * Self-contained: builds a locale directory in a temp dir from
 * the bundleApp source PRCs (under their distribution names) and
 * a minimal valid pack, then checks
 * 1. the manifest takes type/creator/displayName from the real
 *    PRC header/tAIN (Launcher appl/NLCH, System rsrc/psys --
 *    guessed values leave installs pending, 599-12),
 * 2. sizes and SHA-256 match the files, file names keep their
 *    exact case, and the manifest passes the 599-5 validator,
 * 3. verifyDir catches a tampered file, a missing file and an
 *    unlisted stray file,
 * 4. the placement list names every manifest file with its
 *    case-exact URL, size and hash,
 * 5. verifyUrls HEADs the exact URLs against a local server:
 *    all match when served as-is, and a file served under a
 *    different case (the ToDo 610 failure) is reported, not
 *    silently accepted.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const tool = require('../tools/i18n-manifest.js');
const { parmValidateManifest } = require('../i18n/langpack.js');
const { APPS } = require('../tools/i18n-prc.js');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parm599-13-'));
  const localeDir = path.join(dir, 'deDE');
  fs.mkdirSync(localeDir);
  for (const app of APPS)
    fs.copyFileSync(path.join(ROOT, 'bundleApp', app.src),
      path.join(localeDir, app.out));
  const pack = {
    format: 'parmos-i18n-pack/1', locale: 'deDE', lang: 'de',
    packVersion: 3,
    parmOs: { minInternal: null, maxInternal: null },
    localeRef: { language: 2, country: 8, encoding: 3 },
    keyboard: null, translationNotice: 'LLM test notice',
    strings: {},
  };
  fs.writeFileSync(path.join(localeDir, 'de.pack.json'),
    JSON.stringify(pack, null, 2) + '\n');

  const manifest = tool.buildManifest(localeDir, 'deDE');
  fs.writeFileSync(path.join(localeDir, 'manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n');

  check('manifest passes the 599-5 validator',
    parmValidateManifest(manifest).ok,
    parmValidateManifest(manifest).errors.join(','));
  check('manifest locale/lang/packVersion come from the pack',
    manifest.locale === 'deDE' && manifest.lang === 'de' &&
    manifest.packVersion === 3);
  check('one pack entry plus seven initial apps',
    manifest.files.length === 8 &&
    manifest.files[0].role === 'pack' &&
    manifest.files[0].file === 'de.pack.json' &&
    manifest.files.slice(1).every((f) => f.role === 'initialApp'));

  const byFile = {};
  for (const f of manifest.files) byFile[f.file] = f;
  check('file names keep exact case (ToDo 610)',
    ['Address2.prc', 'Date2.prc', 'ToDo2.prc', 'Memo2.prc',
     'Preferences.prc', 'Launcher.prc', 'System.prc']
      .every((n) => byFile[n]));
  check('Launcher identity from real header (appl/NLCH)',
    byFile['Launcher.prc'].type === 'appl' &&
    byFile['Launcher.prc'].creator === 'NLCH');
  check('System identity from real header (rsrc/psys)',
    byFile['System.prc'].type === 'rsrc' &&
    byFile['System.prc'].creator === 'psys');
  check('PIM creators from real headers',
    byFile['Address2.prc'].creator === 'addr' &&
    byFile['Date2.prc'].creator === 'date' &&
    byFile['ToDo2.prc'].creator === 'todo' &&
    byFile['Memo2.prc'].creator === 'memo' &&
    byFile['Preferences.prc'].creator === 'pref');
  check('display names from tAIN / database name',
    byFile['Date2.prc'].displayName === 'Date2' &&
    byFile['Memo2.prc'].displayName === 'Memo2' &&
    byFile['Preferences.prc'].displayName === 'Prefs' &&
    byFile['Launcher.prc'].displayName === 'Launcher');
  check('sizes and hashes match the files',
    manifest.files.every((f) => {
      const b = fs.readFileSync(path.join(localeDir, f.file));
      return b.length === f.size && sha256(b) === f.sha256;
    }));

  check('verifyDir accepts the exact directory',
    tool.verifyDir(localeDir, manifest).length === 0,
    tool.verifyDir(localeDir, manifest).join('; '));

  const memoPath = path.join(localeDir, 'Memo2.prc');
  const memoOrig = fs.readFileSync(memoPath);
  const tampered = Buffer.from(memoOrig);
  tampered[tampered.length - 1] ^= 0xFF;
  fs.writeFileSync(memoPath, tampered);
  check('verifyDir catches a tampered file',
    tool.verifyDir(localeDir, manifest)
      .some((p) => p.includes('sha256 mismatch: Memo2.prc')));
  fs.writeFileSync(memoPath, memoOrig);

  fs.writeFileSync(path.join(localeDir, 'stray.txt'), 'x');
  check('verifyDir catches an unlisted stray file',
    tool.verifyDir(localeDir, manifest)
      .some((p) => p.includes('unlisted file')));
  fs.unlinkSync(path.join(localeDir, 'stray.txt'));

  fs.renameSync(path.join(localeDir, 'Date2.prc'),
    path.join(localeDir, 'date2.prc'));
  check('verifyDir catches a case-renamed file as missing',
    tool.verifyDir(localeDir, manifest)
      .some((p) => p.includes('missing file: Date2.prc')));
  fs.renameSync(path.join(localeDir, 'date2.prc'),
    path.join(localeDir, 'Date2.prc'));

  let threw = false;
  try { tool.buildManifest(localeDir, 'frFR'); } catch (e) { threw = true; }
  check('buildManifest rejects a locale mismatch', threw);

  const base = 'https://tatsushi.com/parmos/apps/';
  const list = tool.placementList(manifest, base);
  check('placement list covers manifest.json and every file',
    list.includes(base + 'deDE/manifest.json') &&
    manifest.files.every((f) =>
      list.includes(base + 'deDE/' + f.file) &&
      list.includes(String(f.size)) && list.includes(f.sha256)));

  // Exact-URL verification against a local case-sensitive server.
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.replace(/^\//, ''));
    const p = path.join(dir, rel);
    if (!p.startsWith(dir) || !fs.existsSync(p) ||
        !fs.statSync(p).isFile()) {
      res.writeHead(404, { 'Content-Length': 0 });
      res.end();
      return;
    }
    const b = fs.readFileSync(p);
    res.writeHead(200, {
      'Content-Length': b.length,
      'Access-Control-Allow-Origin': '*',
    });
    res.end(req.method === 'HEAD' ? undefined : b);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const localBase = 'http://127.0.0.1:' + server.address().port + '/';
  try {
    const okResults = await tool.verifyUrls(manifest, localBase);
    check('verifyUrls: all exact URLs match (status + length)',
      okResults.length === 9 && okResults.every((r) => r.ok),
      okResults.filter((r) => !r.ok)
        .map((r) => r.file + ':' + r.problem).join('; '));
    check('verifyUrls reports Access-Control-Allow-Origin',
      okResults.every((r) => r.acao === '*'));

    // The ToDo 610 failure: placed under a different case.
    fs.renameSync(path.join(localeDir, 'Date2.prc'),
      path.join(localeDir, 'date2.prc'));
    const badResults = await tool.verifyUrls(manifest, localBase);
    const dateResult = badResults.find((r) => r.file === 'Date2.prc');
    check('verifyUrls: wrong-case placement is a failure, not a pass',
      dateResult && !dateResult.ok && dateResult.status === 404 &&
      badResults.filter((r) => !r.ok).length === 1);
    fs.renameSync(path.join(localeDir, 'date2.prc'),
      path.join(localeDir, 'Date2.prc'));
  } finally {
    server.close();
  }

  fs.rmSync(dir, { recursive: true, force: true });
}

main().then(() => {
  console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
  process.exit(failures === 0 ? 0 : 1);
}, (e) => {
  console.error(e);
  process.exit(1);
});
