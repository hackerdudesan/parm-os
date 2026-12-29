'use strict';
/* ToDo 608: bundle / initial-download composition impact scan.
 *
 * When the embedded vs initial-download app set changes (the
 * ToDo 604 PIM move is the motivating case: five page tests
 * kept driving Memo Pad as if it were embedded and failed in
 * Dudes' degrade run), every test that references an initial
 * app must be classified before the candidate is handed over:
 *   seed      - seeds the app as downloaded
 *               (test/downloaded-pim-seed.js)
 *   absent    - pins the not-downloaded state on purpose
 *   fixture   - installs the .prc bytes directly as a fixture
 *   catalog   - checks the remote catalog / download flow
 *   mention   - unit test that only names the app in data
 *               strings; it never loads or drives it
 *   unclassified - references an initial app with none of the
 *               above; a human must classify it (and usually
 *               seed it or pin the absent state) before the
 *               composition change ships.
 *
 * Usage: node tools/bundle-impact-scan.js [--strict] [--json]
 * --strict exits 1 when any test is unclassified.
 * The scan reads the current catalog from tools/bundle-apps.js,
 * so it follows future composition changes automatically. */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { collectBundleApps } = require('./bundle-apps.js');
const { stripJsComments } = require('./strip-js-comments.js');

function scan() {
  const bundle = collectBundleApps(path.join(ROOT, 'bundleApp'));
  const remote = bundle.remote;
  // Reference patterns per initial app: display name, file
  // name, creator, plus the PIM hardware-button ids and the
  // Launcher-grid driving helpers (cell coordinates assume a
  // grid composition, so grid drivers are impact surface too).
  const patterns = [];
  for (const a of remote) {
    patterns.push({ app: a.displayName, re: new RegExp(
      '\\b' + a.displayName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b') });
    patterns.push({ app: a.displayName, re: new RegExp(
      a.file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) });
    // The bundleApp/ source name too (ToDo 610 lesson): the
    // download name (a.file, Date2.prc) and the source name
    // (a.sourceFile, Datebook.prc) differ for the PIM apps, and
    // a test pinning the old name in the catalog was invisible
    // to this scan -- todo494 was classified catalog via
    // Snakey/Amida/J-DOC only, its stale PIM expectations never
    // showed, and it failed in Dudes' internal-386 degrade run.
    if (a.sourceFile && a.sourceFile !== a.file)
      patterns.push({ app: a.displayName, re: new RegExp(
        a.sourceFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) });
    patterns.push({ app: a.displayName, re: new RegExp(
      "creator[^\\n]{0,24}['\"]" + a.creator + "['\"]|['\"]" +
      a.creator + "['\"][^\\n]{0,24}creator") });
  }
  const pimButton = /pim-(date|addr|todo|memo)\b/;
  const gridDriver = /tapCell|cellXY|launcherNames/;

  const testDir = path.join(ROOT, 'test');
  const files = fs.readdirSync(testDir)
    .filter(f => /(-test\.js|\.suite\.js)$/.test(f)).sort();
  const rows = [];
  for (const f of files) {
    // Comments do not drive anything; classify on code only.
    // Harness stubs that merely create the PIM buttons are not
    // PIM-button driving either.
    const src = stripJsComments(
      fs.readFileSync(path.join(testDir, f), 'utf8'))
      .split('\n').filter(l => !/mk\('button', 'pim-/.test(l)).join('\n');
    const apps = [...new Set(patterns
      .filter(p => p.re.test(src)).map(p => p.app))];
    const pim = pimButton.test(src);
    const grid = gridDriver.test(src);
    if (!apps.length && !pim && !grid) continue;
    let cls;
    if (/PIM-absent|PIM不在|not-downloaded|absent state/.test(
          fs.readFileSync(path.join(testDir, f), 'utf8'))) cls = 'absent';
    else if (/seedDownloadedPim/.test(src)) cls = 'seed';
    else if ((/collectBundleApps|remoteApps|REMOTE_/.test(src) &&
             /download|再インストール|catalog/.test(src)) ||
             // ToDo 599-5: the language-pack manifest carries the
             // per-locale initial-app entries (file/type/creator/
             // hash) for the same download path; a test pinning
             // those entries is catalog surface, not an app driver.
             (/parmLangPack|initialApp/.test(src) &&
              /manifest/.test(src))) cls = 'catalog';
    else if ((/bundleApp|testapp\/real|fixture-guard/.test(src) ||
              (/\.prc/.test(src) && /readFileSync/.test(src)) ||
              /spawnSync|execFileSync|BUNDLED/.test(src)) &&
             /(readFileSync|installApp|startApp|registerApp|spawnSync|execFileSync)/.test(src))
      cls = 'fixture';
    else if (!/index\.html/.test(src) && !/\.prc/.test(src) &&
             !/(startApp|installApp|registerApp)/.test(src))
      cls = 'mention';
    else cls = 'unclassified';
    rows.push({ file: 'test/' + f, class: cls, apps, pim, grid });
  }
  return { remote: remote.map(a => a.displayName), rows };
}

if (require.main === module) {
  const strict = process.argv.includes('--strict');
  const json = process.argv.includes('--json');
  const { remote, rows } = scan();
  if (json) {
    console.log(JSON.stringify({ remote, rows }, null, 2));
  } else {
    console.log('initial-download apps: ' + remote.join(', '));
    console.log('tests referencing them (or PIM buttons / grid): ' +
      rows.length);
    for (const r of rows) {
      console.log(r.class.padEnd(12) + ' ' + r.file +
        '  apps=[' + r.apps.join(',') + ']' +
        (r.pim ? ' pim-button' : '') + (r.grid ? ' grid' : ''));
    }
    const un = rows.filter(r => r.class === 'unclassified');
    console.log('unclassified: ' + un.length +
      (un.length ? ' (classify before shipping a composition change)' : ''));
  }
  const un = rows.filter(r => r.class === 'unclassified');
  if (strict && un.length) process.exit(1);
}
module.exports = { scan };
