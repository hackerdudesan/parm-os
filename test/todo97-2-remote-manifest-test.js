'use strict';
/* ToDo 97-2 (user decision 2026-12-26): the eight initial
 * apps' real files are not included in the public GitHub
 * repository; they are downloaded at startup from
 * https://tatsushi.com/parmos/apps/. The remote catalog
 * therefore comes from tools/remote-apps.json (metadata
 * only), not from scanning bundleApp/. Pinned here:
 *   - with the real files present, the catalog matches the
 *     manifest and the placed download names are the exact
 *     case-sensitive names (ToDo 610)
 *   - with the eight real files absent (public-repository
 *     shape), the catalog is identical and the embedded set
 *     is unchanged
 *   - a present real file that disagrees with the manifest
 *     (size altered) is a build error naming the field and
 *     the regeneration script
 *   - a manifest that does not list exactly the eight
 *     initial apps is a build error
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  collectBundleApps, loadRemoteManifest, REMOTE_FILES,
} = require('../tools/bundle-apps.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const ROOT = path.join(__dirname, '..');
const real = collectBundleApps(path.join(ROOT, 'bundleApp'));
check('catalog download names are the exact placed names',
  JSON.stringify(real.remote.map(a => a.file)) ===
    JSON.stringify(['Date2.prc', 'Memo2.prc', 'ToDo2.prc',
      'Address2.prc', 'Snakey.prc', 'AmidaDeGoColor.prc',
      'JDocReaderJ.prc', 'ClockHack.prc']),
  real.remote.map(a => a.file).join(', '));
check('catalog equals the manifest',
  JSON.stringify(real.remote) ===
    JSON.stringify(loadRemoteManifest()));
check('catalog entries carry full metadata',
  real.remote.every(a => a.label && a.sourceFile && a.kind &&
    a.size > 0 && a.displayName && a.type === 'appl' &&
    a.creator.length === 4),
  JSON.stringify(real.remote.map(a => a.creator)));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-manifest-'));
try {
  // Public-repository shape: embedded apps + System.prc only.
  for (const f of fs.readdirSync(path.join(ROOT, 'bundleApp'))) {
    if (REMOTE_FILES.includes(f)) continue;
    fs.copyFileSync(path.join(ROOT, 'bundleApp', f),
      path.join(tmp, f));
  }
  const pub = collectBundleApps(tmp);
  check('without the eight real files the catalog is identical',
    JSON.stringify(pub.remote) === JSON.stringify(real.remote));
  check('without the eight real files the embedded set is identical',
    JSON.stringify(pub.entries.map(a => a.file)) ===
      JSON.stringify(real.entries.map(a => a.file)) &&
    !!pub.system,
    pub.entries.map(a => a.file).join(', '));

  // A present real file that disagrees with the manifest
  // (here: truncated copy, so size differs) is a build error.
  const one = fs.readFileSync(
    path.join(ROOT, 'bundleApp', 'Snakey.prc'));
  fs.writeFileSync(path.join(tmp, 'Snakey.prc'),
    one.subarray(0, one.length - 1));
  let msg = '';
  try { collectBundleApps(tmp); } catch (e) { msg = e.message; }
  check('manifest/file size mismatch is a build error',
    /Snakey\.prc does not match tools\/remote-apps\.json \(size:/.test(msg) &&
    msg.includes('update-remote-apps-manifest.js'), msg);
  fs.unlinkSync(path.join(tmp, 'Snakey.prc'));

  // A manifest missing an initial app is a build error.
  const badPath = path.join(tmp, 'bad-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'tools', 'remote-apps.json'), 'utf8'));
  manifest.apps = manifest.apps.slice(1);
  fs.writeFileSync(badPath, JSON.stringify(manifest));
  msg = '';
  try {
    collectBundleApps(tmp, { manifestPath: badPath });
  } catch (e) { msg = e.message; }
  check('manifest not listing exactly the eight is a build error',
    /must list exactly the initial apps/.test(msg), msg);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(fails ? 'FAILURES: ' + fails : 'ALL PASS');
process.exit(fails ? 1 : 0);
