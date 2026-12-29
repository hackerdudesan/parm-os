'use strict';
/* ToDo 494 (user instructions 2026-12-21): bundled apps live in
 * bundleApp/ and build.js includes EVERY file there by directory
 * scan (tools/bundle-apps.js), never by individual enumeration.
 * System.prc is routed to the system-resources embedding, the
 * rest to the embedded-apps payload; a file that is neither
 * .prc nor .pdb in bundleApp/ is a build error so nothing can
 * be silently left out. This test pins that collection
 * behaviour on a scratch directory and checks the real
 * bundleApp/ is fully accounted for (every file on disk is
 * collected, System included).
 * Registration order is the both plan (「両立案」, user decision
 * 2026-12-21; the internal-338 app-name sort was withdrawn):
 * the eleven pre-scan apps keep their historical order, files
 * added later (.prc/.pdb) append in file-name order. Bundled
 * .pdb installation itself is pinned in
 * todo496-bundle-pdb-test.js. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { collectBundleApps } = require('../tools/bundle-apps.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bundleapp-'));
try {
  fs.writeFileSync(path.join(tmp, 'Zeta.prc'), Buffer.from([1, 2, 3]));
  fs.writeFileSync(path.join(tmp, 'Alpha.prc'), Buffer.from([4, 5]));
  fs.writeFileSync(path.join(tmp, 'System.prc'), Buffer.from([6]));
  const got = collectBundleApps(tmp);
  check('scan collects every .prc, sorted by file name',
    JSON.stringify(got.files) ===
      JSON.stringify(['Alpha.prc', 'System.prc', 'Zeta.prc']),
    JSON.stringify(got.files));
  check('apps payload holds the non-System apps with file labels',
    JSON.stringify(got.apps.map(a => a.label)) ===
      JSON.stringify(['Alpha', 'Zeta']) &&
    got.apps[0].bytes.length === 2 && got.apps[1].bytes.length === 3);
  check('unreadable .prc bytes fall back to the file-name label',
    JSON.stringify(got.apps.map(a => a.displayName)) ===
      JSON.stringify(['Alpha', 'Zeta']),
    JSON.stringify(got.apps.map(a => a.displayName)));
  check('System.prc is routed to system resources, still included',
    !!got.system && got.system.file === 'System.prc' &&
    got.system.bytes.length === 1);
  check('new .prc files append in file-name order (both plan)',
    JSON.stringify(got.entries.map(a => a.file)) ===
      JSON.stringify(['Alpha.prc', 'Zeta.prc']));
  // A .pdb is collected and appended like a new .prc.
  const pdb = new Uint8Array(78 + 8 + 3);
  pdb.set([...'ScratchDB'].map(c => c.charCodeAt(0)), 0);
  pdb.set([...'DATA'].map(c => c.charCodeAt(0)), 0x3C);
  pdb.set([...'scrt'].map(c => c.charCodeAt(0)), 0x40);
  pdb[0x4D] = 1; pdb[78 + 3] = 86; pdb.set([1, 2, 3], 86);
  fs.writeFileSync(path.join(tmp, 'Mid.pdb'), pdb);
  const got2 = collectBundleApps(tmp);
  check('.pdb in bundleApp/ is collected for installation',
    got2.pdbs.length === 1 && got2.pdbs[0].file === 'Mid.pdb' &&
    got2.pdbs[0].kind === 'pdb' &&
    JSON.stringify(got2.entries.map(a => a.file)) ===
      JSON.stringify(['Alpha.prc', 'Mid.pdb', 'Zeta.prc']),
    JSON.stringify(got2.entries.map(a => a.file)));
  fs.unlinkSync(path.join(tmp, 'Mid.pdb'));
  // Extension/header mismatch is a build error naming the file.
  const resDb = new Uint8Array(78); resDb[0x21] = 1;
  fs.writeFileSync(path.join(tmp, 'Wrong.pdb'), resDb);
  let threw2 = false;
  try { collectBundleApps(tmp); } catch (e) { threw2 = /Wrong\.pdb/.test(e.message); }
  check('resource database named .pdb is a build error', threw2);
  fs.unlinkSync(path.join(tmp, 'Wrong.pdb'));
  fs.writeFileSync(path.join(tmp, 'Wrong.prc'), pdb);
  threw2 = false;
  try { collectBundleApps(tmp); } catch (e) { threw2 = /Wrong\.prc/.test(e.message); }
  check('record database named .prc is a build error', threw2);
  fs.unlinkSync(path.join(tmp, 'Wrong.prc'));
  fs.writeFileSync(path.join(tmp, 'notes.txt'), 'x');
  let threw = false;
  try { collectBundleApps(tmp); } catch (e) { threw = /notes\.txt/.test(e.message); }
  check('a non-.prc/.pdb file in bundleApp/ is a build error naming it', threw);
  fs.unlinkSync(path.join(tmp, 'notes.txt'));
  fs.unlinkSync(path.join(tmp, 'System.prc'));
  threw = false;
  try { collectBundleApps(tmp); } catch (e) { threw = /System\.prc is missing/.test(e.message); }
  check('missing System.prc is a build error', threw);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

const realDir = path.join(__dirname, '..', 'bundleApp');
const onDisk = fs.readdirSync(realDir).sort();
const real = collectBundleApps(realDir);
check('real bundleApp/: every file on disk is collected',
  JSON.stringify(real.files) === JSON.stringify(onDisk),
  real.files.join(', '));
check('real bundleApp/: System.prc present and routed out of apps',
  !!real.system && !real.apps.some(a => a.file === 'System.prc'));
check('real bundleApp/: Launcher and Preferences among the apps',
  real.apps.some(a => a.file === 'Launcher.prc') &&
  real.apps.some(a => a.file === 'Preferences.prc'));
// ToDo 495/604: the four PIM apps plus Snakey/AmidaDeGo/J-DOC
// are in the initial-app download catalog (not embedded); DA
// Launcher rejoined the embedded set by user decision
// 2026-12-24 (internal 369). The embedded apps keep their
// legacy relative order.
check('real bundleApp/: embedded apps keep historical order',
  JSON.stringify(real.entries.map(a => a.displayName)) ===
    JSON.stringify(['Launcher', 'Prefs', 'DALauncher',
      'acWord Count']),
  real.entries.map(a => a.displayName).join(', '));
// ToDo 97-2: the catalog comes from tools/remote-apps.json
// (metadata only; the real files are absent from the public
// repository). remote.file is the download name at the placed
// directory (ToDo 610: Date2.prc etc., case-sensitive);
// remote.sourceFile keeps the historical bundleApp/ source
// name. Pin both, and check non-embedding by sourceFile (the
// name entries carry).
check('real bundleApp/: eight initial apps catalogued, not embedded',
  JSON.stringify(real.remote.map(a => a.file)) ===
    JSON.stringify(['Date2.prc', 'Memo2.prc', 'ToDo2.prc',
      'Address2.prc', 'Snakey.prc', 'AmidaDeGoColor.prc',
      'JDocReaderJ.prc', 'ClockHack.prc']) &&
  JSON.stringify(real.remote.map(a => a.sourceFile)) ===
    JSON.stringify(['Datebook.prc', 'MemoPad.prc', 'ToDo.prc',
      'AddressBook.prc', 'Snakey.prc', 'AmidaDeGoColor.prc',
      'JDocReaderJ.prc', 'ClockHack.prc']) &&
  !real.entries.some(a => real.remote.some(
    r => r.sourceFile === a.file)),
  real.remote.map(a => a.file).join(', '));

console.log(fails ? 'FAILURES: ' + fails : 'ALL PASS');
process.exit(fails ? 1 : 0);
