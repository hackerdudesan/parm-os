'use strict';
// Parm OS Address2 integrated regression test (2026-12-12, user
// order: "Address2系もまとめて").
//
// The 8 former Address2-related test files (address-*-test.js)
// are consolidated into this single regression entry. Each former
// file now lives beside this one as a *.suite.js file (so the
// runner's test/*-test.js glob no longer picks it up
// individually) and is executed here, unchanged, as a child
// process in sequence. Running each suite in its own process
// keeps the exact checks and the state isolation the separate
// files had; no check was dropped or rewritten in the
// consolidation.
//
// Suite coverage, in run order:
//  1. address-appinfo.suite.js — AddressDB app info block
//     persistence round-trip and missing-block behaviour.
//  2. address-appinfo-integrity.suite.js — AppInfo block
//     survival across heap resize/grow operations.
//  3. address-view.suite.js — Address View (detail form)
//     rendering and legacy data repair.
//  4. address-edit-fields.suite.js — Edit form field binding
//     (fields must not bleed into each other on save).
//  5. address-label-align.suite.js — Edit form table-label
//     alignment.
//  6. address-multi.suite.js — multi-entry registration
//     (inserting a contact that sorts between existing ones).
//  7. address-deleted-lookup.suite.js — lookup after deleting
//     a contact (monkey-test find).
//  8. address-speed.suite.js — New/Done speed regression.
//
// Timing (2026-12-12, dev VM): CPU time ~65s total. Wall time
// under heavy parallel load (monkey 1M + other consolidations)
// was 336-407s; in the regression main phase (4-way parallel)
// the wall time may approach the 180s per-test timeout, so
// moving this entry to the serial heavy phase (or a timeout
// override) is recommended — pending user confirmation, the
// timeout is unchanged for now.
//
// Exit code: 0 when every suite passes, 77 when every suite
// SKIPs (missing third-party fixture), 1 otherwise.
const { spawnSync } = require('child_process');
const path = require('path');

const SUITES = [
  'address-appinfo.suite.js',
  'address-appinfo-integrity.suite.js',
  'address-view.suite.js',
  'address-edit-fields.suite.js',
  'address-label-align.suite.js',
  'address-multi.suite.js',
  'address-deleted-lookup.suite.js',
  'address-speed.suite.js',
];

let passed = 0, skipped = 0;
const failed = [];
const t0 = Date.now();
for (const suite of SUITES) {
  const start = Date.now();
  const r = spawnSync(process.execPath, [path.join(__dirname, suite)], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const sec = Math.round((Date.now() - start) / 1000);
  const status = r.status === 0 ? 'PASS' : r.status === 77 ? 'SKIP' : 'FAIL';
  console.log(`=== ${status} ${suite} sec=${sec} ===`);
  if (r.stdout) process.stdout.write(r.stdout.endsWith('\n') ? r.stdout : r.stdout + '\n');
  if (r.stderr) process.stderr.write(r.stderr.endsWith('\n') ? r.stderr : r.stderr + '\n');
  if (r.error) console.log('spawn error: ' + r.error.message);
  if (status === 'PASS') passed++;
  else if (status === 'SKIP') skipped++;
  else failed.push(suite);
}
const totalSec = Math.round((Date.now() - t0) / 1000);
console.log(`ADDRESS2 SUITES pass=${passed} skip=${skipped} fail=${failed.length}` +
  (failed.length ? ' failed=' + failed.join(',') : '') + ` sec=${totalSec}`);
if (failed.length) process.exit(1);
process.exit(passed === 0 && skipped === SUITES.length ? 77 : 0);
