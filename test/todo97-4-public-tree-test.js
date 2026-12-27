'use strict';
/* ToDo 97-4: public-tree generation and leak check.
 * Classification is allow-list based
 * (tools/public-tree-rules.json); every tracked file must be
 * include / exclude / needsDecision, and an unclassified file
 * fails. Pinned here:
 *   - every tracked file is classified (no unclassified)
 *   - the only .prc classified include are the bundled five;
 *     the seven initial apps (97-2), third-party/fixture .prc,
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
check('only the bundled five .prc are included',
  JSON.stringify(includedPrc) === JSON.stringify([
    'bundleApp/AcWordCount.prc', 'bundleApp/DALauncher.prc',
    'bundleApp/Launcher.prc', 'bundleApp/Preferences.prc',
    'bundleApp/System.prc']));

const initial7 = ['AddressBook', 'Datebook', 'MemoPad', 'ToDo',
  'AmidaDeGoColor', 'JDocReaderJ', 'Snakey']
  .map((n) => 'bundleApp/' + n + '.prc');
check('the seven initial apps are excluded (97-2)',
  initial7.every((f) => classify(f).cls === 'exclude'));

check('third-party and fixture .prc are excluded',
  ['testapp/Bang.prc', 'testapp/real/BigClock.prc',
   'testapp/STASOL_GRAY.PRC', 'testapp/BtnTest1.prc',
   'testapp/AmidaDeGo.prc']
    .every((f) => classify(f).cls === 'exclude'));

check('test/shots and root PNGs are excluded',
  by.exclude.filter((f) => f.startsWith('test/shots/')).length >= 187 &&
  classify('bc').cls === 'exclude' && classify('st').cls === 'exclude');

check('NotIncludedResources is included (97-3)',
  ['testapp/real/NotIncludedResources.json']
    .every((f) => classify(f).cls === 'include'));

// User decision 2026-12-26: all 18 former needs-decision files
// (design memo, 12 palmdb candidate lists, 3 uploaded-candidate
// ledgers, user-approved registry, report template) excluded.
const formerNeeds = by.exclude.filter((f) =>
  f === 'RESIDENT-STATE-PLAN-C.md' ||
  /^testapp\/palmdb-apps-.*\.txt$/.test(f) ||
  f === 'testapp/uploaded-candidates-20261225.json' ||
  f === 'testapp/uploaded-candidates-20261225.md' ||
  f === 'testapp/uploaded-probe-20261225.md' ||
  f === 'tools/compare/user-approved.json' ||
  f === 'tools/test-report-template.md');
check('the 18 former needs-decision files are all excluded',
  by.needsDecision.length === 0 && formerNeeds.length === 18,
  'needsDecision ' + by.needsDecision.length +
  ' / former-needs excluded ' + formerNeeds.length);

// 97-5: LICENSE / NOTICE / README.md templates at the root.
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
