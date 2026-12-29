'use strict';
/* ToDo 97-4: public-tree generation and leak check.
 * Classification is allow-list based
 * (tools/public-tree-rules.json); every tracked file must be
 * include / exclude / needsDecision, and an unclassified file
 * fails. Pinned here:
 *   - every tracked file is classified (no unclassified)
 *   - the only .prc classified include are the bundled five;
 *     the eight initial apps (97-2/648), third-party/fixture .prc,
 *     test/shots and the root PNGs are exclude
 *   - NotIncludedResources is include (97-3); System resource source excluded
 *   - the 18 former needs-decision files are all exclude
 *     (user decision 2026-12-26); needsDecision is empty but
 *     the category/mechanism stays for future files
 *   - generation copies include files only, refuses a
 *     non-empty output directory, and the generated tree
 *     passes the leak check
 *   - the leak check rejects planted initial-app/third-party
 *     .prc, .pdb, .rom, test/shots and unclassified files
 *   - the generated tree builds (ToDo 599-18): build.js runs
 *     the i18n-prc check, which must skip only the absent
 *     initial-app sources, not fail
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  classify, checkTree, generate, listSourceFiles, RULES,
} = require('../tools/make-public-tree.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const ROOT = path.join(__dirname, '..');
const files = listSourceFiles(ROOT);
const by = { include: [], exclude: [], needsDecision: [], unclassified: [] };
for (const f of files) by[classify(f).cls].push(f);

check('every tracked file is classified',
  by.unclassified.length === 0,
  'include ' + by.include.length + ' / exclude ' + by.exclude.length +
  ' / needsDecision ' + by.needsDecision.length +
  ' / unclassified ' + by.unclassified.length +
  ' of ' + files.length);

const includedPrc = by.include.filter((f) => /\.prc$/i.test(f)).sort();
const localePrc = ['deDE', 'enUS', 'esES', 'frFR', 'itIT', 'jaJP']
  .flatMap((l) => ['Launcher', 'Preferences', 'System']
    .map((n) => 'i18n/system/' + l + '/' + n + '.prc'));
check('only bundled five + per-language System/Launcher/Prefs .prc are included',
  JSON.stringify(includedPrc) === JSON.stringify([
    'bundleApp/AcWordCount.prc', 'bundleApp/DALauncher.prc',
    'bundleApp/Launcher.prc', 'bundleApp/Preferences.prc',
    'bundleApp/System.prc', ...localePrc].sort()));

const initial8 = ['AddressBook', 'Datebook', 'MemoPad', 'ToDo',
  'AmidaDeGoColor', 'JDocReaderJ', 'Snakey', 'ClockHack']
  .map((n) => 'bundleApp/' + n + '.prc');
check('the eight initial apps are excluded (97-2/648)',
  initial8.every((f) => classify(f).cls === 'exclude'));

check('third-party and fixture .prc are excluded',
  ['testapp/Bang.prc', 'testapp/real/BigClock.prc',
   'testapp/STASOL_GRAY.PRC', 'testapp/BtnTest1.prc',
   'testapp/AmidaDeGo.prc']
    .every((f) => classify(f).cls === 'exclude'));

// The Dudes archive deliberately carries no test/shots (walked
// tree, no .git), so pin the classification itself and only
// require the >=187 present count when the directory is there.
check('test/shots and root PNGs are excluded',
  classify('test/shots/anything.png').cls === 'exclude' &&
  (!fs.existsSync(path.join(ROOT, 'test/shots')) ||
   by.exclude.filter((f) => f.startsWith('test/shots/')).length >= 187) &&
  classify('bc').cls === 'exclude' && classify('st').cls === 'exclude');

check('NotIncludedResources is included (97-3)',
  ['testapp/real/NotIncludedResources.json']
    .every((f) => classify(f).cls === 'include'));

// User decision 2026-12-26: all 18 former needs-decision files
// (design memo, 12 palmdb candidate lists, 3 uploaded-candidate
// ledgers, user-approved registry, report template) excluded.
// Pin the 18 exact paths' classification (presence-independent:
// the Dudes archive omits RESIDENT-STATE-PLAN-C.md, so a present
// count there is 17 through no classification fault).
const formerNeeds18 = [
  'RESIDENT-STATE-PLAN-C.md',
  'testapp/palmdb-apps-2026-12-12.txt',
  'testapp/palmdb-apps-2026-12-15-2.txt',
  'testapp/palmdb-apps-2026-12-15.txt',
  'testapp/palmdb-apps-2026-12-17.txt',
  'testapp/palmdb-apps-2026-12-18-2.txt',
  'testapp/palmdb-apps-2026-12-18.txt',
  'testapp/palmdb-apps-2026-12-19-pim.txt',
  'testapp/palmdb-apps-2026-12-21-pim2.txt',
  'testapp/palmdb-apps-2026-12-23-rotation40.txt',
  'testapp/palmdb-apps-2026-12-24-rotation35.txt',
  'testapp/palmdb-apps-2026-12-24-rotation38.txt',
  'testapp/palmdb-apps-2026-12-25-rotation29.txt',
  'testapp/uploaded-candidates-20261225.json',
  'testapp/uploaded-candidates-20261225.md',
  'testapp/uploaded-probe-20261225.md',
  'tools/compare/user-approved.json',
  'tools/test-report-template.md',
];
check('the 18 former needs-decision files are all excluded',
  by.needsDecision.length === 0 && formerNeeds18.length === 18 &&
  formerNeeds18.every((f) => classify(f).cls === 'exclude'),
  'needsDecision ' + by.needsDecision.length +
  ' / former-needs classified exclude ' +
  formerNeeds18.filter((f) => classify(f).cls === 'exclude').length +
  '/18');

// 97-5: LICENSE / NOTICE / README.md templates at the root.
check('Dudes test-handover READMEs are excluded',
  classify('DUDES-TEST-README.md').cls === 'exclude' &&
  classify('DUDES-TEST-README-v2.md').cls === 'exclude' &&
  classify('DUDES-TEST-README-390.md').cls === 'exclude');
// 390 test: untracked local working files that ride along in the
// Dudes archive must classify exclude in a walked (no-.git) tree.
check('local collection lists and probe build script are excluded',
  ['testapp/da-list-2026-12-13.txt',
   'testapp/hacks/hacks-2026-12-13.txt',
   'testapp/selectcolorprobe-build.js',
   'tools/compare/probe-mem.js']
    .every((f) => classify(f).cls === 'exclude'));
// 391 test: generated locale packages and the uploaded-apps
// rotation list ride along in the Dudes archive (no .git, walked
// tree) and must classify exclude, not unclassified.
check('generated i18n/out packages and uploaded-apps list are excluded',
  ['i18n/out/deDE/de.pack.json', 'i18n/out/deDE/manifest.json',
   'i18n/out/frFR/fr.pack.json', 'i18n/out/itIT/manifest.json',
   'i18n/out/jaJP/ja.pack.json',
   'testapp/uploaded-apps-20261227-rotation40.txt']
    .every((f) => classify(f).cls === 'exclude'));
check('LICENSE/NOTICE/README.md templates are included (97-5)',
  ['LICENSE', 'NOTICE', 'README.md']
    .every((f) => classify(f).cls === 'include' &&
      by.include.includes(f)));

// 97-6: DEVELOPERS.md (developer document) at the root.
check('DEVELOPERS.md is included (97-6)',
  classify('DEVELOPERS.md').cls === 'include' &&
  by.include.includes('DEVELOPERS.md'));

// 97-7: TEST-APPS.md (test-app list/results) at the root.
check('TEST-APPS.md is included (97-7)',
  classify('TEST-APPS.md').cls === 'include' &&
  by.include.includes('TEST-APPS.md'));

check('a new unclassified file is detected',
  classify('some-new-file.xyz').cls === 'unclassified' &&
  classify('notes/memo.txt').cls === 'unclassified');

// Generation into a fresh directory: include files only.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'parm97-4-'));
const out = path.join(tmp, 'public');
const report = generate(ROOT, out);
check('generation copies exactly the include set',
  report.include.length === by.include.length &&
  !fs.existsSync(path.join(out, 'bundleApp/Datebook.prc')) &&
  !fs.existsSync(path.join(out, 'test/shots')) &&
  fs.existsSync(path.join(out, 'bundleApp/System.prc')) &&
  fs.existsSync(path.join(out, 'tools/remote-apps.json')));
check('generated tree passes the leak check',
  checkTree(out).length === 0);

// ToDo 599-18: the public tree must build without the excluded
// initial-app files. The i18n-prc check reports the skipped
// drift comparison instead of failing on the absent sources.
{
  const { execFileSync } = require('child_process');
  let buildOut = '', buildOk = true;
  try {
    buildOut = execFileSync(process.execPath,
      [path.join(out, 'build.js')], { cwd: out, encoding: 'utf8' });
  } catch (e) {
    buildOk = false;
    buildOut = String(e.stdout || '') + String(e.stderr || '');
  }
  check('generated tree builds without initial-app files (599-18)',
    buildOk && fs.existsSync(path.join(out, 'index.html')),
    buildOut.trim().split('\n').slice(-2).join(' / '));
  let checkOut = '';
  try {
    checkOut = execFileSync(process.execPath,
      [path.join(out, 'tools/i18n-prc.js'), 'check'],
      { cwd: out, encoding: 'utf8' });
  } catch (e) { checkOut = String(e.stdout || ''); }
  check('i18n-prc check reports skipped absent sources (599-18)',
    /drift check skipped for address/.test(checkOut) &&
    /datebook/.test(checkOut) && /memo/.test(checkOut),
    checkOut.trim());
}

let refused = false;
try { generate(ROOT, out); } catch (e) { refused = /not empty/.test(e.message); }
check('generation refuses a non-empty output directory', refused);

// Planted leaks must each be caught.
const plant = (rel) => {
  const dest = path.join(out, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, 'planted');
  const problems = checkTree(out);
  fs.rmSync(dest);
  return problems.some((p) => p.startsWith(rel + ':'));
};
check('leak check catches a planted initial-app .prc',
  plant('bundleApp/Datebook.prc'));
check('leak check catches a planted third-party .prc',
  plant('testapp/Bang.prc'));
check('leak check catches a planted .pdb', plant('data.pdb'));
check('leak check catches a planted .rom', plant('palm.rom'));
check('leak check catches a planted test/shots image',
  plant('test/shots/planted.png'));
check('leak check catches a planted unclassified file',
  plant('some-new-file.xyz'));
check('leak check catches a planted former-needsDecision file',
  plant('RESIDENT-STATE-PLAN-C.md'));
check('leak check catches a planted user-approved registry',
  plant('tools/compare/user-approved.json'));

// ToDo 97-8: personal/internal references in included text files
// are caught by the leak check; allow-listed credits are not.
const plantText = (rel, text) => {
  const dest = path.join(out, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const before = fs.existsSync(dest) ? fs.readFileSync(dest) : null;
  fs.writeFileSync(dest, text);
  const problems = checkTree(out);
  if (before) fs.writeFileSync(dest, before); else fs.rmSync(dest);
  return problems.some((p) => p.startsWith(rel + ':'));
};
check('leak check catches a planted home-directory path',
  plantText('test/planted97-8.js',
    "const X = '/" + 'home/someuser/workspace/secret.json' + "';\n"));
check('leak check catches a planted e-mail address',
  plantText('test/planted97-8.js',
    '// contact: someone' + '@example.invalid\n'));
check('leak check catches a planted phone number',
  plantText('test/planted97-8.js', '// tel 090' + '-0000-0000\n'));
check('allow-listed font credit e-mail is not flagged',
  !plantText('fonts/planted97-8.txt',
    'credit <someone' + '@example.invalid>\n'));
check('97-8 review list is empty after cleanup',
  (RULES.review97_8 || []).length === 0);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
