'use strict';
/* ToDo 610 (user report 2026-12-26): internal 384's PIM
 * downloads all failed with HTTP 404 because the catalog
 * fetched lowercase names (date2.prc etc.) while the files
 * placed at https://tatsushi.com/parmos/apps/ are
 * Date2.prc / Memo2.prc / ToDo2.prc / Address2.prc and the
 * server is case-sensitive. Pin the catalog's download file
 * names byte for byte (case included) for all eight initial
 * apps, and pin each catalog size to the bundleApp/ source
 * size so the exact-URL HEAD check (status + Content-Length,
 * see tools/test-report-template.md) has a fixed expectation.
 * This test does not touch the network; the live URL check is
 * a release-time procedure recorded in the status file. */
const fs = require('fs');
const path = require('path');
const { collectBundleApps, REMOTE_DOWNLOAD_NAMES } =
  require('../tools/bundle-apps.js');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

// The placed file names, exactly as on the server (verified by
// HEAD on 2026-12-26: all 200, Content-Length = source size;
// the lowercase PIM variants are 404).
const EXPECTED = {
  'Datebook.prc': 'Date2.prc',
  'MemoPad.prc': 'Memo2.prc',
  'ToDo.prc': 'ToDo2.prc',
  'AddressBook.prc': 'Address2.prc',
  'Snakey.prc': 'Snakey.prc',
  'AmidaDeGoColor.prc': 'AmidaDeGoColor.prc',
  'JDocReaderJ.prc': 'JDocReaderJ.prc',
  'ClockHack.prc': 'ClockHack.prc',
};

const bundle = collectBundleApps(path.join(__dirname, '..', 'bundleApp'));
check('initial-download catalog has 8 apps',
  bundle.remote.length === 8, 'n=' + bundle.remote.length);

for (const app of bundle.remote) {
  const want = EXPECTED[app.sourceFile];
  check(app.sourceFile + ' catalogued', want !== undefined);
  if (want === undefined) continue;
  check(app.sourceFile + ' download name is exactly ' + want,
    app.file === want, 'file=' + app.file);
  const srcSize = fs.statSync(
    path.join(__dirname, '..', 'bundleApp', app.sourceFile)).size;
  check(app.sourceFile + ' catalog size matches source size',
    app.size === srcSize, 'catalog=' + app.size + ' source=' + srcSize);
}

// The rename table itself: no lowercase PIM names may creep back.
for (const [src, dl] of Object.entries(REMOTE_DOWNLOAD_NAMES)) {
  check('REMOTE_DOWNLOAD_NAMES[' + src + '] is ' + EXPECTED[src],
    dl === EXPECTED[src], 'got ' + dl);
}

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
