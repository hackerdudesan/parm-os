'use strict';
// Parm OS Date2 integrated regression test (2026-12-12, user
// order: "Date2はまとめて、タイムアウト10分としておいて").
//
// The 20 former Date2-related test files (datebook-*-test.js,
// datebook-test.js, date2-*-test.js, and the SelectDay /
// SelectTime dialog tests that Date2 drives) are consolidated
// into this single regression entry. Each former file now lives
// beside this one as a *.suite.js file (so the runner's
// test/*-test.js glob no longer picks it up individually) and is
// executed here, unchanged, as a child process in sequence.
// Running each suite in its own process keeps the exact checks
// and the state isolation the separate files had; no check was
// dropped or rewritten in the consolidation.
//
// Suite coverage, in run order:
//  1. datebook.suite.js — core Date Book traps/views (list view,
//     repeat dialog group selection, prefs round-trip, About).
//  2. datebook-dayview.suite.js — day-view text position/size,
//     editing vs displayed.
//  3. datebook-week-month.suite.js — Week/Month views, title
//     template substitution.
//  4. datebook-view-icons.suite.js — day-view view-switcher
//     graphical push-button icons.
//  5. datebook-bottom-row-wrap.suite.js — bottom-row wrap in the
//     day view table.
//  6. datebook-largefont-vacated-rows.suite.js — large-font
//     vacated-row garbage on an empty day.
//  7. datebook-edit-visuals.suite.js — day-view editing visuals
//     vs the ROM reference.
//  8. datebook-details-restore.suite.js — Details popup close
//     restores the screen underneath bit-exactly.
//  9. datebook-dodialog-modal-keys.suite.js — modal dialog key
//     delivery.
// 10. datebook-hardkey-cycle.suite.js — Date hard button cycles
//     Day -> Week -> Month -> List while running.
// 11. datebook-prefs.suite.js — Preferences dialog popup lists
//     (Alarm Sound / Remind Me / ...).
// 12. datebook-repeat-save.suite.js — saving repeat appointments.
// 13. datebook-repeat-weekdays.suite.js — weekly repeat weekday
//     selection.
// 14. datebook-repeat-parent-determination.suite.js — repeat
//     parent record determination.
// 15. datebook-db-integrity.suite.js — DateDB record integrity
//     across edits.
// 16. date2-da-wordcount-restore.suite.js — screen restore after
//     acWord Count DA launch/exit from Date2.
// 17. date2-da-restore-persistent.suite.js — persistent-state
//     variant of the DA-exit restore.
// 18. selectday.suite.js — SelectDay dialog behaviour.
// 19. selectday-time-render.suite.js — SelectDay time rendering.
// 20. selecttime.suite.js — SelectTime dialog behaviour.
// SelectDay/SelectTime are included because Date2 is their main
// driver in the suite set and they were part of the Date2
// cluster the user asked to consolidate.
//
// The runner gives this entry a 600s timeout (see
// test/run-regression.sh TIMEOUT_OVERRIDES) and runs it in the
// serial heavy phase; the suites total ~480s solo on the dev VM.
// Exit code: 0 when every suite passes, 77 when every suite
// SKIPs (missing third-party fixture), 1 otherwise.
const { spawnSync } = require('child_process');
const path = require('path');

const SUITES = [
  'datebook.suite.js',
  'datebook-dayview.suite.js',
  'datebook-week-month.suite.js',
  'datebook-view-icons.suite.js',
  'datebook-bottom-row-wrap.suite.js',
  'datebook-largefont-vacated-rows.suite.js',
  'datebook-edit-visuals.suite.js',
  'datebook-details-restore.suite.js',
  'datebook-dodialog-modal-keys.suite.js',
  'datebook-hardkey-cycle.suite.js',
  'datebook-prefs.suite.js',
  'datebook-repeat-save.suite.js',
  'datebook-repeat-weekdays.suite.js',
  'datebook-repeat-parent-determination.suite.js',
  'datebook-db-integrity.suite.js',
  'date2-da-wordcount-restore.suite.js',
  'date2-da-restore-persistent.suite.js',
  'selectday.suite.js',
  'selectday-time-render.suite.js',
  'selecttime.suite.js',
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
console.log(`DATE2 SUITES pass=${passed} skip=${skipped} fail=${failed.length}` +
  (failed.length ? ' failed=' + failed.join(',') : '') + ` sec=${totalSec}`);
if (failed.length) process.exit(1);
process.exit(passed === 0 && skipped === SUITES.length ? 77 : 0);
